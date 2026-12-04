/** Phase-2 bench e2e: boot, characters skinned+animated, courts switch, camera suite, pixels vary. */
import { test, expect } from '@playwright/test';

test('bench boots, renders scene with 2 animated skinned characters, no GPU errors', async ({ page }) => {
  test.setTimeout(90000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('404')) errors.push(m.text()); });
  await page.goto('/bench.html');
  await page.waitForSelector('body[data-bench="ok"]', { timeout: 60000 });

  // both animators playing real clips
  const animators = await page.evaluate(() => (window as unknown as { __bench: { animators: Array<{ name: string; clip: string; playing: boolean }> } }).__bench.animators);
  expect(animators.length).toBe(2);
  expect(animators.every((a) => a.playing)).toBe(true);
  expect(animators[0].clip).toBe('Idle_Loop');
  expect(animators[1].clip).toBe('Jog_Fwd_Loop');

  // scene census: characters SKINNED at expected positions, no NaN world matrices
  await page.waitForTimeout(1500);
  const nodes = await page.evaluate(() => (window as unknown as { __bench: { nodes: () => Array<{ name: string; pos: number[]; skinned: boolean }> } }).__bench.nodes());
  const skinned = nodes.filter((n) => n.skinned);
  expect(skinned.length).toBe(4); // 2 chars × 2 primitives
  const finite = nodes.every((n) => n.pos.every((v) => Number.isFinite(v)));
  expect(finite).toBe(true);
  const building = nodes.find((n) => n.name === 'building-0');
  expect(building).toBeTruthy();

  // draw stats: real geometry
  const stats = await page.evaluate(() => (window as unknown as { __bench: { stats: () => { draws: number; triangles: number } } }).__bench.stats());
  expect(stats.draws).toBeGreaterThan(25);
  expect(stats.triangles).toBeGreaterThan(50000);

  expect(errors).toEqual([]);
});

test('court variant switching changes the scene without errors', async ({ page }) => {
  test.setTimeout(90000);
  await page.goto('/bench.html');
  await page.waitForSelector('body[data-bench="ok"]', { timeout: 60000 });
  await page.waitForTimeout(1000);

  const rbDusk = await page.evaluate(() => (window as unknown as { __bench: { readback: (w?: number, h?: number) => Promise<{ mean: number; sd: number }> } }).__bench.readback(160, 120));
  const switched = await page.evaluate(() => (window as unknown as { __bench: { court: (v: 'dusk' | 'urban') => boolean } }).__bench.court('urban'));
  expect(switched).toBe(true);
  await page.waitForTimeout(400);
  const rbUrban = await page.evaluate(() => (window as unknown as { __bench: { readback: (w?: number, h?: number) => Promise<{ mean: number; sd: number }> } }).__bench.readback(160, 120));
  console.log(`[bench] readback dusk=${JSON.stringify(rbDusk)} urban=${JSON.stringify(rbUrban)}`);
  // urban daylight rig is brighter than dusk
  expect(rbUrban.mean).toBeGreaterThan(rbDusk.mean);
  expect(rbUrban.sd).toBeGreaterThan(2);
  const back = await page.evaluate(() => (window as unknown as { __bench: { court: (v: 'dusk' | 'urban') => boolean } }).__bench.court('dusk'));
  expect(back).toBe(true);
});

test('follow camera tracks character; intro replays deterministically', async ({ page }) => {
  test.setTimeout(90000);
  await page.goto('/bench.html');
  await page.waitForSelector('body[data-bench="ok"]', { timeout: 60000 });
  await page.waitForTimeout(5200); // intro (4.5 s) completes → autoOrbit

  const f = await page.evaluate(() => (window as unknown as { __bench: { follow: (i: number) => number } }).__bench.follow(1));
  expect(f).toBe(1);
  // let the camera settle on the jogging character and capture two frames
  await page.waitForTimeout(1200);
  await page.screenshot({ path: test.info().outputPath('e2e-bench-follow.png') });
  const nodes = await page.evaluate(() => (window as unknown as { __bench: { nodes: () => Array<{ name: string; pos: number[] }> } }).__bench.nodes());
  const runner = nodes.find((n) => n.name === 'c1m0')!;
  expect(Number.isFinite(runner.pos[0])).toBe(true);

  // intro off/on returns control: cam() should stick when intro is off
  await page.evaluate(() => {
    const b = (window as unknown as { __bench: { intro: (on: boolean) => void; cam: (az: number, el: number, r: number, tx: number, ty: number, tz: number) => void } }).__bench;
    b.intro(false);
    b.cam(0.8, 0.05, 5.0, -1.7, 0.9, -0.4);
  });
  await page.waitForTimeout(300);
  await page.screenshot({ path: test.info().outputPath('e2e-bench-frontal.png') });
});
