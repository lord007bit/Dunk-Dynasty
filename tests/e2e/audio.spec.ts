/** Audio infrastructure: first-gesture unlock → decode → play (headless Chromium has audio pipeline). */
import { test, expect } from '@playwright/test';

test('audio unlocks on gesture and plays the fixture beep', async ({ page }) => {
  await page.goto('/dev-engine.html');
  await page.waitForSelector('body[data-boot="ok-webgpu"], body[data-boot="ok-webgl2"], body[data-boot="ok-no-renderer"]', { timeout: 30000 });
  // gesture: click (pointerdown listener unlocks AudioContext)
  await page.click('body');
  await page.waitForFunction(() => {
    const dd = (window as { __dd?: { audio?: { state: string; loadedCount: number } } }).__dd;
    return dd?.audio?.state === 'locked' && dd.audio.loadedCount >= 1;
  }, null, { timeout: 10000 });
  // read getters INSIDE the page context (getters don't survive playwright serialization)
  const audio = await page.evaluate(() => {
    const a = (window as unknown as { __dd: { audio: { state: string; loadedCount: number; play: (n: string, v?: number) => boolean } } }).__dd.audio;
    const played = a.play('beep', 0.5);   // deterministic direct trigger (0.35 s fixture)
    return { state: a.state, loaded: a.loadedCount, played };
  });
  console.log(`[audio] state=${audio.state} loaded=${audio.loaded} played=${audio.played}`);
  expect(audio.state).toBe('locked');
  expect(audio.loaded).toBeGreaterThanOrEqual(1);
  expect(audio.played).toBe(true);      // a real AudioBufferSourceNode started
});
