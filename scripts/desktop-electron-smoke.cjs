'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { _electron: electron } = require('playwright');

const root = path.resolve(__dirname, '..');
const outputDir = path.join(root, '.r1-output', 'desktop-runtime');
const auditPath = path.join(outputDir, 'blocked-external-origins.log');
const timeoutMs = 20000;

function isAppRequest(requestUrl) {
  try {
    const url = new URL(requestUrl);
    return url.protocol === 'app:' && url.hostname === 'dunk-dynasty' && !url.port;
  } catch {
    return false;
  }
}

async function waitForSummary(page, expectedMode) {
  await page.waitForFunction((mode) => {
    const game = window.__game;
    return game?.summary?.()?.mode === mode;
  }, expectedMode, { timeout: timeoutMs });
}

async function main() {
  fs.mkdirSync(outputDir, { recursive: true });
  fs.writeFileSync(auditPath, '');
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dunk-dynasty-electron-'));

  const externalRequests = [];
  const websocketAttempts = [];
  const pageErrors = [];
  let electronApp;

  try {
    const packagedExecutable = process.env.DD_DESKTOP_ELECTRON_EXECUTABLE;
    electronApp = await electron.launch({
      ...(packagedExecutable ? { executablePath: packagedExecutable } : {}),
      args: packagedExecutable ? [`--user-data-dir=${profileDir}`] : [`--user-data-dir=${profileDir}`, root],
      timeout: 45000,
      env: {
        ...process.env,
        DD_DESKTOP_DEVTOOLS: '0',
        DD_DESKTOP_EGRESS_AUDIT_PATH: auditPath,
      },
    });
    const page = await electronApp.firstWindow();
    page.on('request', (request) => {
      if (!isAppRequest(request.url())) {
        try { externalRequests.push(new URL(request.url()).origin); } catch { externalRequests.push('invalid-url'); }
      }
    });
    page.on('websocket', (socket) => websocketAttempts.push(socket.url()));
    page.on('pageerror', (error) => pageErrors.push(error.message));

    await page.waitForSelector('body[data-game="ok"]', { timeout: timeoutMs });
    const runtime = await page.evaluate(() => window.__DD_DESKTOP__);
    assert.deepEqual(runtime, { offline: true, runtime: 'electron' }, 'preload must expose only the offline marker');

    for (const selector of ['#online', '#race', '#createRoom', '#joinRoom']) {
      assert.equal(await page.locator(selector).isVisible(), false, `${selector} must be hidden in the offline package`);
    }
    const queueAccepted = await page.evaluate(() => window.__game.net('queue'));
    assert.equal(queueAccepted, false, 'the desktop game hook must reject network queue actions');

    await page.locator('[data-diff="pro"]').click();
    await waitForSummary(page, 'local');
    await page.locator('#returnMenu').click();
    await page.locator('#practice').click();
    await waitForSummary(page, 'practice');

    await page.waitForTimeout(250);
    const blockedOrigins = fs.readFileSync(auditPath, 'utf8').trim();
    assert.equal(blockedOrigins, '', `Electron blocked outbound requests:\n${blockedOrigins}`);
    assert.deepEqual(externalRequests, [], 'renderer must not attempt requests outside app://dunk-dynasty');
    assert.deepEqual(websocketAttempts, [], 'renderer must not attempt WebSocket connections');
    assert.deepEqual(pageErrors, [], 'renderer must not report uncaught errors');
    console.log('Electron offline smoke passed: local match/practice launched; no external or WebSocket attempts.');
  } finally {
    try {
      if (electronApp) await electronApp.close();
    } finally {
      fs.rmSync(profileDir, { recursive: true, force: true });
    }
  }
}

main().catch((error) => {
  if (error && typeof error === 'object' && 'stack' in error) console.error(error.stack);
  else console.error(String(error));
  process.exitCode = 1;
});
