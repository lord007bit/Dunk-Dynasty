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
});

test('desktop renderer excludes online multiplayer client code', () => {
  const game = fs.readFileSync(path.join(output, 'game.js'), 'utf8');
  for (const marker of ['WebSocket', '/net', 'NetClient', 'HELLO_MODE', 'PROTO_VERSION', 'queueing 1v1']) {
    assert.equal(game.includes(marker), false, `offline game bundle must exclude ${marker}`);
  }
});

test('desktop renderer includes only the game entry and bundled runtime assets', () => {
  assert.equal(fs.existsSync(path.join(output, 'game.js')), true);
  assert.equal(fs.existsSync(path.join(output, 'assets', 'manifest.json')), true);
  assert.equal(fs.existsSync(path.join(output, 'assets', 'licenses.json')), true);
  assert.equal(fs.existsSync(path.join(output, 'assets', 'audio', 'beep.wav')), true);
  assert.equal(fs.existsSync(path.join(output, 'app.js')), false);
  assert.equal(fs.existsSync(path.join(output, 'dev-engine.html')), false);
  assert.equal(fs.existsSync(path.join(output, 'sandbox.js')), false);
  assert.equal(fs.existsSync(path.join(output, 'bench.js')), false);
  assert.deepEqual(fs.readdirSync(output).sort(), ['assets', 'game.js', 'index.html']);
  assert.deepEqual(fs.readdirSync(path.dirname(output)).sort(), ['app']);
});
