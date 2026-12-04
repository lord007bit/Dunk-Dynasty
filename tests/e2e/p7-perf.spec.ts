/**
 * Phase 7 perf harness (PHASE_PLAN §7: "perf harness vs measured baselines — budgets now REAL").
 * Runs only with P7_PERF=1 (kept out of the standard CI gate; explicit evidence runs):
 *   P7_PERF=1 npx playwright test tests/e2e/p7-perf.spec.ts
 *
 * Configurations (each: live pro match, hooks-driven play):
 *   before  — ?p7off=1: static-layer cache BYPASSED → full court op set per frame
 *             (identical op count to the P6 direct rendering — honest baseline)
 *   after   — shipping path: cached court layer + VFX (high preset)
 *   low     — shipping path at the low quality preset
 *
 * Measures: RAF frame deltas (avg/p95 → fps), instrumented draw ops/frame,
 * heap growth over 4000 headless sim steps (GC-free hot loop, budget ≤ 2 MB),
 * per-tick sim wall time (budget ≤ 8.33 ms @ 120 Hz). Writes p7-perf.json to isolated Playwright output.
 */
import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';

const FRAMES = Number(process.env.P7_FRAMES ?? 360);
const STEPS = Number(process.env.P7_STEPS ?? 4000);

type Result = {
  label: string; url: string; frames: number;
  frameMsAvg: number; frameMsP95: number; fpsAvg: number;
  drawOpsPerFrame: number | null;
  heapGrowthMb: number | null; simTickMs: number;
};

async function measure(page: Page, label: string, url: string, quality?: string): Promise<Result> {
  await page.goto(url);
  await page.evaluate(() => {
    localStorage.removeItem('dd-profile-v1');
    localStorage.removeItem('dd-settings-v1');
  });
  await page.reload();
  await page.waitForSelector('body[data-game="ok"]', { timeout: 30000 });
  // seeded URLs skip the splash (boot contract) — no click here
  if (quality) {
    await page.evaluate((q) => {
      const s = JSON.parse(localStorage.getItem('dd-settings-v1') ?? 'null') ?? {
        audio: { master: 0.8, music: 0.7, sfx: 0.9, amb: 0.55, ui: 0.8 },
        keybinds: {}, video: { quality: 'high', cameraShake: true, reduceMotion: false },
        hud: { palette: 'default', showCoach: true },
      };
      s.video.quality = q;
      localStorage.setItem('dd-settings-v1', JSON.stringify(s));
    }, quality);
    await page.reload();
    await page.waitForSelector('body[data-game="ok"]');
  }
  await page.click('[data-diff="pro"]');
  await page.waitForFunction(() => (window as unknown as { __game: { summary: () => { phase: string } } }).__game.summary().phase === 'play', null, { timeout: 30000 });
  await page.waitForTimeout(600); // warm-up

  // RAF deltas over FRAMES of live play
  const deltas: number[] = await page.evaluate((frames) => new Promise((resolve) => {
    const d: number[] = [];
    let last = performance.now();
    let n = 0;
    const probe = () => {
      const now = performance.now();
      d.push(now - last);
      last = now;
      if (++n >= frames) resolve(d);
      else requestAnimationFrame(probe);
    };
    requestAnimationFrame(probe);
  }), FRAMES);

  const ops = await page.evaluate(() => (window as unknown as { __drawOps?: () => number }).__drawOps?.() ?? null);

  // GC pressure + sim tick cost over headless steps
  const gc = await page.evaluate((steps) => {
    const g = (window as unknown as {
      __game: { queue: (e: Record<string, unknown>) => boolean; step: (n: number) => void };
    }).__game;
    const mem = () => (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? null;
    const m0 = mem();
    const t0 = performance.now();
    g.queue({ shootHeld: true }); g.step(60);
    g.queue({ shootRelease: true, shootHeld: false }); g.step(1);
    g.queue({ shootRelease: false });
    const t1 = performance.now();
    const tickMs = (t1 - t0) / 61;
    for (let i = 0; i < steps; i++) g.step(1);
    const m1 = mem();
    return { heapGrowthMb: m0 !== null && m1 !== null ? (m1 - m0) / 1048576 : null, tickMs };
  }, STEPS);

  const d = deltas.slice(2).sort((a, b) => a - b);
  const avg = d.reduce((s, x) => s + x, 0) / d.length;
  const p95 = d[Math.floor(d.length * 0.95)];
  const result: Result = {
    label,
    url: url.replace('http://127.0.0.1:4173', ''),
    frames: d.length,
    frameMsAvg: +avg.toFixed(2),
    frameMsP95: +p95.toFixed(2),
    fpsAvg: +(1000 / avg).toFixed(1),
    drawOpsPerFrame: ops,
    heapGrowthMb: gc.heapGrowthMb === null ? null : +gc.heapGrowthMb.toFixed(2),
    simTickMs: +gc.tickMs.toFixed(3),
  };
  console.log('[p7-perf]', JSON.stringify(result));
  return result;
}

test('P7 perf harness: before/after/low → isolated p7-perf.json', async ({ page }) => {
  test.setTimeout(900000); // 4 configs × measure cycles on the slow SwiftShader baseline
  test.skip(!process.env.P7_PERF, 'evidence run only: P7_PERF=1');
  const results: Result[] = [];
  results.push(await measure(page, 'before (P6-style: static layer cache bypassed, instrumented)', 'http://127.0.0.1:4173/game.html?perfOps=1&p7off=1&seed=424242'));
  results.push(await measure(page, 'after (P7: cached layer + VFX, high, instrumented)', 'http://127.0.0.1:4173/game.html?perfOps=1&seed=424242'));
  results.push(await measure(page, 'after plain fps (high, no instrumentation)', 'http://127.0.0.1:4173/game.html?seed=424242'));
  results.push(await measure(page, 'after plain fps (low preset, no instrumentation)', 'http://127.0.0.1:4173/game.html?seed=424242', 'low'));
  const device = await page.evaluate(() => ({
    ua: navigator.userAgent,
    cores: navigator.hardwareConcurrency,
    dpr: window.devicePixelRatio,
    memory: (performance as unknown as { deviceMemory?: number }).deviceMemory ?? null,
    screen: `${screen.width}x${screen.height}`,
  }));
  const out = { device, results, frames: FRAMES, gcSteps: STEPS, at: Date.now() };
  fs.writeFileSync(test.info().outputPath('p7-perf.json'), JSON.stringify(out, null, 1));

  // gate: the shipping path must beat the bypassed path on DRAW OPS (main ctx + layer ctx)
  const before = results[0].drawOpsPerFrame ?? 0;
  const after = results[1].drawOpsPerFrame ?? 0;
  expect(after).toBeGreaterThan(0);
  expect(after).toBeLessThan(before * 0.6); // cached layer removes the per-frame court op set
  // gate: shipping path must beat the bypassed path on FRAME TIME on the recorded device
  expect(results[1].frameMsAvg).toBeLessThan(results[0].frameMsAvg * 0.75);
  // GC-free hot loop: heap growth over 4000 ticks bounded
  const growth = results[1].heapGrowthMb;
  if (growth !== null) expect(growth).toBeLessThan(2);
});
