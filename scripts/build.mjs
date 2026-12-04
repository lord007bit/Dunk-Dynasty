/** Build: client bundle (esbuild) + server bundle + index.html copy. */
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

fs.mkdirSync(path.join(ROOT, 'dist', 'client'), { recursive: true });
fs.mkdirSync(path.join(ROOT, 'dist', 'server'), { recursive: true });

await build({
  entryPoints: [path.join(ROOT, 'packages/client/src/main.ts')],
  bundle: true,
  format: 'esm',
  target: 'es2022',
  outfile: path.join(ROOT, 'dist/client/app.js'),
  sourcemap: true,
  legalComments: 'none',
  logLevel: 'info',
});

await build({
  entryPoints: [path.join(ROOT, 'packages/server/src/index.ts')],
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node20',
  external: ['ws', 'better-sqlite3'], // native/CJS modules must stay require()-able at runtime
  outfile: path.join(ROOT, 'dist/server/index.js'),
  sourcemap: true,
  logLevel: 'info',
});

// The game is the main entry; keep the original engine demo at a development route.
fs.copyFileSync(path.join(ROOT, 'public/index.html'), path.join(ROOT, 'dist/client/dev-engine.html'));
fs.copyFileSync(path.join(ROOT, 'public/game.html'), path.join(ROOT, 'dist/client/index.html'));

// Phase-2 bench + Phase-3 sandbox bundles (esbuild resolves @dd/* via tsconfig paths)
const bundles = [
  ['packages/client/src/game/game.ts', 'dist/client/game.js'],
  ['packages/client/src/bench.ts', 'dist/client/bench.js'],
  ['packages/client/src/game/sandbox.ts', 'dist/client/sandbox.js'],
];
for (const [entry, out] of bundles) {
  await build({
    entryPoints: [path.join(ROOT, entry)],
    bundle: true,
    format: 'esm',
    target: 'es2022',
    outfile: path.join(ROOT, out),
    sourcemap: true,
    legalComments: 'none',
    logLevel: 'info',
  });
}
for (const f of ['bench.html', 'sandbox.html', 'game.html', 'decode-probe.html', 'meshopt_decoder.js']) {
  const src = path.join(ROOT, 'public', f);
  if (fs.existsSync(src)) fs.copyFileSync(src, path.join(ROOT, 'dist/client', f));
}
console.log('build complete');
