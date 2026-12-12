'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const output = path.join(__dirname, '..', 'dist', 'desktop', 'app');

test('desktop renderer is marked offline and hides network-only controls', () => {
  const html = fs.readFileSync(path.join(output, 'index.html'), 'utf8');
  assert.match(html, /<body data-dd-runtime="electron-offline">/);
  const offlineStyles = html.match(/<style id="dd-offline-controls">([\s\S]*?)<\/style>/)?.[1] ?? '';
  for (const id of ['online', 'race', 'createRoom', 'codeInput', 'joinRoom', 'cancelQueue', 'netStatus']) {
    assert.match(offlineStyles, new RegExp(`#${id}(?:,|\\s*\\{)`));
  }
  assert.match(offlineStyles, /display:\s*none !important/);
  assert.match(html, /id="dd-third-party-notices" href="\/third-party-notices\.html"/);
});

test('offline third-party notices page is included and points only to local notice assets', () => {
  const notices = path.join(output, 'third-party-notices.html');
  const html = fs.readFileSync(notices, 'utf8');
  assert.match(html, /Third-party notices/);
  assert.match(html, /href="\/assets\/licenses\.json"/);
  assert.match(html, /href="\/assets\/legal\/ELECTRON-LICENSE\.txt"/);
  assert.match(html, /href="\/assets\/legal\/CHROMIUM-LICENSES\.html"/);
  assert.equal(/href="https?:\/\//.test(html), false, 'the offline notices page must not navigate to a remote source');
});

test('desktop renderer excludes online multiplayer client code', () => {
  const game = fs.readFileSync(path.join(output, 'game.js'), 'utf8');
  for (const marker of ['WebSocket', '/net', 'NetClient', 'HELLO_MODE', 'PROTO_VERSION', 'queueing 1v1']) {
    assert.equal(game.includes(marker), false, `offline game bundle must exclude ${marker}`);
  }
});

test('offline engine graphics diagnostic contains no network client', () => {
  const engine = fs.readFileSync(path.join(output, 'engine-smoke.js'), 'utf8');
  for (const marker of ['WebSocket', 'NetClient', '/ws', 'NetDiagnostics', 'DiagnosticsReporter', '/api/client-log']) {
    assert.equal(engine.includes(marker), false, `offline graphics diagnostic must exclude ${marker}`);
  }
  const html = fs.readFileSync(path.join(output, 'engine-smoke.html'), 'utf8');
  assert.match(html, /src="\/engine-smoke\.js"/);
});

test('desktop renderer includes the game, offline graphics diagnostic, and bundled runtime assets', () => {
  assert.equal(fs.existsSync(path.join(output, 'game.js')), true);
  assert.equal(fs.existsSync(path.join(output, 'engine-smoke.js')), true);
  assert.equal(fs.existsSync(path.join(output, 'engine-smoke.html')), true);
  assert.equal(fs.existsSync(path.join(output, 'assets', 'manifest.json')), true);
  assert.equal(fs.existsSync(path.join(output, 'assets', 'licenses.json')), true);
  assert.equal(fs.existsSync(path.join(output, 'assets', 'audio', 'beep.wav')), true);
  assert.equal(fs.existsSync(path.join(output, 'app.js')), false);
  assert.equal(fs.existsSync(path.join(output, 'dev-engine.html')), false);
  assert.equal(fs.existsSync(path.join(output, 'sandbox.js')), false);
  assert.equal(fs.existsSync(path.join(output, 'bench.js')), false);
  assert.deepEqual(fs.readdirSync(output).sort(), ['assets', 'engine-smoke.html', 'engine-smoke.js', 'game.js', 'index.html', 'third-party-notices.html']);
  assert.deepEqual(fs.readdirSync(path.dirname(output)).sort(), ['app']);
});
