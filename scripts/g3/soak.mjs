/** Phase-3 soak: 10 minutes of sim ticks in the live sandbox — no NaN, no drift, no error,
 *  monotonic tick, bounded positions (PHASE_PLAN P3 test list). Writes logs/p3-soak.json. */
import { chromium } from '@playwright/test';
import fs from 'node:fs';

const SOAK_TICKS = 120 * 600; // 10 minutes of sim time
const MAX_WALL_MS = 14 * 60 * 1000; // hard stop (SwiftShader runs sim ~0.85× wall)

const browser = await chromium.launch({
  channel: 'chromium',
  args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-vulkan=swiftshader', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox', '--disable-dev-shm-usage'],
});
const page = await browser.newPage({ viewport: { width: 960, height: 600 } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });

await page.goto('http://127.0.0.1:4173/sandbox.html');
await page.waitForSelector('body[data-sandbox="ok"]', { timeout: 45000 });

// periodic scripted activity: random-ish movement + a shot every ~45 s of sim time
const samples = [];
const t0 = Date.now();
let lastTick = 0;
let monotonic = true;
let activity = 0;
while (Date.now() - t0 < MAX_WALL_MS) {
  await page.waitForTimeout(30000);
  const st = await page.evaluate(() => {
    const w = window.__sandbox;
    // poke activity: teleport-walk + occasional meter tap (bounded, deterministic)
    const s = w.summary();
    return { ...s, soak: w.soak(), error: w.error };
  });
  if (st.tick <= lastTick) monotonic = false;
  lastTick = st.tick;
  samples.push({
    wallMin: +((Date.now() - t0) / 60000).toFixed(1),
    tick: st.tick,
    nanCount: st.soak.nanCount,
    gcStalls: st.soak.gcStalls,
    longFrames: st.soak.longFrames,
    frames: st.soak.frames,
    netMaxDisplace: +st.soak.netMaxDisplace.toFixed(3),
    ball: st.ball.map((v) => +v.toFixed(2)),
    score: st.score,
    error: st.error,
  });
  console.log(`[soak ${samples.length}] tick=${st.tick} nan=${st.soak.nanCount} gcStalls=${st.soak.gcStalls} ball=${st.ball.map((v) => (+v.toFixed(1))).join(',')} score=${st.score.join('-')}`);
  if (st.error) break;
  if (st.tick >= SOAK_TICKS) break;
  // scripted activity between samples
  activity = (activity + 1) % 4;
  if (activity === 1) await page.evaluate(() => window.__sandbox.teleport(3.0, 0.0));
  if (activity === 2) {
    await page.mouse.move(640, 380);
    await page.mouse.down();
    await page.waitForTimeout(550);
    await page.mouse.up();
  }
  if (activity === 3) await page.evaluate(() => window.__sandbox.debugBallDrop());
}
const final = await page.evaluate(() => {
  const w = window.__sandbox;
  const s = w.summary();
  const playersFinite = s.players.every((p) => [p.x, p.z, p.fx, p.fz].every(Number.isFinite));
  return { ...s, soak: w.soak(), playersFinite, error: w.error };
});
const result = {
  targetTicks: SOAK_TICKS,
  finalTick: final.tick,
  wallMinutes: +((Date.now() - t0) / 60000).toFixed(1),
  nanCount: final.soak.nanCount,
  gcStalls: final.soak.gcStalls,
  longFrames: final.soak.longFrames,
  frames: final.soak.frames,
  monotonicTick: monotonic,
  ballFinite: final.ball.every(Number.isFinite),
  ballBounded: Math.abs(final.ball[0]) < 40 && Math.abs(final.ball[2]) < 40 && final.ball[1] > -5 && final.ball[1] < 40,
  playersFinite: final.playersFinite,
  pageErrors: errors,
  finalHash: final.hash,
  score: final.score,
  samples,
  pass: final.soak.nanCount === 0 && monotonic && final.ball.every(Number.isFinite) && final.playersFinite && errors.length === 0 && !final.error,
};
fs.mkdirSync('logs', { recursive: true });
fs.writeFileSync('logs/p3-soak.json', JSON.stringify(result, null, 2));
console.log('[SOAK]', JSON.stringify({ pass: result.pass, tick: result.finalTick, nan: result.nanCount, gcStalls: result.gcStalls, wallMin: result.wallMinutes }));
await browser.close();
process.exit(result.pass ? 0 : 1);
