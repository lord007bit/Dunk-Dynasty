/** Phase 6 journey screenshots + a11y/console assertions → isolated Playwright output. */
import { test, expect } from '@playwright/test';

test('p6 evidence: journey shots', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto('/game.html');
  await page.evaluate(() => {
    localStorage.removeItem('dd-profile-v1');
    localStorage.removeItem('dd-settings-v1');
  });
  await page.reload();
  await page.waitForSelector('body[data-game="ok"]', { timeout: 20000 });
  // 1) splash
  await expect(page.locator('#p6Splash')).toBeVisible();
  await page.waitForTimeout(400);
  await page.screenshot({ path: test.info().outputPath('p6-splash.png') });
  // 2) menu
  await page.click('#p6Splash');
  await expect(page.locator('#menu')).toBeVisible();
  await page.waitForTimeout(300);
  await page.screenshot({ path: test.info().outputPath('p6-menu.png') });
  // 3) customize
  await page.click('#openCustomize');
  await expect(page.locator('#screenCustomize')).toBeVisible();
  await page.waitForTimeout(300);
  await page.screenshot({ path: test.info().outputPath('p6-customize.png') });
  await page.click('#custBack');
  // 4) settings (deuteranopia palette applied for the shot)
  await page.click('#openSettings');
  await expect(page.locator('#screenSettings')).toBeVisible();
  await page.locator('#setHud .w-seg button').nth(2).click();
  await page.waitForTimeout(300);
  await page.screenshot({ path: test.info().outputPath('p6-settings-deuteranopia.png') });
  await page.locator('#setHud .w-seg button').nth(0).click();
  await page.click('#setBack');
  // 5) in-match theming: start pro, drive ~10 s of play, shot
  await page.click('[data-diff="pro"]');
  await page.waitForFunction(() => (window as unknown as { __game: { summary: () => { phase: string } } }).__game.summary().phase === 'play', null, { timeout: 20000 });
  await page.evaluate(() => {
    const g = (window as unknown as { __game: { queue: (e: Record<string, unknown>) => boolean; step: (n: number) => void } }).__game;
    g.queue({ shootHeld: true });
    g.step(66);
    g.queue({ shootRelease: true, shootHeld: false });
    g.step(1);
    g.queue({ shootRelease: false });
    g.step(500);
  });
  await page.waitForTimeout(500);
  await page.screenshot({ path: test.info().outputPath('p6-match-themed.png') });
  // 6) results (run out the clock)
  await page.evaluate(() => {
    (window as unknown as { __game: { step: (n: number) => void } }).__game.step(40000);
  });
  await page.waitForFunction(() => (window as unknown as { __game: { summary: () => { phase: string } } }).__game.summary().phase === 'results', null, { timeout: 20000 });
  await expect(page.locator('#results')).toBeVisible();
  await page.waitForTimeout(400);
  await page.screenshot({ path: test.info().outputPath('p6-results.png') });
  // console must be clean across the whole journey
  expect(errors).toEqual([]);
});
