/** Generate assets/manifest.json — the runtime asset contract (sha256 + sizes + type). */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..', '..');
const ASSETS = path.join(ROOT, 'assets');

const TYPES = { '.glb': 'model', '.png': 'texture', '.jpg': 'texture', '.webp': 'texture', '.wav': 'audio', '.ogg': 'audio', '.mp3': 'audio', '.json': 'data' };

function walk(dir, base = '') {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = base ? `${base}/${e.name}` : e.name;
    if (e.isDirectory()) out.push(...walk(path.join(dir, e.name), rel));
    else out.push(rel);
  }
  return out;
}

const files = [];
for (const rel of walk(ASSETS)) {
  if (rel === 'manifest.json') continue; // self-referential hash would make the manifest unstable
  const buf = fs.readFileSync(path.join(ASSETS, rel));
  files.push({
    path: rel,
    sha256: crypto.createHash('sha256').update(buf).digest('hex'),
    bytes: buf.length,
    type: TYPES[path.extname(rel).toLowerCase()] ?? 'binary',
  });
}
// NOTE: no timestamp — the manifest must be byte-stable for a given asset set (pipeline
// idempotency contract; assets/manifest.json hashes are verified in tests).
const manifest = { files };
const output = process.env.DD_MANIFEST_OUTPUT ? path.resolve(process.env.DD_MANIFEST_OUTPUT) : path.join(ASSETS, 'manifest.json');
fs.writeFileSync(output, JSON.stringify(manifest, null, 2));
console.log(`manifest: ${files.length} files, ${files.reduce((a, f) => a + f.bytes, 0)} bytes total`);
