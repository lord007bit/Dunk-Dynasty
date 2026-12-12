import fs from 'node:fs';
import path from 'node:path';
import { test, expect, type Page } from '@playwright/test';

const rendererRoot = path.resolve('dist/desktop/app');
const desktopIndex = path.join(rendererRoot, 'index.html');
const MIME: Record<string, string> = {
  '.glb': 'model/gltf-binary',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.wav': 'audio/wav',
};

async function serveOnlyDesktopFiles(page: Page, origin: string) {
  const externalRequests: string[] = [];
  const socketAttempts: string[] = [];
  page.on('request', (request) => {
    if (new URL(request.url()).origin !== origin) externalRequests.push(request.url());
  });
  page.on('websocket', (socket) => socketAttempts.push(socket.url()));
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) {
      await route.abort();
      return;
    }
    const pathname = decodeURIComponent(url.pathname);
    const relative = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
    const file = path.resolve(rendererRoot, relative);
    const insideRoot = file === rendererRoot || file.startsWith(rendererRoot + path.sep);
    if (!insideRoot || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
      await route.fulfill({ status: 404, body: 'not found' });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream',
      body: fs.readFileSync(file),
    });
  });
  return { externalRequests, socketAttempts };
}

test('offline renderer hides online actions and rejects connection hooks', async ({ page, baseURL }) => {
  test.skip(!fs.existsSync(desktopIndex), 'run npm run build:desktop (or npm run e2e:desktop) first');
  const origin = new URL(baseURL ?? 'http://127.0.0.1:4173').origin;
  const { externalRequests, socketAttempts } = await serveOnlyDesktopFiles(page, origin);

  await page.goto('/');
  await page.waitForSelector('body[data-game="ok"]', { timeout: 20000 });
  await expect(page.locator('#online')).toBeHidden();
  await expect(page.locator('#race')).toBeHidden();
  await expect(page.locator('#createRoom')).toBeHidden();
  await expect(page.locator('#joinRoom')).toBeHidden();

  const queueAccepted = await page.evaluate(() => {
    const game = (window as unknown as { __game: { net: (action: 'queue') => boolean } }).__game;
    return game.net('queue');
  });
  expect(queueAccepted).toBe(false);
  await page.locator('[data-diff="pro"]').click();
  await expect.poll(async () => page.evaluate(() => {
    const game = (window as unknown as { __game: { summary: () => { mode: string } } }).__game;
    return game.summary().mode;
  })).toBe('local');
  expect(socketAttempts).toEqual([]);
  expect(externalRequests).toEqual([]);
});

test('WebGPU device loss recreates scene resources on the WebGL2 fallback', async ({ page, baseURL }) => {
  test.skip(!fs.existsSync(desktopIndex), 'run npm run build:desktop (or npm run e2e:desktop) first');
  const origin = new URL(baseURL ?? 'http://127.0.0.1:4173').origin;
  const { externalRequests, socketAttempts } = await serveOnlyDesktopFiles(page, origin);
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.stack ?? error.message));

  await page.goto('/engine-smoke.html?renderer=webgpu');
  await page.waitForSelector('body[data-boot="ok-webgpu"], body[data-boot="ok-no-renderer"]', { timeout: 30000 });
  const boot = await page.getAttribute('body', 'data-boot');
  test.skip(boot !== 'ok-webgpu', 'WebGPU device-loss transition cannot run without the primary backend');
  await page.evaluate(() => (window as unknown as { __dd: { simulateWebGpuDeviceLoss: () => void } }).__dd.simulateWebGpuDeviceLoss());
  await page.waitForSelector('body[data-boot="ok-webgl2"]', { timeout: 30000 });
  await page.waitForFunction(() => {
    const dd = (window as unknown as { __dd?: { rendererMode?: () => string; sceneInfo?: () => { renderables: number } } }).__dd;
    return dd?.rendererMode?.() === 'webgl2' && (dd.sceneInfo?.().renderables ?? 0) > 0;
  });
  const readback = await page.evaluate(() => (window as unknown as {
    __dd: { readback: () => Promise<{ mean: number; sd: number }> };
  }).__dd.readback());
  expect(readback.sd).toBeGreaterThan(2);
  expect(pageErrors).toEqual([]);
  expect(socketAttempts).toEqual([]);
  expect(externalRequests).toEqual([]);
});

test('packaged WebGL2 fallback renders and survives resize, capacity, and teardown', async ({ page, baseURL }) => {
  test.skip(!fs.existsSync(desktopIndex), 'run npm run build:desktop (or npm run e2e:desktop) first');
  const origin = new URL(baseURL ?? 'http://127.0.0.1:4173').origin;
  const { externalRequests, socketAttempts } = await serveOnlyDesktopFiles(page, origin);
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.stack ?? error.message));

  await page.goto('/engine-smoke.html?renderer=webgl2');
  await page.waitForSelector('body[data-boot="ok-webgl2"]', { timeout: 30000 });
  await page.waitForFunction(() => {
    const dd = (window as unknown as { __dd?: { rendererMode?: () => string; sceneInfo?: () => { renderables: number } } }).__dd;
    return dd?.rendererMode?.() === 'webgl2' && (dd.sceneInfo?.().renderables ?? 0) > 0;
  });
  await page.waitForTimeout(250);

  const readback = await page.evaluate(() => (window as unknown as {
    __dd: { readback: () => Promise<{ mean: number; sd: number }> };
  }).__dd.readback());
  expect(readback.sd).toBeGreaterThan(2);

  const contextRestored = await page.evaluate(async () => {
    const canvas = document.querySelector('#app canvas');
    if (!(canvas instanceof HTMLCanvasElement)) return false;
    const gl = canvas.getContext('webgl2');
    const extension = gl?.getExtension('WEBGL_lose_context');
    if (!extension) return false;
    const restored = new Promise<boolean>((resolve) => {
      const timeout = window.setTimeout(() => resolve(false), 5000);
      canvas.addEventListener('webglcontextrestored', () => { window.clearTimeout(timeout); resolve(true); }, { once: true });
    });
    extension.loseContext();
    window.setTimeout(() => extension.restoreContext(), 100);
    return restored;
  });
  expect(contextRestored).toBe(true);
  const restoredReadback = await page.evaluate(() => (window as unknown as {
    __dd: { readback: () => Promise<{ mean: number; sd: number }> };
  }).__dd.readback());
  expect(restoredReadback.sd).toBeGreaterThan(2);
  await page.waitForTimeout(100);
  expect(pageErrors).toEqual([]);

  const capacity = await page.evaluate(() => (window as unknown as {
    __dd: { capacitySmoke: () => { requested: number; rendered: number; draws: number; limit: number } };
  }).__dd.capacitySmoke());
  expect(capacity.requested).toBe(capacity.limit + 8);
  expect(capacity.rendered).toBe(capacity.limit);
  expect(capacity.draws).toBeGreaterThan(0);
  await page.waitForTimeout(100);
  expect(pageErrors).toEqual([]);

  await page.setViewportSize({ width: 900, height: 650 });
  await page.waitForFunction(() => {
    const canvas = document.querySelector('#app canvas');
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    return canvas instanceof HTMLCanvasElement
      && canvas.width === Math.floor(canvas.clientWidth * dpr)
      && canvas.height === Math.floor(canvas.clientHeight * dpr);
  });
  await page.evaluate(() => (window as unknown as { __dd: { destroyRenderer: () => void } }).__dd.destroyRenderer());
  await expect(page.locator('body')).toHaveAttribute('data-boot', 'ok-no-renderer');
  expect(pageErrors).toEqual([]);
  expect(socketAttempts).toEqual([]);
  expect(externalRequests).toEqual([]);
});
