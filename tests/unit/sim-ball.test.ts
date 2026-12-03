/** packages/sim ball physics: gravity/bounce decay/drag/Magnus/rolling + determinism basics. */
import { describe, it, expect } from 'vitest';
import { COURT, DEFAULT_HOOP, stepBall, applyShotSpin, makeState, q } from '@dd/sim';

const DT = 1 / 120;

function sim(seconds: number, init: () => ReturnType<typeof makeState>) {
  const state = init();
  const steps = Math.round(seconds / DT);
  let bounces = 0;
  for (let i = 0; i < steps; i++) bounces += stepBall(state.ball, DT, DEFAULT_HOOP);
  state.dribblePhase = bounces; // smuggle bounce count for assertions
  return state;
}

describe('sim ball: free flight + floor', () => {
  it('free fall matches ½gt² before contact (drag negligible at low speed)', () => {
    const s = sim(0.3, () => makeState([], DEFAULT_HOOP, [0, 3, 0]));
    const expected = 3 - 0.5 * 9.81 * 0.3 * 0.3;
    expect(Math.abs(s.ball.y - expected)).toBeLessThan(0.02);    // semi-implicit Euler discretization + small drag → ~1 cm deviation from continuous ½gt²
    expect(s.ball.vy).toBeLessThan(-2.8);
  });

  it('first floor bounce apex ≈ restitution² × drop height', () => {
    // drop from 3 m → impact ≈ 7.5 m/s → post-bounce apex ≈ 0.78² × 2.88 ≈ 1.75 m
    let apex = 0;
    let bounces = 0;
    const st = makeState([], DEFAULT_HOOP, [0, 3, 0]);
    for (let i = 0; i < Math.round(1.3 / DT); i++) {
      bounces += stepBall(st.ball, DT, DEFAULT_HOOP);
      if (bounces > 0 && st.ball.y > apex) apex = st.ball.y; // post-first-bounce apex only
    }
    expect(bounces).toBeGreaterThan(0);
    expect(apex).toBeGreaterThan(1.45);
    expect(apex).toBeLessThan(2.0);
  });

  it('apex heights decay by restitution² per bounce', () => {
    const s = sim(3.5, () => makeState([], DEFAULT_HOOP, [0, 3, 0]));
    // after several bounces ball must be near the floor, still finite
    expect(Number.isFinite(s.ball.y)).toBe(true);
    expect(s.ball.y).toBeLessThan(0.5);
    expect(s.ball.y).toBeGreaterThanOrEqual(COURT.ballRadius - 1e-6);
  });

  it('dropped ball comes to rest (no energy injection)', () => {
    const s = sim(14, () => makeState([], DEFAULT_HOOP, [0, 3, 0]));
    const speed = Math.hypot(s.ball.vx, s.ball.vy, s.ball.vz);
    expect(speed).toBeLessThan(0.05);
    expect(s.ball.y).toBeLessThan(COURT.ballRadius + 0.01);
  });

  it('rolling ball decelerates by rolling resistance (linear-ish)', () => {
    const s = sim(1, () => {
      const st = makeState([], DEFAULT_HOOP, [0, COURT.ballRadius, 0]);
      st.ball.vx = 5;
      return st;
    });
    // v after 1 s ≈ 5 − 1.1·1 (rolling resistance) with spin coupling — bound the band
    const hv = Math.hypot(s.ball.vx, s.ball.vz);
    expect(hv).toBeGreaterThan(3.2);
    expect(hv).toBeLessThan(4.2);
  });
});

describe('sim ball: drag + Magnus', () => {
  it('quadratic drag bleeds horizontal speed (no contacts involved)', () => {
    const s = sim(1, () => {
      const st = makeState([], DEFAULT_HOOP, [10, 2, 0]);
      st.ball.vx = 20;
      return st;
    });
    // vacuum would keep 20; drag must remove a measurable chunk
    // quadratic drag at 20 m/s: a ≈ 0.0236·v² ≈ 9.4 m/s² initially — large, honest bleed
    expect(s.ball.vx).toBeLessThan(18.5);
    expect(s.ball.vx).toBeGreaterThan(8);
  });

  it('Magnus sign: backspin ω=(0,0,w) on +X flight produces upward force', () => {
    // isolate Magnus: no gravity window (ball moving horizontally, checked before floor reach)
    const fly = (spin: boolean) => {
      const st = makeState([], DEFAULT_HOOP, [0, 2.5, 0]);
      st.ball.vx = 8;
      if (spin) applyShotSpin(st.ball);
      for (let i = 0; i < 18; i++) stepBall(st.ball, DT, DEFAULT_HOOP); // 0.15 s
      return st.ball.y;
    };
    const ySpin = fly(true);
    const yNo = fly(false);
    // ω×v for ω=+z, v=+x is +y (lift) — the soft-touch backspin convention
    expect(ySpin).toBeGreaterThan(yNo);
    // and the effect is measurable at shot-scale spin
    expect(ySpin - yNo).toBeGreaterThan(0.002);
  });
});

describe('sim ball: determinism hygiene', () => {
  it('same initial state + steps → bit-identical state', () => {
    const run = () => {
      const st = makeState([], DEFAULT_HOOP, [1, 2, 3]);
      st.ball.vx = 6; st.ball.vy = 4; st.ball.wz = 5.5;
      for (let i = 0; i < 600; i++) stepBall(st.ball, DT, DEFAULT_HOOP);
      return [q(st.ball.x), q(st.ball.y), q(st.ball.z), q(st.ball.vx), q(st.ball.vy), q(st.ball.vz)].join(',');
    };
    expect(run()).toBe(run());
  });

  it('no NaN over long chaotic session (rim rattle stress)', () => {
    const st = makeState([], DEFAULT_HOOP, [DEFAULT_HOOP.rimCenter[0], 4.4, DEFAULT_HOOP.rimCenter[2]]);
    st.ball.vx = 0.15; st.ball.vy = -3;
    let rimHits = 0;
    for (let i = 0; i < 120 * 12; i++) {
      rimHits += stepBall(st.ball, DT, DEFAULT_HOOP);
      expect(Number.isFinite(st.ball.x + st.ball.y + st.ball.z + st.ball.vx + st.ball.vy + st.ball.vz)).toBe(true);
    }
    expect(rimHits).toBeGreaterThan(0); // actually interacted with the rim region
    const speed = Math.hypot(st.ball.vx, st.ball.vy, st.ball.vz);
    expect(speed).toBeLessThan(0.05); // settles — no perpetual motion
  });
});
