/**
 * Phase-4 game e2e: the 1v1 slice boots from the menu, human input scores through the real
 * meter/contest pipeline, bot-vs-bot matches complete with zero illegal FSM transitions,
 * and rematch restores the loop (D-8). Headless SwiftShader — sim progress asserted via the
 * __game hooks (time-independent), not frame counts.
 */
import { test, expect } from '@playwright/test';

type GameSummary = {
  phase: 'menu' | 'intro' | 'countdown' | 'play' | 'beat' | 'results';
  score: [number, number];
  winner: number | null;
  matchClock: number;
  shotClock: number;
  suddenDeath: boolean;
  illegalTransitions: number;
  beat: string | null;
  tick: number;
  stats: Array<{ fga: number; fgm: number; stl: number; blk: number; violations: number }>;
  difficulty: string;
};

const S = (page: import('@playwright/test').Page): Promise<GameSummary> =>
  page.evaluate(() => (window as unknown as { __game: { summary: () => GameSummary } }).__game.summary());

test('game boots clean from the menu: no errors, canvas present', async ({ page }) => {
  await page.goto('/game.html');
  await page.waitForSelector('body[data-game="ok"]', { timeout: 20000 });
  // P6: full journey starts on the splash — any click advances it to the main menu
  await expect(page.locator('#p6Splash')).toBeVisible();
  await page.click('#p6Splash');
  await expect(page.locator('#menu')).toBeVisible();
  await expect(page.locator('#c')).toBeVisible();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.waitForTimeout(500);
  expect(errors).toEqual([]);
  expect((await S(page)).phase).toBe('menu');
});

test('menu → Pro → countdown → play; human shot through the meter scores; beat resets', async ({ page }) => {
  await page.goto('/game.html?seed=424242');
  await page.waitForSelector('body[data-game="ok"]', { timeout: 20000 });
  await page.click('[data-diff="pro"]');
  await page.waitForFunction(() => (window as unknown as { __game: { summary: () => GameSummary } }).__game.summary().phase === 'play', null, { timeout: 20000 });
  let s = await S(page);
  expect(s.illegalTransitions).toBe(0);
  // drive a perfect-timing shot through the hooks: hold 66 ticks (ideal 0.55 s), release
  await page.evaluate(() => {
    const g = (window as unknown as { __game: { queue: (e: Record<string, unknown>) => boolean; step: (n: number) => void } }).__game;
    g.queue({ shootHeld: true });
    g.step(66);
    g.queue({ shootRelease: true, shootHeld: false });
    g.step(1);
    g.queue({ shootRelease: false });
    g.step(300);
  });
  s = await S(page);
  expect(s.stats[0].fga).toBeGreaterThanOrEqual(1);
  expect(s.stats[0].fgm).toBeGreaterThanOrEqual(1); // ideal-timing release converts (P4 recalibrated solve)
  expect(s.score[0]).toBeGreaterThanOrEqual(2);
  expect(s.illegalTransitions).toBe(0);
  // beat phase must follow a made basket (D-8) — run a bit further and observe a beat text at some point
  await page.evaluate(() => {
    const g = (window as unknown as { __game: { step: (n: number) => void } }).__game;
    g.step(400);
  });
  s = await S(page);
  expect(['play', 'beat', 'countdown']).toContain(s.phase);
  expect(s.illegalTransitions).toBe(0);
});

test('bot-vs-bot watch mode: full match completes with zero illegal transitions', async ({ page }) => {
  await page.goto('/game.html');
  await page.waitForSelector('body[data-game="ok"]', { timeout: 20000 });
  await page.click('#p6Splash'); // P6 splash → main menu
  await page.click('#watch');
  await page.waitForFunction(() => (window as unknown as { __game: { summary: () => GameSummary } }).__game.summary().phase === 'play', null, { timeout: 20000 });
  // headless-step to results in chunks (bot matches ≈ 8-16 k sim ticks); pause the RAF
  // accumulator so hook steps are the ONLY sim advance (deterministic tick counts)
  await page.evaluate(() => (window as unknown as { __game: { setPaused: (b: boolean) => boolean } }).__game.setPaused(true));
  for (let i = 0; i < 60; i++) {
    await page.evaluate(() => {
      const g = (window as unknown as { __game: { step: (n: number) => void; summary: () => GameSummary } }).__game;
      if (g.summary().phase !== 'results') g.step(500);
    });
    const s = await S(page);
    if (s.phase === 'results') break;
  }
  const s = await S(page);
  expect(s.phase).toBe('results');
  expect(s.winner).not.toBeNull();
  expect(s.illegalTransitions).toBe(0);
  expect(s.score[0] + s.score[1]).toBeGreaterThanOrEqual(11); // target reached (no cap-out epidemic)
  // rematch resets the loop (results → countdown)
  await page.click('#resRematch'); // P6 results panel owns rematch
  await page.waitForFunction(() => (window as unknown as { __game: { summary: () => GameSummary } }).__game.summary().phase === 'countdown', null, { timeout: 10000 });
  const s2 = await S(page);
  expect(s2.score[0]).toBe(0);
  expect(s2.score[1]).toBe(0);
});

test('soak: 6000 headless ticks of live play — zero illegal transitions, stats accumulate', async ({ page }) => {
  await page.goto('/game.html?seed=424242');
  await page.waitForSelector('body[data-game="ok"]', { timeout: 20000 });
  await page.click('[data-diff="pro"]');
  await page.waitForFunction(() => (window as unknown as { __game: { summary: () => GameSummary } }).__game.summary().phase === 'play', null, { timeout: 20000 });
  await page.evaluate(() => (window as unknown as { __game: { setPaused: (b: boolean) => boolean } }).__game.setPaused(true));
  for (let i = 0; i < 24; i++) {
    await page.evaluate((idx) => {
      const g = (window as unknown as { __game: { queue: (e: Record<string, unknown>) => boolean; step: (n: number) => void } }).__game;
      // human wanders (alternating drift) so the soak exercises real pursuit geometry
      g.queue({ mx: (idx % 2 === 0 ? 0.8 : -0.8) as number, mz: 0, sprint: false });
      g.step(250);
    }, i);
  }
  const s = await S(page);
  expect(s.illegalTransitions).toBe(0);
  expect(s.tick).toBeGreaterThan(3000);
  // the loop cycles: the AI takes shots on its possessions and shot-clock turnovers occur
  expect(s.stats[1].fga).toBeGreaterThanOrEqual(2);
  expect(s.stats[0].violations + s.stats[1].violations).toBeGreaterThanOrEqual(1);
});
