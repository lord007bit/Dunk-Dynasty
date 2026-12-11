/** Build browser/dev output or a self-contained offline Electron renderer. */
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { desktopOfflinePlugin } from './desktop-offline-transform.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DESKTOP = process.argv.includes('--desktop');
const DESKTOP_DIR = path.join(ROOT, 'dist', 'desktop');
const CLIENT_DIR = DESKTOP ? path.join(DESKTOP_DIR, 'app') : path.join(ROOT, 'dist', 'client');
const SOURCEMAP = !DESKTOP;

if (DESKTOP) {
  // This output is entirely generated and ignored; keep it deterministic between builds.
  fs.rmSync(DESKTOP_DIR, { recursive: true, force: true });
}
fs.mkdirSync(CLIENT_DIR, { recursive: true });

async function bundle(entry, outfile, options = {}) {
  await build({
    entryPoints: [path.join(ROOT, entry)],
    bundle: true,
    format: 'esm',
    target: 'es2022',
    outfile: path.join(CLIENT_DIR, outfile),
    sourcemap: SOURCEMAP,
    define: { __DD_OFFLINE_BUILD__: DESKTOP ? 'true' : 'false' },
    legalComments: 'none',
    logLevel: 'info',
    ...options,
  });
}

if (DESKTOP) {
  const source = fs.readFileSync(path.join(ROOT, 'public/game.html'), 'utf8');
  if (!source.includes('<body>')) throw new Error('public/game.html is missing its body marker');
  const offlineControlsStyle = `<style id="dd-offline-controls">
body[data-dd-runtime="electron-offline"] #online,
body[data-dd-runtime="electron-offline"] #race,
body[data-dd-runtime="electron-offline"] #createRoom,
body[data-dd-runtime="electron-offline"] #codeInput,
body[data-dd-runtime="electron-offline"] #joinRoom,
body[data-dd-runtime="electron-offline"] #cancelQueue,
body[data-dd-runtime="electron-offline"] #netStatus { display: none !important; }
</style>`;
  const desktopHtml = source
    .replace('<body>', '<body data-dd-runtime="electron-offline">')
    .replace('</head>', `${offlineControlsStyle}\n</head>`);
  fs.writeFileSync(path.join(CLIENT_DIR, 'index.html'), desktopHtml);
  fs.cpSync(path.join(ROOT, 'assets'), path.join(CLIENT_DIR, 'assets'), { recursive: true });
  await bundle('packages/client/src/game/game.ts', 'game.js', {
    define: { __DD_OFFLINE_BUILD__: 'true' },
    plugins: [desktopOfflinePlugin()],
    minify: true,
  });
  console.log(`offline Electron renderer ready: ${path.relative(ROOT, CLIENT_DIR)}`);
} else {
  fs.mkdirSync(path.join(ROOT, 'dist', 'server'), { recursive: true });

  await bundle('packages/client/src/main.ts', 'app.js');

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
  fs.copyFileSync(path.join(ROOT, 'public/index.html'), path.join(CLIENT_DIR, 'dev-engine.html'));
  fs.copyFileSync(path.join(ROOT, 'public/game.html'), path.join(CLIENT_DIR, 'index.html'));

  // Phase-2 bench + Phase-3 sandbox bundles (esbuild resolves @dd/* via tsconfig paths).
  const bundles = [
    ['packages/client/src/game/game.ts', 'game.js'],
    ['packages/client/src/bench.ts', 'bench.js'],
    ['packages/client/src/game/sandbox.ts', 'sandbox.js'],
  ];
  for (const [entry, output] of bundles) await bundle(entry, output);

  for (const file of ['bench.html', 'sandbox.html', 'game.html', 'decode-probe.html', 'meshopt_decoder.js']) {
    const source = path.join(ROOT, 'public', file);
    if (fs.existsSync(source)) fs.copyFileSync(source, path.join(CLIENT_DIR, file));
  }
  console.log('build complete');
}
