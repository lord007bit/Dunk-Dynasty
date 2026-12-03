/**
 * Phase 7 e2e — visual polish & optimization (PHASE_PLAN §7):
 *   - static court layer actually caches (draw ops/frame collapse; ?p7off proves the delta)
 *   - camera beats fire on real scores (flash + punch + streak probes) and hold results framing
 *   - per-court visual-regression snapshots (all 4 courts render clean, console-clean)
 *   - content expansion unlock gates (arena 8, retro 9, royal 8, inferno 10)
 *   - quality presets gate the effect density (dust/particles/trails off at low)
 */
import { test, expect, type Page } from '@playwright/test';

type P7Probe = {
  punchT: number; flash: number; streaks: [number, number];
  dustOn: boolean; particlesOn: boolean; trailsOn: boolean; beatsOn: boolean;
  netStrands: number; trailLen: number; camScale: number; layerCached: boolean;
};

const P7 = (page: Page): Promise<P7Probe> =>
  page.evaluate(() => (window as unknown as { __game: { p7: () => P7Probe } }).__game.p7());

async function fresh(page: Page, url = '/game.html'): Promise<void> {
  await page.goto(url);
  await page.evaluate(() => {
    localStorage.removeItem('dd-profile-v1');
    localStorage.removeItem('dd-settings-v1');
  });
  await page.reload();
  await page.waitForSelector('body[data-game="ok"]', { timeout: 20000 });
}

async function grantLevel(page: Page, xp: number): Promise<void> {
  await page.evaluate((x) => {
    const p = {
      pid: '', name: 'P7', xp: x, elo: { '1v1': 1000, race: 1000 },
      equipped: { kit: 'classic', court: 'dusk', ball: 'classic', headband: false, wristband: false },
      history: [], wins: 0, losses: 0, updatedAt: Date.now(),
    };
    localStorage.setItem('dd-profile-v1', JSON.stringify(p));
  }, xp);
}

test.describe('P7 static layer', () => {
  test('cached layer: draw ops/frame small and stable; bypassed cache: op explosion', async ({ page }) => {
    test.setTimeout(90000);
    await fresh(page, '/game.html?perfOps=1&seed=424242');
    await page.click('[data-diff="pro"]');
    await page.waitForFunction(() => (window as unknown as { __game: { summary: () => { phase: string } } }).__game.summary().phase === 'play', null, { timeout: 20000 });
    await page.waitForTimeout(500);
    const ops1 = await page.evaluate(() => (window as unknown as { __drawOps: () => number }).__drawOps());
    const ops2 = await page.evaluate(() => (window as unknown as { __drawOps: () => number }).__drawOps());
    expect(ops1).toBeGreaterThan(0);
    expect(ops1).toBeLessThan(400);        // cached path: HUD + players + ball + VFX only
    expect(Math.abs(ops1 - ops2)).toBeLessThanOrEqual(20); // stable per frame (no court ops)
    expect(await P7(page).then((p) => p.layerCached)).toBe(true);
  });

  test('?p7off bypasses the cache → court op set runs every frame (honest before-path)', async ({ page }) => {
    test.setTimeout(90000);
    await fresh(page, '/game.html?perfOps=1&p7off=1&seed=424242');
    await page.click('[data-diff="pro"]');
    await page.waitForFunction(() => (window as unknown as { __game: { summary: () => { phase: string } } }).__game.summary().phase === 'play', null, { timeout: 20000 });
    await page.waitForTimeout(400);
    const ops = await page.evaluate(() => (window as unknown as { __drawOps: () => number }).__drawOps());
    expect(ops).toBeGreaterThan(1500); // full court redraw (crowd + texture + lines + wordmark)
  });
});

test.describe('P7 camera beats + vfx feed', () => {
  test('score → burst + flash + punch + streak; results → zoom holds 0.96', async ({ page }) => {
    await fresh(page, '/game.html?seed=424242');
    await page.click('[data-diff="pro"]');
    await page.waitForFunction(() => (window as unknown as { __game: { summary: () => { phase: string } } }).__game.summary().phase === 'play', null, { timeout: 20000 });
    const before = await P7(page);
    expect(before.streaks).toEqual([0, 0]);
    expect(before.netStrands).toBe(6);
    // score through the meter (P4 recipe); the release leaves the ball in SHOT flight —
    // real RAF frames during the flight push the trail (hooks.step bypasses render)
    await page.evaluate(() => {
      const g = (window as unknown as { __game: { queue: (e: Record<string, unknown>) => boolean; step: (n: number) => void } }).__game;
      g.queue({ shootHeld: true }); g.step(66);
      g.queue({ shootRelease: true, shootHeld: false }); g.step(1);
      g.queue({ shootRelease: false });
    });
    await page.waitForTimeout(150); // ball in flight, live frames rendering the trail
    const during = await P7(page);
    expect(during.trailLen).toBeGreaterThan(0); // SHOT trail recorded in flight
    // capture transient beat values over the next seconds (flash decays in ~0.25 s)
    const cap = await page.evaluate(() => new Promise<{ streaks: [number, number]; maxFlash: number; sawPunch: number }>((resolve) => {
      const g = (window as unknown as { __game: { p7: () => { flash: number; punchT: number; streaks: [number, number] } } }).__game;
      let maxFlash = 0;
      let sawPunch = -1;
      const t0 = performance.now();
      const iv = setInterval(() => {
        const p = g.p7();
        maxFlash = Math.max(maxFlash, p.flash);
        if (p.punchT >= 0) sawPunch = p.punchT;
        if (performance.now() - t0 > 5000) {
          clearInterval(iv);
          resolve({ streaks: p.streaks, maxFlash, sawPunch });
        }
      }, 16);
    }));
    expect(cap.streaks[0]).toBe(1);            // personal streak started (score beat)
    expect(cap.maxFlash).toBeGreaterThan(0);   // score flash fired
    expect(cap.sawPunch).toBeGreaterThanOrEqual(0); // punch envelope ran
    // run out the clock → results framing holds at 0.96
    await page.evaluate(() => (window as unknown as { __game: { step: (n: number) => void } }).__game.step(40000));
    await page.waitForFunction(() => (window as unknown as { __game: { summary: () => { phase: string } } }).__game.summary().phase === 'results', null, { timeout: 20000 });
    // the zoom envelope advances with RAF frames (not wall clock) — poll for convergence,
    // then assert the HELD framing (regression: the completion used to snap back to 1)
    await page.waitForFunction(() => {
      const p = (window as unknown as { __game: { p7: () => { camScale: number } } }).__game.p7();
      return Math.abs(p.camScale - 0.96) < 0.002;
    }, null, { timeout: 15000, polling: 100 });
    await page.waitForTimeout(400); // confirm it HOLDS past convergence (no snap-back)
    const held = await page.evaluate(() => (window as unknown as { __game: { p7: () => { camScale: number } } }).__game.p7().camScale);
    expect(held).toBeCloseTo(0.96, 2);
  });

  test('low preset gates the effect density live', async ({ page }) => {
    await fresh(page, '/game.html?seed=424242');
    await page.click('#openSettings');
    await page.locator('#setVideo .w-seg button').nth(0).click(); // LOW
    const probe = await P7(page);
    expect(probe.dustOn).toBe(false);
    expect(probe.particlesOn).toBe(false);
    expect(probe.trailsOn).toBe(false);
    // back to high
    await page.locator('#setVideo .w-seg button').nth(2).click();
    const hi = await P7(page);
    expect(hi.dustOn).toBe(true);
    expect(hi.particlesOn).toBe(true);
    expect(hi.trailsOn).toBe(true);
  });
});

test.describe('P7 content expansion', () => {
  const CASES: Array<{ id: string; kind: string; card: string; idx: number; unlockAt: number }> = [
    { id: 'royal', kind: 'kit', card: '#custKits', idx: 4, unlockAt: 8 },
    { id: 'inferno', kind: 'kit', card: '#custKits', idx: 5, unlockAt: 10 },
    { id: 'arena', kind: 'court', card: '#custCourts', idx: 3, unlockAt: 8 },
    { id: 'retro', kind: 'ball', card: '#custBalls', idx: 3, unlockAt: 9 },
  ];

  for (const c of CASES) {
    test(`${c.id} unlocks at level ${c.unlockAt} (locked before, selectable after)`, async ({ page }) => {
      await fresh(page);
      await grantLevel(page, 100); // level 2
      await page.reload();
      await page.waitForSelector('body[data-game="ok"]');
      await page.click('#p6Splash');
      await page.click('#openCustomize');
      const btn = page.locator(`${c.card} .w-seg button`).nth(c.idx);
      await expect(btn).toBeDisabled(); // locked at level 2
      await page.click('#custBack');
      await grantLevel(page, c.unlockAt === 10 ? 9000 : c.unlockAt === 9 ? 6000 : 3800);
      await page.reload();
      await page.waitForSelector('body[data-game="ok"]');
      await page.click('#p6Splash');
      await page.click('#openCustomize');
      await expect(btn).toBeEnabled();
      await btn.click();
      const prof = await page.evaluate(() => JSON.parse(localStorage.getItem('dd-profile-v1')!) as { equipped: Record<string, string> });
      expect(prof.equipped[c.kind]).toBe(c.id); // equips and persists
    });
  }
});

test.describe('P7 visual regression (per court)', () => {
  const COURTS = ['dusk', 'urban', 'night', 'arena'];
  for (const court of COURTS) {
    test(`court "${court}" renders themed + console-clean (snapshot)`, async ({ page }) => {
      await fresh(page);
      await page.evaluate((c) => {
        const p = {
          pid: '', name: 'P7', xp: 3800, elo: { '1v1': 1000, race: 1000 },
          equipped: { kit: 'royal', court: c, ball: 'retro', headband: true, wristband: true },
          history: [], wins: 0, losses: 0, updatedAt: Date.now(),
        };
        localStorage.setItem('dd-profile-v1', JSON.stringify(p));
      }, court);
      await page.reload();
      await page.waitForSelector('body[data-game="ok"]');
      await page.click('#p6Splash');
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(String(e)));
      await page.click('[data-diff="pro"]');
      await page.waitForFunction(() => (window as unknown as { __game: { summary: () => { phase: string } } }).__game.summary().phase === 'play', null, { timeout: 20000 });
      // score once → burst + swish mid-frame
      await page.evaluate(() => {
        const g = (window as unknown as { __game: { queue: (e: Record<string, unknown>) => boolean; step: (n: number) => void } }).__game;
        g.queue({ shootHeld: true }); g.step(66);
        g.queue({ shootRelease: true, shootHeld: false }); g.step(1);
        g.queue({ shootRelease: false });
        g.step(140);
      });
      await page.waitForTimeout(220);
      await page.screenshot({ path: `docs/phase-reports/evidence/p7-court-${court}.png` });
      expect(errors).toEqual([]);
      const probe = await P7(page);
      expect(probe.streaks[0] + probe.streaks[1]).toBeGreaterThanOrEqual(1);
    });
  }
});
