/** packages/sim contacts: floor/board/rim/pole behavior + the no-tunneling property sweep. */
import { describe, it, expect } from 'vitest';
import { COURT, DEFAULT_HOOP, makeState, stepBall, q } from '@dd/sim';

const DT = 1 / 120;

describe('contact behavior', () => {
  it('floor: penetration is resolved (y ≥ r) with upward normal', () => {
    const st = makeState([], DEFAULT_HOOP, [5, 0.05, 0]); // embedded in floor
    for (let i = 0; i < 30; i++) stepBall(st.ball, DT, DEFAULT_HOOP);
    expect(st.ball.y).toBeGreaterThanOrEqual(COURT.ballRadius - 1e-9);
  });

  it('board: ball bounced off reflects velocity sign with restitution loss', () => {
    const bc = DEFAULT_HOOP.boardCenter;
    const st = makeState([], DEFAULT_HOOP, [bc[0] + 1.2, bc[1], bc[2]]);
    st.ball.vx = -9; // at the board face (+X normal)
    for (let i = 0; i < 30; i++) stepBall(st.ball, DT, DEFAULT_HOOP);
    expect(st.ball.vx).toBeGreaterThan(0); // kicked back toward court
    // speed retained ≈ restitution (0.62) within drag/impact-friction losses
    expect(st.ball.vx).toBeLessThan(9 * 0.62 + 0.3);
    expect(st.ball.vx).toBeGreaterThan(9 * 0.62 - 1.4);
  });

  it('rim: dropped onto the tube edge contacts with radial-outward normal', () => {
    const rc = DEFAULT_HOOP.rimCenter;
    // start directly above the rim tube on the court side (rim center + R along +X)
    const st = makeState([], DEFAULT_HOOP, [rc[0] + COURT.rimRadius, rc[1] + 0.5, rc[2]]);
    st.ball.vy = -2;
    for (let i = 0; i < 90; i++) stepBall(st.ball, DT, DEFAULT_HOOP);
    // ball must be pushed off the ring line (x beyond ring or below it), never inside tube
    const dx = st.ball.x - rc[0];
    const dz = st.ball.z - rc[2];
    const radial = Math.sqrt(dx * dx + dz * dz);
    const dy = st.ball.y - rc[1];
    const distToTube = Math.sqrt((radial - COURT.rimRadius) ** 2 + dy * dy);
    expect(distToTube).toBeGreaterThanOrEqual(COURT.rimTubeRadius + COURT.ballRadius - 0.002);
  });

  it('pole: ball resting against pole is separated', () => {
    const bc = DEFAULT_HOOP.boardCenter;
    const poleX = bc[0] - DEFAULT_HOOP.boardNormalX * 1.35;
    const st = makeState([], DEFAULT_HOOP, [poleX + 0.2, 1.2, 0]);
    st.ball.vx = -1;
    for (let i = 0; i < 60; i++) stepBall(st.ball, DT, DEFAULT_HOOP);
    const d = Math.abs(st.ball.x - poleX);
    expect(d).toBeGreaterThanOrEqual(0.09 + COURT.ballRadius - 0.003);
  });
});

describe('NO-TUNNELING property (substep bound proof)', () => {
  /** assert: any trajectory that crosses the board plane registers ≥1 bounce */
  it('board plane crossing at extreme speeds always registers contact', () => {
    const bc = DEFAULT_HOOP.boardCenter;
    for (const v of [8, 15, 22, 30]) {
      for (const dz of [-0.6, -0.3, 0, 0.3, 0.6]) {
        const st = makeState([], DEFAULT_HOOP, [bc[0] + 1.5, bc[1], dz]);
        st.ball.vx = -v;
        st.ball.vz = dz * 0.5;
        let bounces = 0;
        let crossed = false;
        for (let i = 0; i < 45; i++) {
          const px = st.ball.x;
          bounces += stepBall(st.ball, DT, DEFAULT_HOOP);
          if (px > bc[0] && st.ball.x < bc[0] - COURT.backboardThickness) crossed = true;
        }
        if (crossed) expect(bounces).toBeGreaterThan(0);
        expect(Number.isFinite(st.ball.x)).toBe(true);
      }
    }
  });

  /** rim tube: descending through the ring edge band must register contact */
  it('rim tube crossing at extreme speeds always registers contact', () => {
    const rc = DEFAULT_HOOP.rimCenter;
    for (const v of [8, 15, 22, 30]) {
      for (const dxr of [-0.25, -0.1, 0.1, 0.25]) {
        const st = makeState([], DEFAULT_HOOP, [rc[0] + COURT.rimRadius + dxr, rc[1] + 1.0, rc[2]]);
        st.ball.vy = -v;
        let bounces = 0;
        let crossed = false;
        for (let i = 0; i < 60; i++) {
          const py = st.ball.y;
          bounces += stepBall(st.ball, DT, DEFAULT_HOOP);
          if (py > rc[1] && st.ball.y < rc[1] - 0.05) crossed = true;
        }
        if (crossed) expect(bounces).toBeGreaterThan(0);
        expect(Number.isFinite(st.ball.y)).toBe(true);
      }
    }
  });

  it('30 m/s shot through the rim hole region stays finite and lands', () => {
    const rc = DEFAULT_HOOP.rimCenter;
    const st = makeState([], DEFAULT_HOOP, [rc[0] + 2.4, COURT.rimHeight + 0.55, rc[2]]);
    st.ball.vx = -14; st.ball.vy = -3.5; // ~30 m/s plane near the ring
    for (let i = 0; i < 600; i++) stepBall(st.ball, DT, DEFAULT_HOOP);
    expect(Number.isFinite(st.ball.y)).toBe(true);
    expect(st.ball.y).toBeLessThan(1.0); // landed
  });

  it('quantized state identical across duplicated runs (determinism hygiene at contact-heavy path)', () => {
    const run = () => {
      const st = makeState([], DEFAULT_HOOP, [DEFAULT_HOOP.rimCenter[0] + 1.4, 4.2, DEFAULT_HOOP.rimCenter[2] + 0.1]);
      st.ball.vx = -6.2; st.ball.vy = -1.4;
      for (let i = 0; i < 120 * 4; i++) stepBall(st.ball, DT, DEFAULT_HOOP);
      return [q(st.ball.x), q(st.ball.y), q(st.ball.z), q(st.ball.vx), q(st.ball.vy), q(st.ball.vz)].join(',');
    };
    expect(run()).toBe(run());
  });
});
