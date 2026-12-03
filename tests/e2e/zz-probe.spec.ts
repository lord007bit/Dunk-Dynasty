import { test } from '@playwright/test';
test('sandbox liveness probe', async ({ page }) => {
  page.on('pageerror', (e) => console.log('PAGEERROR:', e.message.slice(0, 250)));
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') console.log('CONSOLE:', m.text().slice(0, 200)); });
  await page.goto('/sandbox.html');
  await page.waitForSelector('body[data-sandbox="ok"]', { timeout: 45000 });
  await page.waitForTimeout(1500);
  const s1 = await page.evaluate(() => {
    const w = window as unknown as { __sandbox: { summary: () => { tick: number; ball: [number, number, number] } } };
    return w.__sandbox.summary();
  });
  await page.waitForTimeout(1500);
  const s2 = await page.evaluate(() => (window as unknown as { __sandbox: { summary: () => { tick: number } } }).__sandbox.summary());
  console.log(`tick: ${s1.tick} → ${s2.tick} (delta ${s2.tick - s1.tick} over 1.5 s, expect 180)`);
  await page.keyboard.down('KeyW');
  await page.waitForTimeout(1300);
  await page.keyboard.up('KeyW');
  const s3 = await page.evaluate(() => (window as unknown as { __sandbox: { summary: () => { tick: number; players: Array<{ x: number; z: number; locomotion: number }> } } }).__sandbox.summary());
  console.log(`after W-hold: tick ${s3.tick}, pos ${s3.players[0].x.toFixed(2)},${s3.players[0].z.toFixed(2)}, loco ${s3.players[0].locomotion.toFixed(3)}`);
});
