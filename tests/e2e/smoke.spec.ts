/** E2E boot smoke: real Chromium boots the engine, HUD lives, WS heartbeats, and — when WebGPU
 *  is available headless (SwiftShader, G1-verified) — the scene actually renders pixels. */
import { test, expect } from '@playwright/test';

test('engine boots with no console errors', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('/dev-engine.html');
  await page.waitForSelector('body[data-boot="ok-webgpu"], body[data-boot="ok-no-webgpu"]', { timeout: 30000 });
  const boot = await page.getAttribute('body', 'data-boot');
  console.log(`[smoke] boot mode: ${boot}`);
  expect(errors).toEqual([]);
  await page.screenshot({ path: test.info().outputPath('e2e-boot.png'), fullPage: false });
});

test('HUD shows live diagnostics', async ({ page }) => {
  await page.goto('/dev-engine.html');
  await page.waitForSelector('body[data-boot="ok-webgpu"], body[data-boot="ok-no-webgpu"]', { timeout: 30000 });
  await page.waitForFunction(() => {
    const el = document.getElementById('hud-body');
    return el !== null && el.textContent !== 'booting…' && el.textContent!.includes('fps');
  }, null, { timeout: 10000 });
  const hudText = await page.textContent('#hud-body');
  expect(hudText).toContain('renderer');
  expect(hudText).toContain('draw calls');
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

test('WebGPU renders real pixels (offscreen readback) when available', async ({ page }) => {
  await page.goto('/dev-engine.html');
  await page.waitForSelector('body[data-boot="ok-webgpu"], body[data-boot="ok-no-webgpu"]', { timeout: 30000 });
  const boot = await page.getAttribute('body', 'data-boot');
  test.skip(boot !== 'ok-webgpu', 'headless WebGPU unavailable in this environment — documented limitation');
  // let the scene render a few frames
  await page.waitForTimeout(1000);
  const rb = await page.evaluate(() => (window as unknown as { __dd: { readback: () => Promise<{ mean: number; sd: number }> } }).__dd.readback());
  console.log(`[smoke] offscreen readback: ${JSON.stringify(rb)}`);
  expect(rb.sd).toBeGreaterThan(2); // non-blank, structured image
  await page.screenshot({ path: test.info().outputPath('e2e-webgpu-render.png') });
});

test('manifest loaded with fixture integrity', async ({ page }) => {
  await page.goto('/dev-engine.html');
  await page.waitForSelector('body[data-boot="ok-webgpu"], body[data-boot="ok-no-webgpu"]', { timeout: 30000 });
  const missing = await page.evaluate(() => {
    const logs = (window as { __dd?: { logs?: () => Array<{ level: string; msg: string }> } }).__dd?.logs?.() ?? [];
    return logs.filter((l) => l.msg.startsWith('missing asset')).length;
  });
  expect(missing).toBe(0);
});
