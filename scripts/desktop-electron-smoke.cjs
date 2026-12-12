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
    const runtime = await electronApp.evaluate(({ app }) => {
      const fs = require('node:fs');
      const path = require('node:path');
      const appPath = app.getAppPath();
      const resourcesPath = process.resourcesPath;
      const appNoticeDir = path.join(appPath, 'dist', 'desktop', 'app', 'assets', 'legal');
      const collectNotices = (candidates) => candidates.flatMap(({ source, file }) => {
        try {
          const stat = fs.statSync(file);
          return stat.isFile() && stat.size > 0 ? [{ source, bytes: stat.size }] : [];
        } catch {
          return [];
        }
      });
      const noticeCandidates = {
        electron: [
          { source: 'packaged-app', file: path.join(appNoticeDir, 'ELECTRON-LICENSE.txt') },
          { source: 'electron-runtime', file: path.join(resourcesPath, 'LICENSE') },
          { source: 'electron-runtime-parent', file: path.join(path.dirname(resourcesPath), 'LICENSE') },
        ],
        chromium: [
          { source: 'packaged-app', file: path.join(appNoticeDir, 'CHROMIUM-LICENSES.html') },
          { source: 'electron-runtime', file: path.join(resourcesPath, 'LICENSES.chromium.html') },
          { source: 'electron-runtime-parent', file: path.join(path.dirname(resourcesPath), 'LICENSES.chromium.html') },
        ],
      };
      return {
        electron: process.versions.electron ?? null,
        chromium: process.versions.chrome ?? null,
        node: process.versions.node ?? null,
        v8: process.versions.v8 ?? null,
        platform: process.platform,
        arch: process.arch,
        resourcesPath,
        appPath,
        notices: Object.fromEntries(Object.entries(noticeCandidates).map(([name, candidates]) => [name, collectNotices(candidates)])),
      };
    });
    assert.ok(runtime.electron && runtime.chromium, `Electron runtime versions must be available: ${JSON.stringify(runtime)}`);
    const notices = runtime.notices;
    const runtimeRecord = { ...runtime, notices, launch: packagedExecutable ? 'packaged-executable' : 'source-electron' };
    const runtimeInfoPath = path.join(outputDir, 'runtime-versions.json');
    const previousRuntimeRecords = fs.existsSync(runtimeInfoPath) ? JSON.parse(fs.readFileSync(runtimeInfoPath, 'utf8')) : [];
    previousRuntimeRecords.push(runtimeRecord);
    fs.writeFileSync(runtimeInfoPath, JSON.stringify(previousRuntimeRecords, null, 2) + '\n');
    console.log(`[electron-runtime] ${JSON.stringify(runtimeRecord)}`);
    if (process.env.GITHUB_STEP_SUMMARY) {
      const summary = `\n### Electron runtime evidence\n\n- Electron: ${runtime.electron}\n- Chromium: ${runtime.chromium}\n- Node: ${runtime.node}\n- Platform/arch: ${runtime.platform}/${runtime.arch}\n- Packaged Electron license: ${notices.electron.some(({ source }) => source === 'packaged-app')}\n- Packaged Chromium notices: ${notices.chromium.some(({ source }) => source === 'packaged-app')}\n- Launch: ${runtimeRecord.launch}\n`;
      fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
    }
    assert.ok(notices.electron.some(({ source }) => source === 'packaged-app'), 'the offline app must embed the Electron license notice');
    assert.ok(notices.chromium.some(({ source }) => source === 'packaged-app'), 'the offline app must embed the Chromium/component notices');

    const page = await electronApp.firstWindow();
    page.on('request', (request) => {
      if (!isAppRequest(request.url())) {
        try { externalRequests.push(new URL(request.url()).origin); } catch { externalRequests.push('invalid-url'); }
      }
    });
    page.on('websocket', (socket) => websocketAttempts.push(socket.url()));
    page.on('pageerror', (error) => pageErrors.push(error.message));

    await page.waitForSelector('body[data-game="ok"]', { timeout: timeoutMs });
    const desktopBridge = await page.evaluate(() => window.__DD_DESKTOP__);
    assert.deepEqual(desktopBridge, { offline: true, runtime: 'electron' }, 'preload must expose only the offline marker');
    const noticesLink = page.locator('#dd-third-party-notices');
    assert.equal(await noticesLink.isVisible(), true, 'the game must expose its offline third-party notices page');
    await noticesLink.click();
    await page.waitForSelector('text=Third-party notices', { timeout: timeoutMs });
    const noticesContent = await page.evaluate(async () => {
      const [manifestResponse, electronResponse, chromiumResponse] = await Promise.all([
        fetch('/assets/licenses.json'),
        fetch('/assets/legal/ELECTRON-LICENSE.txt'),
        fetch('/assets/legal/CHROMIUM-LICENSES.html'),
      ]);
      if (!manifestResponse.ok) throw new Error(`license manifest returned ${manifestResponse.status}`);
      if (!electronResponse.ok) throw new Error(`Electron license returned ${electronResponse.status}`);
      if (!chromiumResponse.ok) throw new Error(`Chromium notices returned ${chromiumResponse.status}`);
      return {
        manifest: await manifestResponse.json(),
        electronBytes: (await electronResponse.text()).length,
        chromiumBytes: (await chromiumResponse.text()).length,
      };
    });
    assert.ok(Array.isArray(noticesContent.manifest.assets) && noticesContent.manifest.assets.length > 0, 'the offline notice page must expose the asset license manifest');
    assert.ok(noticesContent.electronBytes > 0 && noticesContent.chromiumBytes > 0, 'both runtime notice files must be locally readable');
    await page.goto('app://dunk-dynasty/');
    await page.waitForSelector('body[data-game="ok"]', { timeout: timeoutMs });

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

    // Exercise the packaged OpenGL-capable fallback independently of the WebGPU primary path.
    await page.goto('app://dunk-dynasty/engine-smoke.html?renderer=webgl2');
    await page.waitForSelector('body[data-boot="ok-webgl2"]', { timeout: timeoutMs });
    await page.waitForFunction(() => {
      const dd = window.__dd;
      return dd?.rendererMode?.() === 'webgl2' && dd.sceneInfo?.().renderables > 0;
    }, null, { timeout: timeoutMs });
    await page.waitForTimeout(500);
    const renderReadback = await page.evaluate(() => window.__dd.readback());
    assert.ok(renderReadback.sd > 2, `WebGL2 smoke scene should render nonblank pixels: ${JSON.stringify(renderReadback)}`);
    const capacity = await page.evaluate(() => window.__dd.capacitySmoke());
    assert.equal(capacity.requested, capacity.limit + 8, 'capacity test should exceed the supported object count');
    assert.equal(capacity.rendered, capacity.limit, 'fallback must clamp draws without uniform/resource overflow');
    await page.setViewportSize({ width: 1000, height: 700 });
    await page.waitForFunction(() => {
      const canvas = document.querySelector('#app canvas');
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      return canvas instanceof HTMLCanvasElement
        && canvas.width === Math.floor(canvas.clientWidth * dpr)
        && canvas.height === Math.floor(canvas.clientHeight * dpr);
    }, null, { timeout: timeoutMs });
    await page.evaluate(() => window.__dd.destroyRenderer());
    await page.waitForSelector('body[data-boot="ok-no-renderer"]', { timeout: timeoutMs });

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
