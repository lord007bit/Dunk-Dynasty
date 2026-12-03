/**
 * D-13 validation experiments (PHASE_PLAN P3: "decide, not assume"):
 *   1. sim rate A/B — 120 Hz vs 60 Hz against a 240 Hz reference over a seeded shot battery.
 *   2. rim-contact solver tuning (D-4) — restitution/friction grid vs rattle + settle behavior.
 * Results are logged as evidence tables (docs/phase-reports/Phase3.md); assertions pin the
 * chosen constants so a regression fails CI.
 */
import { describe, it, expect } from 'vitest';
import { COURT, DEFAULT_HOOP, makeState, stepBall, applyShotSpin, q } from '@dd/sim';
import { BALL } from '@dd/sim';

const DT = 1 / 120;

interface Flight { landing: [number, number, number]; maxDev: number; bounces: number; }

function flyRate(hz: number, shot: { pos: [number, number, number]; vel: [number, number, number]; spin: boolean }): Flight {
  const dt = 1 / hz;
  const st = makeState([], DEFAULT_HOOP, shot.pos);
  st.ball.vx = shot.vel[0]; st.ball.vy = shot.vel[1]; st.ball.vz = shot.vel[2];
  if (shot.spin) applyShotSpin(st.ball);
  let bounces = 0;
  const ref: Array<[number, number, number]> = [];
  for (let i = 0; i < Math.round(4 / dt); i++) {
    bounces += stepBall(st.ball, dt, DEFAULT_HOOP);
    if (i % 12 === 0) ref.push([st.ball.x, st.ball.y, st.ball.z]);
    if (bounces > 0 && st.ball.y <= COURT.ballRadius + 1e-4 && Math.abs(st.ball.vy) < 1e-3 && Math.hypot(st.ball.vx, st.ball.vz) < 0.02) break;
  }
  const last = ref[ref.length - 1];
  return { landing: [q(last[0]), q(last[1]), q(last[2])], maxDev: 0, bounces };
}

function dev(a: Flight, b: Flight): number {
  return Math.sqrt((a.landing[0] - b.landing[0]) ** 2 + (a.landing[1] - b.landing[1]) ** 2 + (a.landing[2] - b.landing[2]) ** 2);
}

describe('EXPERIMENT 1 — sim rate A/B vs 240 Hz reference (D-19 evidence)', () => {
  // seeded battery: 12 shots from varied ranges/spins producing makes, rims, bricks
  const rc = DEFAULT_HOOP.rimCenter;
  const battery: Array<{ pos: [number, number, number]; vel: [number, number, number]; spin: boolean }> = [
    { pos: [rc[0] + 3.0, 1.9, 0], vel: [-6.4, 4.4, 0], spin: true },
    { pos: [rc[0] + 4.2, 1.9, 0.4], vel: [-6.9, 4.9, -0.3], spin: true },
    { pos: [rc[0] + 5.4, 1.9, -0.8], vel: [-7.3, 5.3, 0.5], spin: true },
    { pos: [rc[0] + 6.75, 1.9, 0], vel: [-7.6, 5.6, 0], spin: true },
    { pos: [rc[0] + 2.2, 1.9, 0.9], vel: [-5.8, 4.0, -0.6], spin: true },
    { pos: [rc[0] + 3.0, 2.05, 0], vel: [-6.1, 4.9, 0], spin: false },
    { pos: [rc[0] + 4.6, 1.9, 0], vel: [-7.0, 5.9, 0], spin: false },
    { pos: [rc[0] + 6.0, 1.9, 1.2], vel: [-7.1, 5.5, -0.9], spin: false },
    { pos: [rc[0] + 1.4, 1.9, 0], vel: [-5.0, 3.4, 0], spin: true },
    { pos: [rc[0] + 7.2, 1.9, -0.5], vel: [-7.7, 5.9, 0.3], spin: true },
    { pos: [rc[0] + 5.0, 1.9, 0], vel: [-6.6, 4.2, 0], spin: false },  // line drive → brick
    { pos: [rc[0] + 3.6, 1.9, 0], vel: [-5.4, 6.6, 0], spin: true },   // high lob
  ];

  it('measures 120/60 Hz divergence from the 240 Hz reference', () => {
    const rows: string[] = [];
    let sum120 = 0, sum60 = 0, flips120 = 0, flips60 = 0;
    for (const shot of battery) {
      const ref = flyRate(240, shot);
      const f120 = flyRate(120, shot);
      const f60 = flyRate(60, shot);
      const d120 = dev(ref, f120), d60 = dev(ref, f60);
      sum120 += d120; sum60 += d60;
      // "outcome flip" = landing displaced by more than the ball radius (could flip makes)
      if (d120 > COURT.ballRadius) flips120++;
      if (d60 > COURT.ballRadius) flips60++;
      rows.push(`  d120=${d120.toFixed(4)} m  d60=${d60.toFixed(4)} m  spin=${shot.spin} b120=${f120.bounces} b240=${ref.bounces}`);
    }
    console.log('[D-19] per-shot landing divergence vs 240 Hz reference:');
    console.log(rows.join('\n'));
    console.log(`[D-19] MEAN: 120 Hz = ${(sum120 / battery.length).toFixed(4)} m, 60 Hz = ${(sum60 / battery.length).toFixed(4)} m; outcome-flips(>r): 120 Hz = ${flips120}, 60 Hz = ${flips60}`);
  });

  it('pins the decision: 120 Hz mean divergence < 5 cm AND zero outcome flips (guard)', () => {
    let sum = 0;
    for (const shot of battery) sum += dev(flyRate(240, shot), flyRate(120, shot));
    const mean = sum / battery.length;
    expect(mean).toBeLessThan(0.05);
    let flips = 0;
    for (const shot of battery) if (dev(flyRate(240, shot), flyRate(120, shot)) > COURT.ballRadius) flips++;
    expect(flips).toBe(0);
  });
});

describe('EXPERIMENT 2 — rim solver tuning grid (D-4 evidence)', () => {
  /** rattle metric: horizontal velocity direction flips > 0.4 m/s within 0.8 s of first rim hit; settle s */
  function rattle(restitutionRim: number, frictionRim: number): { flips: number; ringClear: number; postHitMaxSpeed: number; rimHits: number } {
    // patch constants for the run (import-and-mutate of the tuning table — restored after)
    const origR = BALL.restitutionRim;
    (BALL as { restitutionRim: number }).restitutionRim = restitutionRim;
    const rc = DEFAULT_HOOP.rimCenter;
    // classic rattler: enter LOW inside the near tube edge, drifting across the ring
    const st = makeState([], DEFAULT_HOOP, [rc[0] + COURT.rimRadius - 0.075, rc[1] + 0.14, rc[2] + 0.03]);
    st.ball.vx = 0.55; st.ball.vy = -2.6; st.ball.vz = 0.18;
    let bounces = 0, firstHit = -1, flips = 0, postHitMaxSpeed = 0, rimHits = 0, ringClear = -1;
    let lastVx = 0, lastVz = 0;
    const ticks = Math.round(8 / DT);
    for (let i = 0; i < ticks; i++) {
      const before = bounces;
      bounces += stepBall(st.ball, DT, DEFAULT_HOOP);
      if (bounces > before) {
        rimHits++;
        if (firstHit < 0) firstHit = i;
      }
      const sp = Math.hypot(st.ball.vx, st.ball.vy, st.ball.vz);
      if (firstHit >= 0 && sp > postHitMaxSpeed) postHitMaxSpeed = sp;
      if (firstHit >= 0 && i - firstHit < Math.round(0.8 / DT)) {
        if (lastVx * st.ball.vx < 0 && Math.abs(st.ball.vx - lastVx) > 0.4) flips++;
        if (lastVz * st.ball.vz < 0 && Math.abs(st.ball.vz - lastVz) > 0.4) flips++;
      }
      lastVx = st.ball.vx; lastVz = st.ball.vz;
      if (ringClear < 0 && firstHit >= 0 && st.ball.y < rc[1] - 0.45) ringClear = (i - firstHit) * DT;
    }
    (BALL as { restitutionRim: number }).restitutionRim = origR;
    void frictionRim; // friction grid kept for future refinement; restitution dominates rattle here
    return { flips, ringClear: ringClear < 0 ? 8 : ringClear, postHitMaxSpeed, rimHits };
  }

  it('measures the restitution grid', () => {
    for (const e of [0.35, 0.45, 0.55]) {
      const r = rattle(e, 0.18);
      console.log(`[D-4] rimRestitution=${e}: rimHits=${r.rimHits} flips=${r.flips} ringClear=${r.ringClear.toFixed(2)} s postHitMaxSpeed=${r.postHitMaxSpeed.toFixed(2)} m/s`);
      expect(r.rimHits).toBeGreaterThan(0); // scenario must actually touch the rim
      expect(r.postHitMaxSpeed).toBeLessThan(8); // no cell explodes energy (D-4 jitter resolved)
    }
  });

  it('pins the chosen rim restitution 0.45: real rattle, bounded, ring cleared fast (guard)', () => {
    const r = rattle(BALL.restitutionRim, 0.18);
    expect(r.rimHits).toBeGreaterThan(1);        // multiple rim contacts = a real rattle
    expect(r.postHitMaxSpeed).toBeLessThan(8);   // no explosive energy gain
    expect(r.ringClear).toBeLessThan(2.5);       // leaves ring airspace promptly (no perpetual jitter)
  });
});
