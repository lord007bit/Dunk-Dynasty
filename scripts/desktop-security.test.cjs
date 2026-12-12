'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const {
  APP_URL,
  allowRequest,
  isAllowedAppUrl,
  isPathInside,
  mimeTypeFor,
  resolveLocalPath,
} = require('../desktop/security.cjs');

const rendererRoot = path.resolve(path.sep, 'app', 'dist', 'desktop', 'app');

test('only the exact local app origin is considered internal', () => {
  assert.equal(isAllowedAppUrl(APP_URL), true);
  assert.equal(allowRequest('app://dunk-dynasty/game.js'), true);
  for (const url of [
    'https://example.com/',
    'http://localhost:4173/',
    'wss://example.com/net',
    'ws://dunk-dynasty/net',
    'file:///etc/passwd',
    'data:text/html,hello',
    'app://other-host/index.html',
    'app://dunk-dynasty.evil/index.html',
    'app://user@dunk-dynasty/index.html',
    'app://dunk-dynasty:443/index.html',
    'not a url',
  ]) {
    assert.equal(allowRequest(url), false, `${url} must not be allowed`);
  }
});

test('app requests resolve only beneath the renderer root', () => {
  assert.equal(resolveLocalPath(rendererRoot, APP_URL), path.join(rendererRoot, 'index.html'));
  assert.equal(resolveLocalPath(rendererRoot, 'app://dunk-dynasty/assets/manifest.json'), path.join(rendererRoot, 'assets', 'manifest.json'));
  assert.equal(resolveLocalPath(rendererRoot, 'https://dunk-dynasty/assets/manifest.json'), null);

  const traversalUrl = 'app://dunk-dynasty/%2e%2e/%2e%2e/package.json';
  const traversalPath = resolveLocalPath(rendererRoot, traversalUrl);
  assert.ok(traversalPath);
  assert.equal(isPathInside(rendererRoot, traversalPath), true, `${traversalUrl} must stay in renderer root`);
  assert.equal(resolveLocalPath(rendererRoot, 'app://dunk-dynasty/%2e%2e%5c%2e%2e%5cpackage.json'), null);
});

test('renderer static assets get explicit content types', () => {
  assert.equal(mimeTypeFor('index.html'), 'text/html; charset=utf-8');
  assert.equal(mimeTypeFor('game.js'), 'text/javascript; charset=utf-8');
  assert.equal(mimeTypeFor('assets/models/player.glb'), 'model/gltf-binary');
  assert.equal(mimeTypeFor('assets/legal/ELECTRON-LICENSE.txt'), 'text/plain; charset=utf-8');
  assert.equal(mimeTypeFor('assets/unknown.bin'), 'application/octet-stream');
});
