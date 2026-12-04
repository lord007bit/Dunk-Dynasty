/** Phase-2 asset pipeline: QC gate, optimize idempotency, license ledger completeness. */
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { qcGlb, optimizeGlb, checkLicenseLedger, glbStats, sha256, ALLOWED_EXTENSIONS } from '../../packages/tools/src/asset-pipeline.mjs';
import { parseGlb } from '../../packages/engine/src/assets/glb';

const ROOT = path.resolve(__dirname, '..', '..');
const UAL = path.join(ROOT, 'assets', 'models', 'ual-mannequin.glb');
const CESIUM = path.join(ROOT, 'assets', 'models', 'cesium-man.glb');
const BOX = path.join(ROOT, 'assets', 'models', 'box.glb');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'dd-pipeline-'));
afterAll(() => fs.rmSync(TMP, { recursive: true, force: true }));

function bytes(p: string): Uint8Array {
  const b = fs.readFileSync(p);
  return new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
}

describe('QC gate', () => {
  it('passes both bake-off characters with plausible stats', () => {
    for (const p of [UAL, CESIUM]) {
      const qc = qcGlb(bytes(p));
      expect(qc.pass, `${p}: ${qc.reasons.join('; ')}`).toBe(true);
      expect(qc.stats!.triangles).toBeGreaterThan(100);
      expect(qc.stats!.skins.length).toBe(1);
    }
    const ual = qcGlb(bytes(UAL));
    expect(ual.stats!.animations.length).toBe(43);
    expect(ual.stats!.skins[0]).toBe(65);
  });

  it('passes the P1 fixtures', () => {
    expect(qcGlb(bytes(BOX)).pass).toBe(true);
    expect(qcGlb(bytes(path.join(ROOT, 'assets', 'models', 'damaged-helmet.glb'))).pass).toBe(true);
  });

  it('rejects a synthetic offender: required extension outside allowlist', () => {
    // minimal GLB whose json requires KHR_draco_mesh_compression
    const json = { asset: { version: '2.0' }, extensionsRequired: ['KHR_draco_mesh_compression'], meshes: [] };
    const jbytes = Buffer.from(JSON.stringify(json));
    const header = Buffer.alloc(12);
    header.writeUInt32LE(0x46546c67, 0); header.writeUInt32LE(2, 4); header.writeUInt32LE(12 + 8 + jbytes.length, 8);
    const chunk = Buffer.alloc(8);
    chunk.writeUInt32LE(jbytes.length, 0); chunk.writeUInt32LE(0x4e4f534a, 4);
    const qc = qcGlb(new Uint8Array(Buffer.concat([header, chunk, jbytes])));
    expect(qc.pass).toBe(false);
    expect(qc.reasons.join(' ')).toMatch(/KHR_draco_mesh_compression/);
  });

  it('rejects budget violations (tri-count) and malformed input', () => {
    expect(qcGlb(bytes(UAL), { maxTris: 1000 }).pass).toBe(false);
    expect(qcGlb(new Uint8Array([1, 2, 3])).pass).toBe(false);
  });

  it('allowlist covers the extensions we actually ship', () => {
    expect(ALLOWED_EXTENSIONS.has('EXT_meshopt_compression')).toBe(true);
    expect(ALLOWED_EXTENSIONS.has('KHR_mesh_quantization')).toBe(true);
    expect(ALLOWED_EXTENSIONS.has('KHR_draco_mesh_compression')).toBe(false);
  });
});

describe('optimize pipeline (gltf-transform meshopt)', () => {
  const out1 = path.join(TMP, 'pipe-opt-1.glb');
  const out2 = path.join(TMP, 'pipe-opt-2.glb');

  it('is byte-deterministic (same input → same output sha256) and idempotent', () => {
    const h1 = optimizeGlb(BOX, out1);
    const h2 = optimizeGlb(BOX, out2);
    expect(h1).toBe(h2);
    // optimizing the optimized output again changes nothing (fixed point)
    const out3 = path.join(TMP, 'pipe-opt-3.glb');
    const h3 = optimizeGlb(out1, out3);
    expect(h3).toBe(h1);
    // and the engine parses the optimized output (meshopt roundtrip verified elsewhere)
    const doc = fs.readFileSync(out1);
    void doc;
  });

  it('optimization preserves geometry semantics through the engine parser', async () => {
    const orig = parseGlb(bytes(BOX));
    const { MeshoptDecoder } = await import('meshoptimizer');
    const compBuf = fs.readFileSync(out1);
    const comp = await parseGlbAsyncHelper(compBuf, MeshoptDecoder);
    expect(comp.meshes[0].primitives[0].indices.length).toBe(orig.meshes[0].primitives[0].indices.length);
    expect(comp.meshes[0].primitives[0].positions.length).toBe(orig.meshes[0].primitives[0].positions.length);
  });

  it('manifest generation is byte-stable for a fixed asset set', () => {
    const manifestPath = path.join(TMP, 'manifest.json');
    const env = { ...process.env, DD_MANIFEST_OUTPUT: manifestPath };
    execFileSync('node', [path.join(ROOT, 'packages', 'tools', 'src', 'manifest-gen.mjs')], { cwd: ROOT, stdio: 'pipe', env });
    const before = fs.readFileSync(manifestPath);
    execFileSync('node', [path.join(ROOT, 'packages', 'tools', 'src', 'manifest-gen.mjs')], { cwd: ROOT, stdio: 'pipe', env });
    const after = fs.readFileSync(manifestPath);
    expect(sha256(after)).toBe(sha256(before));
    const parsed = JSON.parse(after.toString('utf8'));
    expect(parsed.files.length).toBeGreaterThanOrEqual(6);
    expect(parsed.generated).toBeUndefined();
  });
});

describe('license ledger', () => {
  it('covers every runtime asset with license + source', () => {
    const res = checkLicenseLedger();
    expect(res.problems).toEqual([]);
    expect(res.pass).toBe(true);
    expect(res.covered.length).toBeGreaterThanOrEqual(5);
    expect(res.covered).toContain('models/ual-mannequin.glb');
    expect(res.covered).toContain('models/cesium-man.glb');
  });

  it('flags a missing entry (synthetic offender)', () => {
    const tmpLedger = path.join(TMP, 'ledger-bad.json');
    fs.writeFileSync(tmpLedger, JSON.stringify({ assets: [{ path: 'audio/beep.wav', license: 'generated', source: 'generated' }] }));
    const res = checkLicenseLedger(tmpLedger);
    expect(res.pass).toBe(false);
    expect(res.problems.some((p) => p.includes('models/box.glb'))).toBe(true);
  });
});

describe('glbStats', () => {
  it('extracts structural facts used by the QC gate', () => {
    const stats = glbStats(bytes(CESIUM));
    expect(stats.skins).toEqual([19]);
    expect(stats.animations.length).toBe(1);
    expect(stats.images).toBe(1);
    expect(stats.triangles).toBeGreaterThan(1000);
  });
});

async function parseGlbAsyncHelper(buf: Buffer, decoder: unknown) {
  // local wrapper to avoid importing engine async API type friction in an .mjs-import test
  const { parseGlbAsync } = await import('../../packages/engine/src/assets/glb');
  return parseGlbAsync(new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength), { meshopt: decoder as never });
}
