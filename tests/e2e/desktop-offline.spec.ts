import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from '@playwright/test';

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

test('offline renderer hides online actions and rejects connection hooks', async ({ page, baseURL }) => {
  test.skip(!fs.existsSync(desktopIndex), 'run npm run build:desktop (or npm run e2e:desktop) first');
  const origin = new URL(baseURL ?? 'http://127.0.0.1:4173').origin;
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
