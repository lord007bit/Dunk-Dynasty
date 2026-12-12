'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.join(__dirname, '..');
const stage = path.join(root, '.r1-output', 'desktop-package');

test('approved Windows installer configuration is pinned and disables update publishing', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const build = manifest.build;
  assert.equal(manifest.devDependencies['electron-builder'], '26.18.0');
  assert.equal(manifest.devDependencies.electron, '45.7.0');
  assert.equal(build.appId, 'com.dunkdynasty.game');
  assert.equal(build.electronVersion, '45.7.0');
  assert.equal(build.publish, null);
  assert.deepEqual(build.win.target, [{ target: 'nsis', arch: ['x64'] }]);
  assert.equal(build.win.artifactName, 'Dunk-Dynasty-${version}-x64.${ext}');
  assert.equal(build.asar, true);
  assert.equal(manifest.dependencies['electron-updater'], undefined);
  assert.equal(manifest.dependencies['electron-builder'], undefined);
});

test('staged Electron app is a minimal, renderer-only offline package', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(stage, 'package.json'), 'utf8'));
  assert.equal(manifest.main, 'desktop/main.cjs');
  assert.equal(manifest.name, 'dunk-dynasty');
  assert.equal(manifest.version, '0.0.0');
  assert.deepEqual(fs.readdirSync(stage).sort(), ['desktop', 'dist', 'package.json']);
  assert.deepEqual(fs.readdirSync(path.join(stage, 'desktop')).sort(), ['main.cjs', 'preload.cjs', 'security.cjs']);
  const packagedRenderer = path.join(stage, 'dist', 'desktop', 'app');
  assert.deepEqual(fs.readdirSync(packagedRenderer).sort(), ['assets', 'engine-smoke.html', 'engine-smoke.js', 'game.js', 'index.html', 'third-party-notices.html']);
  assert.equal(fs.existsSync(path.join(packagedRenderer, 'assets', 'manifest.json')), true);
  assert.equal(fs.existsSync(path.join(packagedRenderer, 'assets', 'licenses.json')), true);
  assert.equal(fs.existsSync(path.join(packagedRenderer, 'third-party-notices.html')), true);
  assert.equal(fs.existsSync(path.join(stage, 'dist', 'server')), false);
  assert.equal(fs.existsSync(path.join(stage, 'packages', 'server')), false);
  assert.equal(fs.existsSync(path.join(stage, 'node_modules')), false);
});
