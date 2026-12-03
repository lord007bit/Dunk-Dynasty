/**
 * Asset pipeline (Phase 2): QC gate + gltf-transform optimize chain + license ledger.
 * - QC gate: hard budgets + extension allowlist; every imported game asset must pass.
 * - Optimize: deterministic gltf-transform meshopt pass (idempotent → hash-stable manifests).
 * - License ledger: assets/licenses.json is the source of truth; pipeline refuses to build
 *   runtime assets whose ledger entry is missing/unlicensed.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..', '..');
const CLI = path.join(ROOT, 'node_modules', '@gltf-transform', 'cli', 'bin', 'cli.js');

/** GLB container header parse (no full scene graph — structural facts only). */
function glbHeader(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 20) throw new Error('GLB too small');
  const magic = dv.getUint32(0, true);
  const version = dv.getUint32(4, true);
  if (magic !== 0x46546c67) throw new Error('not a GLB (bad magic)');
  if (version !== 2) throw new Error(`unsupported GLB version ${version}`);
  // chunks
  let off = 12;
  let json = null;
  let binBytes = 0;
  const decoder = new TextDecoder('utf8');
  while (off + 8 <= bytes.length) {
    const len = dv.getUint32(off, true);
    const type = dv.getUint32(off + 4, true);
    if (type === 0x4e4f534a) json = JSON.parse(decoder.decode(bytes.slice(off + 8, off + 8 + len)));
    if (type === 0x004e4942) binBytes += len;
    off += 8 + len;
  }
  return { json, binBytes };
}

/** mesh/animation stats from parsed GLB json (for QC budgets). */
export function glbStats(bytes) {
  const { json, binBytes } = glbHeader(bytes);
  let triangles = 0;
  let vertices = 0;
  let prims = 0;
  for (const mesh of json.meshes ?? []) {
    for (const p of mesh.primitives ?? []) {
      prims++;
      const posAcc = json.accessors[p.attributes?.POSITION];
      if (posAcc) vertices += posAcc.count;
      if (p.indices !== undefined) triangles += (json.accessors[p.indices]?.count ?? 0) / 3;
      else if (posAcc) triangles += posAcc.count / 3;
      if (p.mode !== undefined && p.mode !== 4 && p.mode !== 0) {
        // lines/points tolerated but counted separately in tri budget as 0
      }
    }
  }
  const skins = (json.skins ?? []).map((s) => s.joints?.length ?? 0);
  const animations = (json.animations ?? []).map((a) => ({ name: a.name ?? '', channels: a.channels?.length ?? 0 }));
  const images = (json.images ?? []).length;
  const requiredExts = json.extensionsRequired ?? [];
  const usedExts = json.extensionsUsed ?? [];
  return { triangles: Math.round(triangles), vertices, prims, skins, animations, images, binBytes, requiredExts, usedExts, nodes: (json.nodes ?? []).length, meshes: (json.meshes ?? []).length };
}

export const ALLOWED_EXTENSIONS = new Set(['EXT_meshopt_compression', 'KHR_mesh_quantization', 'KHR_materials_unlit', 'KHR_texture_transform']);

/**
 * QC gate: quality + budget + license-technicals screen.
 * Returns { pass, reasons[], stats } — `reasons` non-empty ⇒ rejected.
 */
export function qcGlb(bytes, opts = {}) {
  const maxTris = opts.maxTris ?? 120_000;
  const maxVerts = opts.maxVerts ?? 120_000;
  const maxBytes = opts.maxBytes ?? 32 * 1024 * 1024;
  const maxJoints = opts.maxJoints ?? 256;
  const reasons = [];
  let stats;
  try {
    stats = glbStats(bytes);
  } catch (e) {
    return { pass: false, reasons: [`parse: ${String(e.message ?? e)}`], stats: null };
  }
  if (bytes.length > maxBytes) reasons.push(`file ${bytes.length} B exceeds budget ${maxBytes} B`);
  if (stats.triangles > maxTris) reasons.push(`${stats.triangles} tris exceeds budget ${maxTris}`);
  if (stats.vertices > maxVerts) reasons.push(`${stats.vertices} vertices exceeds budget ${maxVerts}`);
  for (const jc of stats.skins) if (jc > maxJoints) reasons.push(`skin with ${jc} joints exceeds budget ${maxJoints}`);
  for (const ext of stats.requiredExts) {
    if (!ALLOWED_EXTENSIONS.has(ext)) reasons.push(`required extension "${ext}" not in allowlist`);
  }
  // degenerate geometry: no position attribute
  const { json } = glbHeader(bytes);
  for (const [mi, mesh] of (json.meshes ?? []).entries()) {
    for (const p of mesh.primitives ?? []) {
      if (p.attributes?.POSITION === undefined) reasons.push(`mesh[${mi}] primitive without POSITION`);
    }
  }
  return { pass: reasons.length === 0, reasons, stats };
}

/** sha256 helper. */
export function sha256(buf) { return crypto.createHash('sha256').update(buf).digest('hex'); }

/**
 * Deterministic optimize pass: gltf-transform `meshopt` (lossless float compression + vertex
 * reordering). Same input bytes → same output bytes (verified by pipeline.idempotency test).
 */
export function optimizeGlb(inputPath, outputPath, cwd = ROOT) {
  execFileSync('node', [CLI, 'meshopt', inputPath, outputPath], { cwd, stdio: 'pipe', timeout: 300_000 });
  return sha256(fs.readFileSync(outputPath));
}

/** License ledger: assets/licenses.json ↔ assets/ file coverage. */
export function checkLicenseLedger(ledgerPath = path.join(ROOT, 'assets', 'licenses.json'), assetsDir = path.join(ROOT, 'assets')) {
  const problems = [];
  let ledger;
  try {
    ledger = JSON.parse(fs.readFileSync(ledgerPath, 'utf8'));
  } catch (e) {
    return { pass: false, problems: [`ledger unreadable: ${String(e.message ?? e)}`], covered: [] };
  }
  const entries = new Map((ledger.assets ?? []).map((a) => [a.path, a]));
  const walk = (dir, base = '') => {
    const out = [];
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const rel = base ? `${base}/${e.name}` : e.name;
      if (e.isDirectory()) out.push(...walk(path.join(dir, e.name), rel));
      else if (rel !== 'licenses.json' && rel !== 'manifest.json') out.push(rel);
    }
    return out;
  };
  const files = walk(assetsDir);
  for (const f of files) {
    const entry = entries.get(f);
    if (!entry) { problems.push(`${f}: missing ledger entry`); continue; }
    if (!entry.license) problems.push(`${f}: ledger entry missing license`);
    if (!entry.source) problems.push(`${f}: ledger entry missing source URL`);
    if (entry.license && /unknown/i.test(String(entry.license))) problems.push(`${f}: license "unknown" not permitted at runtime`);
  }
  for (const p of entries.keys()) {
    if (!files.includes(p)) problems.push(`${p}: ledger entry for file not present in assets/`);
  }
  return { pass: problems.length === 0, problems, covered: files };
}
