import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RENDERER = path.join(ROOT, 'dist', 'desktop', 'app');
const STAGE = path.join(ROOT, '.r1-output', 'desktop-package');
const REQUIRED_RENDERER_FILES = ['assets', 'engine-smoke.html', 'engine-smoke.js', 'game.js', 'index.html', 'third-party-notices.html'];
const RUNTIME_FILES = ['main.cjs', 'preload.cjs', 'security.cjs'];

if (!fs.existsSync(path.join(RENDERER, 'index.html'))) {
  throw new Error('desktop renderer is missing; run npm run build:desktop first');
}
const rendererEntries = fs.readdirSync(RENDERER).sort();
if (JSON.stringify(rendererEntries) !== JSON.stringify(REQUIRED_RENDERER_FILES)) {
  throw new Error(`unexpected desktop renderer contents: ${rendererEntries.join(', ')}`);
}

fs.rmSync(STAGE, { recursive: true, force: true });
fs.mkdirSync(path.join(STAGE, 'desktop'), { recursive: true });
for (const name of RUNTIME_FILES) {
  fs.copyFileSync(path.join(ROOT, 'desktop', name), path.join(STAGE, 'desktop', name));
}
fs.cpSync(RENDERER, path.join(STAGE, 'dist', 'desktop', 'app'), { recursive: true });

const manifest = {
  name: 'dunk-dynasty',
  version: '0.0.0',
  private: true,
  type: 'module',
  main: 'desktop/main.cjs',
  description: 'Dunk Dynasty offline desktop smoke package',
};
fs.writeFileSync(path.join(STAGE, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`staged renderer-only Electron app: ${path.relative(ROOT, STAGE)}`);
