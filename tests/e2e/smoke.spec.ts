/** E2E boot smoke: real Chromium boots the engine, HUD lives, WS heartbeats, and — when WebGPU
 *  is available headless (SwiftShader, G1-verified) — the scene actually renders pixels. */
import { test, expect } from '@playwright/test';

test('engine boots with no console errors', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('/dev-engine.html');
  await page.waitForSelector('body[data-boot="ok-webgpu"], body[data-boot="ok-webgl2"], body[data-boot="ok-no-renderer"]', { timeout: 30000 });
  const boot = await page.getAttribute('body', 'data-boot');
  console.log(`[smoke] boot mode: ${boot}`);
  expect(errors).toEqual([]);
  await page.screenshot({ path: test.info().outputPath('e2e-boot.png'), fullPage: false });
});

test('WebGPU missing-texture fallback can be initialized and rendered', async ({ page }) => {
  await page.goto('/dev-engine.html');
  await page.waitForSelector('body[data-boot="ok-webgpu"], body[data-boot="ok-webgl2"], body[data-boot="ok-no-renderer"]', { timeout: 30000 });
  const boot = await page.getAttribute('body', 'data-boot');
  test.skip(boot !== 'ok-webgpu', 'primary WebGPU backend is unavailable in this environment');
  const result = await page.evaluate(() => (window as unknown as {
    __dd: { missingTextureSmoke: () => Promise<boolean> };
  }).__dd.missingTextureSmoke());
  expect(result).toBe(true);
});

test('HUD shows live diagnostics', async ({ page }) => {
  await page.goto('/dev-engine.html');
  await page.waitForSelector('body[data-boot="ok-webgpu"], body[data-boot="ok-webgl2"], body[data-boot="ok-no-renderer"]', { timeout: 30000 });
  await page.waitForFunction(() => {
    const el = document.getElementById('hud-body');
    return el !== null && el.textContent !== 'booting…' && el.textContent!.includes('fps');
  }, null, { timeout: 10000 });
  const hudText = await page.textContent('#hud-body');
  expect(hudText).toContain('renderer');
  expect(hudText).toContain('draw calls');
});

test('WebGPU renderer caps object count without exhausting the frame ring', async ({ page }) => {
  await page.goto('/dev-engine.html');
  await page.waitForSelector('body[data-boot="ok-webgpu"], body[data-boot="ok-webgl2"], body[data-boot="ok-no-renderer"]', { timeout: 30000 });
  const boot = await page.getAttribute('body', 'data-boot');
  test.skip(boot !== 'ok-webgpu', 'primary WebGPU backend is unavailable in this environment');
  const result = await page.evaluate(() => (window as unknown as {
    __dd: { capacitySmoke: () => { requested: number; rendered: number; limit: number; draws: number } };
  }).__dd.capacitySmoke());
  expect(result.requested).toBe(result.limit + 8);
  expect(result.rendered).toBe(result.limit);
  expect(result.draws).toBeGreaterThan(0);
});

test('websocket heartbeat + rtt measured', async ({ page }) => {
  await page.goto('/dev-engine.html');
  await page.waitForFunction(() => (window as { __dd?: { net?: { rtt: number | null; status: string } } }).__dd?.net !== undefined, null, { timeout: 15000 });
  await page.waitForFunction(() => {
    const dd = (window as { __dd?: { net?: { rtt: number | null; status: string } } }).__dd!;
    return dd.net!.status === 'connected' && dd.net!.rtt !== null;
  }, null, { timeout: 15000 });
  const rtt = await page.evaluate(() => (window as unknown as { __dd: { net: { rtt: number } } }).__dd.net.rtt);
  expect(rtt).toBeGreaterThanOrEqual(0);
});

test('WebGPU or WebGL2 fallback renders real pixels when available', async ({ page }) => {
  await page.goto('/dev-engine.html');
  await page.waitForSelector('body[data-boot="ok-webgpu"], body[data-boot="ok-webgl2"], body[data-boot="ok-no-renderer"]', { timeout: 30000 });
  const boot = await page.getAttribute('body', 'data-boot');
  test.skip(boot === 'ok-no-renderer', 'neither WebGPU nor WebGL2 is available in this environment');
  await page.waitForTimeout(1000);
  const rb = await page.evaluate(() => (window as unknown as { __dd: { readback: () => Promise<{ mean: number; sd: number }> } }).__dd.readback());
  console.log(`[smoke] ${boot} readback: ${JSON.stringify(rb)}`);
  expect(rb.sd).toBeGreaterThan(2); // non-blank, structured image
  await page.screenshot({ path: test.info().outputPath('e2e-render-backend.png') });
});

test('manifest loaded with fixture integrity', async ({ page }) => {
  await page.goto('/dev-engine.html');
  await page.waitForSelector('body[data-boot="ok-webgpu"], body[data-boot="ok-webgl2"], body[data-boot="ok-no-renderer"]', { timeout: 30000 });
  const missing = await page.evaluate(() => {
    const logs = (window as { __dd?: { logs?: () => Array<{ level: string; msg: string }> } }).__dd?.logs?.() ?? [];
    return logs.filter((l) => l.msg.startsWith('missing asset')).length;
  });
  expect(missing).toBe(0);
});
