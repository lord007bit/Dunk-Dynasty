/** Copy GLB test fixtures from the pinned Khronos sample-assets clone into assets/ (idempotent). */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..', '..');
const SRC = path.join(ROOT, '.github-resources', 'gltf-sample-assets', 'Models');
const DST = path.join(ROOT, 'assets', 'models');

const fixtures = [
  { from: path.join(SRC, 'DamagedHelmet', 'glTF-Binary', 'DamagedHelmet.glb'), to: 'damaged-helmet.glb', license: 'CC-BY 4.0 (see README)' },
  { from: path.join(SRC, 'Box', 'glTF-Binary', 'Box.glb'), to: 'box.glb', license: 'CC-BY 4.0 (Cesium, see README)' },
];

fs.mkdirSync(DST, { recursive: true });
let copied = 0;
for (const f of fixtures) {
  const dst = path.join(DST, f.to);
  if (fs.existsSync(dst)) continue;
  if (!fs.existsSync(f.from)) { console.error(`fixture missing: ${f.from}`); process.exit(1); }
  fs.copyFileSync(f.from, dst);
  copied++;
  console.log(`copied ${f.to} (${f.license})`);
}
console.log(copied === 0 ? 'fixtures already present' : `copied ${copied} fixture(s)`);
