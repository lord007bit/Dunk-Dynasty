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
    const runtime = await electronApp.evaluate(({ app }) => ({
      electron: process.versions.electron ?? null,
      chromium: process.versions.chrome ?? null,
      node: process.versions.node ?? null,
      v8: process.versions.v8 ?? null,
      platform: process.platform,
      arch: process.arch,
      resourcesPath: process.resourcesPath,
      appPath: app.getAppPath(),
    }));
    assert.ok(runtime.electron && runtime.chromium, `Electron runtime versions must be available: ${JSON.stringify(runtime)}`);
    const runtimeInfoPath = path.join(outputDir, 'runtime-versions.json');
    const runtimeRecords = fs.existsSync(runtimeInfoPath) ? JSON.parse(fs.readFileSync(runtimeInfoPath, 'utf8')) : [];
    const runtimeRecord = {
      ...runtime,
      notices: { electron: [], chromium: [] },
      launch: packagedExecutable ? 'packaged-executable' : 'source-electron',
    };
    runtimeRecords.push(runtimeRecord);
    const writeRuntimeEvidence = () => fs.writeFileSync(runtimeInfoPath, JSON.stringify(runtimeRecords, null, 2) + '\n');
    writeRuntimeEvidence();
    console.log(`[electron-runtime] ${JSON.stringify(runtimeRecord)}`);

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
      const [manifest, electronBody, chromiumBody] = await Promise.all([
        manifestResponse.json(),
        electronResponse.arrayBuffer(),
        chromiumResponse.arrayBuffer(),
      ]);
      return {
        manifest,
        electronBytes: electronBody.byteLength,
        chromiumBytes: chromiumBody.byteLength,
      };
    });
    assert.ok(Array.isArray(noticesContent.manifest.assets) && noticesContent.manifest.assets.length > 0, 'the offline notice page must expose the asset license manifest');
    assert.ok(noticesContent.electronBytes > 0 && noticesContent.chromiumBytes > 0, 'both runtime notice files must be locally readable');
    const notices = {
      electron: [{ source: 'packaged-app', bytes: noticesContent.electronBytes }],
      chromium: [{ source: 'packaged-app', bytes: noticesContent.chromiumBytes }],
    };
    runtimeRecord.notices = notices;
    writeRuntimeEvidence();
    console.log(`[electron-notices] ${JSON.stringify(notices)}`);
    if (process.env.GITHUB_STEP_SUMMARY) {
      const summary = `\n### Electron runtime evidence\n\n- Electron: ${runtime.electron}\n- Chromium: ${runtime.chromium}\n- Node: ${runtime.node}\n- Platform/arch: ${runtime.platform}/${runtime.arch}\n- Electron license bytes: ${notices.electron[0].bytes}\n- Chromium notice bytes: ${notices.chromium[0].bytes}\n- Launch: ${runtimeRecord.launch}\n`;
      fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
    }
    if (process.env.GITHUB_ACTIONS) {
      const evidence = `Electron=${runtime.electron}; Chromium=${runtime.chromium}; Node=${runtime.node}; platform=${runtime.platform}/${runtime.arch}; Electron license=${notices.electron[0].bytes} bytes; Chromium notices=${notices.chromium[0].bytes} bytes; launch=${runtimeRecord.launch}`;
      const escaped = evidence.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
      console.log(`::notice title=Embedded desktop runtime evidence::${escaped}`);
    }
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

    // Probe the primary backend on the actual Electron Chromium/GPU. A missing WebGPU adapter is
    // recorded so target-device qualification can distinguish unsupported from a failed renderer.
    await page.goto('app://dunk-dynasty/engine-smoke.html?renderer=webgpu');
    await page.waitForSelector('body[data-boot="ok-webgpu"], body[data-boot="ok-no-renderer"]', { timeout: timeoutMs });
    await page.waitForFunction(() => window.__dd?.capability !== undefined, null, { timeout: timeoutMs });
    const webgpuDiagnostic = await page.evaluate(() => {
      const dd = window.__dd;
      return {
        mode: dd?.rendererMode?.() ?? 'missing',
        capability: dd?.capability?.webgpu ?? null,
        renderables: dd?.sceneInfo?.().renderables ?? 0,
      };
    });
    assert.ok(['webgpu', 'no-renderer'].includes(webgpuDiagnostic.mode), `unexpected forced-WebGPU mode: ${JSON.stringify(webgpuDiagnostic)}`);
    if (webgpuDiagnostic.mode === 'webgpu') {
      await page.waitForFunction(() => (window.__dd?.sceneInfo?.().renderables ?? 0) > 0, null, { timeout: timeoutMs });
      await page.waitForTimeout(500);
      const webgpuReadback = await page.evaluate(() => window.__dd.readback());
      assert.ok(webgpuReadback.sd > 2, `WebGPU smoke scene should render nonblank pixels: ${JSON.stringify(webgpuReadback)}`);
      const missingTexture = await page.evaluate(() => window.__dd.missingTextureSmoke());
      assert.equal(missingTexture, true, 'WebGPU fallback texture must submit successfully in Electron');
      const capacity = await page.evaluate(() => window.__dd.capacitySmoke());
      assert.equal(capacity.requested, capacity.limit + 8, 'WebGPU capacity test should exceed the supported object count');
      assert.equal(capacity.rendered, capacity.limit, 'WebGPU must clamp draws without uniform/resource overflow');
      webgpuDiagnostic.readback = webgpuReadback;
      webgpuDiagnostic.capacity = capacity;
    }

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
    const webgl2Diagnostic = await page.evaluate(() => ({
      mode: window.__dd.rendererMode(),
      capability: window.__dd.capability?.webgl2 ?? null,
      renderables: window.__dd.sceneInfo().renderables,
    }));
    webgl2Diagnostic.readback = renderReadback;
    webgl2Diagnostic.capacity = capacity;
    runtimeRecord.graphics = { webgpu: webgpuDiagnostic, webgl2: webgl2Diagnostic };
    writeRuntimeEvidence();
    console.log(`[electron-renderers] ${JSON.stringify(runtimeRecord.graphics)}`);
    if (process.env.GITHUB_STEP_SUMMARY) {
      const summary = `\n### Electron renderer evidence\n\n- WebGPU mode: ${webgpuDiagnostic.mode}\n- WebGPU adapter: ${JSON.stringify(webgpuDiagnostic.capability?.adapterInfo ?? null)}\n- WebGL2 mode: ${webgl2Diagnostic.mode}\n- WebGL2 renderer: ${webgl2Diagnostic.capability?.renderer ?? 'unavailable'}\n- WebGL2 version: ${webgl2Diagnostic.capability?.version ?? 'unavailable'}\n`;
      fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
    }
    if (process.env.GITHUB_ACTIONS) {
      const evidence = `WebGPU=${webgpuDiagnostic.mode}; adapter=${JSON.stringify(webgpuDiagnostic.capability?.adapterInfo ?? null)}; WebGL2=${webgl2Diagnostic.mode}; renderer=${webgl2Diagnostic.capability?.renderer ?? 'unavailable'}; version=${webgl2Diagnostic.capability?.version ?? 'unavailable'}`;
      const escaped = evidence.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
      console.log(`::notice title=Electron renderer backend evidence::${escaped}`);
    }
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
  const message = error && typeof error === 'object' && 'stack' in error ? String(error.stack) : String(error);
  console.error(message);
  try {
    const outputDir = path.join(root, '.r1-output', 'desktop-runtime');
    fs.mkdirSync(outputDir, { recursive: true });
    fs.writeFileSync(path.join(outputDir, 'electron-smoke-failure.txt'), `${message}\n`);
    if (process.env.GITHUB_STEP_SUMMARY) {
      fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `\n### Electron smoke failed\n\n\`\`\`text\n${message}\n\`\`\`\n`);
    }
    if (process.env.GITHUB_ACTIONS) {
      const escaped = message.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
      console.log(`::error title=Electron smoke failed::${escaped}`);
    }
  } catch (reportError) {
    console.error('Failed to preserve Electron smoke diagnostics:', reportError);
  }
  process.exitCode = 1;
});
