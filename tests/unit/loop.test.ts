/** Fixed-step loop: accumulator math, clamp, alpha interpolation value. */
import { describe, it, expect } from 'vitest';
import { EngineLoop } from '../../packages/engine/src/core/loop';

function makeLoop(fixedDt = 1 / 120) {
  let t = 0;
  const loop = new EngineLoop({
    fixedDt,
    maxStepsPerFrame: 5,
    now: () => t,
    raf: null as unknown as ((cb: (t: number) => void) => void),
  });
  loop.start();
  return { loop, setT: (ms: number) => { t = ms; } };
}

describe('engine loop', () => {
  it('60 fps frame (16.67 ms) → 2 steps at 120 Hz + alpha', () => {
    const { loop, setT } = makeLoop();
    setT(0);
    loop.advance(0);
    setT(16.667);
    loop.advance();
    expect(loop.stepsLastFrame).toBe(2);
    expect(loop.alpha).toBeGreaterThan(0);
    expect(loop.currentTick).toBe(2);
  });

  it('tiny frame (4 ms) → 0 steps, alpha accumulates', () => {
    const { loop, setT } = makeLoop();
    setT(0); loop.advance(0);
    setT(4); loop.advance();
    expect(loop.stepsLastFrame).toBe(0);
    expect(loop.alpha).toBeCloseTo(4 / 8.333, 2);
  });

  it('spike frame (250 ms) clamps to maxSteps (spiral-of-death guard)', () => {
    const { loop, setT } = makeLoop();
    setT(0); loop.advance(0);
    setT(250); loop.advance();
    expect(loop.stepsLastFrame).toBe(5);
  });

  it('fixed-step determinism: same total time → same tick count (±1)', () => {
    // run A: six ~8.33 ms frames (49.8 ms total)
    const a = makeLoop(); a.setT(0); a.loop.advance(0);
    let ta = 0;
    for (const dt of [8.3, 8.3, 8.4, 8.3, 8.3, 8.4]) { ta += dt; a.setT(ta); a.loop.advance(); }
    // run B: three ~16.6 ms frames (49.9 ms total)
    const b = makeLoop(); b.setT(0); b.loop.advance(0);
    let tb = 0;
    for (const dt of [16.6, 16.7, 16.6]) { tb += dt; b.setT(tb); b.loop.advance(); }
    // both consumed ~50 ms → within a step of each other
    expect(Math.abs(a.loop.currentTick - b.loop.currentTick)).toBeLessThanOrEqual(1);
  });

  it('pumpSteps runs exact sim steps (test helper)', () => {
    const { loop } = makeLoop();
    let count = 0;
    loop.addSim(() => count++);
    loop.pumpSteps(120);
    expect(count).toBe(120);
    expect(loop.currentTick).toBe(120);
  });

  it('frame dt spike guard clamps huge gaps', () => {
    const { loop, setT } = makeLoop();
    setT(0); loop.advance(0);
    setT(10_000); loop.advance(); // 10 s gap
    expect(loop.stepsLastFrame).toBe(5); // clamped
    // accumulator did not retain the whole 10 s
    expect(loop.lastFrameDt).toBeCloseTo(0.25, 2);
  });
});
