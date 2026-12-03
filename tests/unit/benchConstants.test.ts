/** Hoop/court assembly QC: bench constants are pinned to FIBA/NBA regulation geometry so any
 *  accidental edit of the hoop/court dimensions fails CI before it reaches the scene or the sim. */
import { describe, it, expect } from 'vitest';
import { BENCH_CONSTANTS } from '../../packages/client/src/benchConstants';

describe('hoop assembly QC vs FIBA/NBA regulation values (PHASE_PLAN P2)', () => {
  it('rim at 3.05 m; rim centerline radius = 45.7 cm diameter / 2', () => {
    expect(BENCH_CONSTANTS.rimHeight).toBe(3.05);
    expect(BENCH_CONSTANTS.rimRadius).toBeCloseTo(0.4572 / 2, 4); // 18 in = 45.72 cm
    expect(BENCH_CONSTANTS.rimTubeRadius).toBeGreaterThan(0);
    expect(BENCH_CONSTANTS.rimTubeRadius).toBeLessThan(BENCH_CONSTANTS.rimRadius / 4);
  });

  it('backboard 1.83 × 1.22 m, bottom edge 2.90 m (rim 15 cm above bottom edge)', () => {
    expect(BENCH_CONSTANTS.backboardW).toBe(1.83);
    expect(BENCH_CONSTANTS.backboardH).toBe(1.22);
    expect(BENCH_CONSTANTS.backboardBottomZ).toBeCloseTo(2.90, 2);
    expect(BENCH_CONSTANTS.rimHeight - BENCH_CONSTANTS.backboardBottomZ).toBeCloseTo(0.15, 2);
  });

  it('ball is a size-7 basketball (radius ≈ 121.3 mm)', () => {
    expect(BENCH_CONSTANTS.ballRadius).toBeCloseTo(0.1213, 4);
  });

  it('court slab fits the scene; pole clears the rim', () => {
    expect(BENCH_CONSTANTS.courtW).toBeGreaterThan(6.75 + 1.575); // half-court length fits arc distance + rim inset
    expect(BENCH_CONSTANTS.courtD).toBeGreaterThan(5.8);          // full key depth fits across the slab
    expect(BENCH_CONSTANTS.poleHeight).toBeGreaterThan(BENCH_CONSTANTS.rimHeight);
  });

  it('backboard geometry internally consistent (thickness < width/4, board covers rim ring)', () => {
    expect(BENCH_CONSTANTS.backboardThickness).toBeLessThan(BENCH_CONSTANTS.backboardW / 4);
    expect(BENCH_CONSTANTS.backboardW).toBeGreaterThan(2 * BENCH_CONSTANTS.rimRadius);
  });
});
