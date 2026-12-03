/** RNG determinism + bounds. */
import { describe, it, expect } from 'vitest';
import { Rng, hashString } from '../../packages/engine/src/core/rng';

describe('rng (xoshiro128**)', () => {
  it('same seed → identical sequence', () => {
    const a = new Rng(12345), b = new Rng(12345);
    const sa = Array.from({ length: 100 }, () => a.next());
    const sb = Array.from({ length: 100 }, () => b.next());
    expect(sa).toEqual(sb);
  });

  it('different seeds → different sequences', () => {
    const a = new Rng(1), b = new Rng(2);
    expect(a.next()).not.toBe(b.next());
  });

  it('string seeds work and are stable', () => {
    expect(hashString('dunk-dynasty')).toBe(hashString('dunk-dynasty'));
    const a = new Rng('dunk-dynasty'), b = new Rng('dunk-dynasty');
    expect(a.next()).toBe(b.next());
  });

  it('range stays in bounds', () => {
    const r = new Rng(42);
    for (let i = 0; i < 10_000; i++) {
      const v = r.range(3.5, 9.5);
      expect(v).toBeGreaterThanOrEqual(3.5);
      expect(v).toBeLessThan(9.5);
    }
  });

  it('int inclusive bounds', () => {
    const r = new Rng(7);
    const seen = new Set<number>();
    for (let i = 0; i < 5000; i++) { const v = r.int(1, 6); expect(v).toBeGreaterThanOrEqual(1); expect(v).toBeLessThanOrEqual(6); seen.add(v); }
    expect(seen.size).toBe(6);
  });

  it('state save/restore resumes exact sequence', () => {
    const a = new Rng(999);
    a.next(); a.next(); a.next();
    const state = a.state();
    const expected = [a.next(), a.next(), a.next()];
    const b = new Rng(0);
    b.restore(state);
    expect([b.next(), b.next(), b.next()]).toEqual(expected);
  });

  it('distribution sanity (mean ~0.5, sd ~0.29)', () => {
    const r = new Rng(31337);
    let s = 0, s2 = 0;
    const n = 100_000;
    for (let i = 0; i < n; i++) { const v = r.next(); s += v; s2 += v * v; }
    const mean = s / n, sd = Math.sqrt(s2 / n - mean * mean);
    expect(Math.abs(mean - 0.5)).toBeLessThan(0.01);
    expect(Math.abs(sd - 0.2887)).toBeLessThan(0.01);
  });
});
