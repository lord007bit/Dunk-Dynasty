import { expect, test } from '@playwright/test';

const bootTimeout = 60_000;

test('WebGL2 character bench uses CPU skinning and renders readback pixels', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  await page.goto('/bench.html?renderer=webgl2');
  await page.waitForFunction(() => ['ok', 'error'].includes(document.body.dataset.bench ?? ''), null, { timeout: bootTimeout });
  expect(await page.getAttribute('body', 'data-bench')).toBe('ok');

  const result = await page.evaluate(async () => {
    const bench = (window as unknown as { __bench: {
      readback: (width?: number, height?: number) => Promise<{ mean: number; sd: number }>;
      dumpJoints: (index: number) => Promise<{ error?: string; backend?: string }>;
    } }).__bench;
    return { pixels: await bench.readback(160, 120), joints: await bench.dumpJoints(0) };
  });
  expect(result.pixels.sd).toBeGreaterThan(2);
  expect(result.joints.error).toContain('require WebGPU');
  expect(result.joints.backend).toMatch(/WebGL|OpenGL/i);
  expect(errors).toEqual([]);
});

test('WebGL2 sandbox updates its dynamic net and renders a local simulation scene', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  await page.goto('/sandbox.html?renderer=webgl2');
  await page.waitForFunction(() => ['ok', 'error'].includes(document.body.dataset.sandbox ?? ''), null, { timeout: bootTimeout });
  expect(await page.getAttribute('body', 'data-sandbox')).toBe('ok');

  const result = await page.evaluate(async () => {
    const sandbox = (window as unknown as { __sandbox: {
      readback: (width?: number, height?: number) => Promise<{ mean: number; sd: number }>;
      summary: () => unknown;
    } }).__sandbox;
    return { pixels: await sandbox.readback(160, 120), summary: sandbox.summary() };
  });
  expect(result.pixels.sd).toBeGreaterThan(2);
  expect(result.summary).toBeTruthy();
  expect(errors).toEqual([]);
});
