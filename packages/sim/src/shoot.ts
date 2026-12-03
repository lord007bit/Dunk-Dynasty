/**
 * packages/sim/shoot.ts — ShootModel: meter charge → launch with skill-based error.
 *
 * Design (basketball-physics-sim skill): NO dice-roll outcomes — scoring emerges from the
 * trajectory vs court geometry; only the LAUNCH ERROR is modeled (meter timing + aim jitter).
 * The ideal launch speed for the current hand position is solved by deterministic bisection
 * against the REAL integrator (fixed iteration budget) — perfect timing produces a shot that
 * is on-target but can still rattle out (physics decides).
 */

import { COURT, SHOOT } from './constants';
import { stepBall } from './ball';
import { applyShotSpin } from './ball';
import type { BallState, HoopConfig } from './state';

export interface LaunchSolution {
  idealSpeed: number;
  idealCharge: number;
  found: boolean;
}

/** does a launch at `speed` from (x,y,z) toward the rim score? (strict make margin) */
function probeFlight(hoop: HoopConfig, x: number, y: number, z: number, dirX: number, dirZ: number, speed: number, spin: boolean, arcSin: number = SHOOT.arcSin, arcCos: number = SHOOT.arcCos): boolean {
  const probe: BallState = {
    x, y, z,
    vx: dirX * speed * arcCos,
    vy: speed * arcSin,
    vz: dirZ * speed * arcCos,
    wx: 0, wy: 0, wz: 0,
  };
  if (spin) applyShotSpin(probe);
  const rc = hoop.rimCenter;
  let prevY = probe.y;
  for (let i = 0; i < 300; i++) { // 2.5 s at 120 Hz
    stepBall(probe, 1 / 120, hoop);
    if (prevY > rc[1] && probe.y <= rc[1] && probe.vy < 0) {
      const dx = probe.x - rc[0], dz = probe.z - rc[2];
      const radial = Math.sqrt(dx * dx + dz * dz);
      if (radial < SHOOT.makeRadial) return true; // SAME constant as the match scorer
    }
    prevY = probe.y;
    if (probe.y < COURT.ballRadius && probe.vy <= 0 && i > 30) break; // hit floor, never scored
  }
  return false;
}

/** deterministic bisection solve for the ideal launch speed + meter charge.
 *  `arcSin/arcCos` allow contextual arcs (layup 65° literals) — defaults = jump-shot arc. */
export function solveLaunch(hoop: HoopConfig, x: number, y: number, z: number, dirX: number, dirZ: number, dirL: number, arcSin: number = SHOOT.arcSin, arcCos: number = SHOOT.arcCos): LaunchSolution {
  const nx = dirX / dirL, nz = dirZ / dirL;
  // coarse scan for a make window (30 samples ≈ 0.35 m/s steps — narrow bands exist near
  // the rim-graze boundary; a 14-sample grid skipped them → found=false → garbage launch)
  let lo = -1, hi = -1;
  const samples = 30;
  const uAt = (i: number): number => 3.0 + (i / (samples - 1)) * 10.0; // 3.0 → 13 m/s
  for (let i = 0; i < samples; i++) {
    const u = uAt(i);
    if (probeFlight(hoop, x, y, z, nx, nz, u, true, arcSin, arcCos)) {
      lo = u;
      // find upper miss boundary among remaining samples
      for (let j = i + 1; j < samples; j++) {
        const u2 = uAt(j);
        if (!probeFlight(hoop, x, y, z, nx, nz, u2, true, arcSin, arcCos)) { hi = u2; break; }
      }
      break;
    }
  }
  if (lo < 0) return { idealSpeed: 8, idealCharge: SHOOT.meterMaxCharge / 2, found: false };
  if (hi < 0) hi = 13;
  // bisect both boundaries (deterministic fixed iterations)
  let a = lo - 10.0 / (samples - 1), b = lo; // lower boundary refinement (one grid step below)
  for (let k = 0; k < 6; k++) {
    const m = (a + b) / 2;
    if (probeFlight(hoop, x, y, z, nx, nz, m, true, arcSin, arcCos)) b = m; else a = m;
  }
  let c = lo, d = hi;
  for (let k = 0; k < 6; k++) {
    const m = (c + d) / 2;
    if (probeFlight(hoop, x, y, z, nx, nz, m, true, arcSin, arcCos)) c = m; else d = m;
  }
  // The make set is NOT always a contiguous interval (rim-contact rattle zones re-enter
  // non-monotonically), so the naive band midpoint can strand the launch in a miss gap.
  // Sample [lowerMid, upperMid], take the center of the longest probe-make run, then
  // validate — the returned speed is guaranteed to produce a probe make.
  const lowerMid = (a + b) / 2, upperMid = (c + d) / 2;
  const N = 24;
  let bestStart = 0, bestEnd = 0, bestLen = 0, curStart = -1, curLen = 0;
  for (let i = 0; i < N; i++) {
    const u = lowerMid + (upperMid - lowerMid) * (i / (N - 1));
    if (probeFlight(hoop, x, y, z, nx, nz, u, true, arcSin, arcCos)) {
      if (curStart < 0) curStart = u;
      curLen++;
      if (curLen > bestLen) { bestLen = curLen; bestStart = curStart; bestEnd = u; }
    } else { curStart = -1; curLen = 0; }
  }
  let idealSpeed = bestLen > 0 ? (bestStart + bestEnd) / 2 : lo;
  if (!probeFlight(hoop, x, y, z, nx, nz, idealSpeed, true, arcSin, arcCos)) idealSpeed = lo; // probe-validated
  // meter is centered: ideal charge = half of max
  return { idealSpeed, idealCharge: SHOOT.meterMaxCharge / 2, found: true };
}

/**
 * Apply launch error model: speed error from meter timing + CONTEST (defender proximity —
 * D-22: contest is a launch perturbation, never an outcome probability), lateral jitter
 * deterministic from the signed error. `arcSin/arcCos` parametrize contextual arcs.
 */
export function erroredLaunch(
  baseSpeed: number, dirX: number, dirZ: number, dirL: number, charge: number,
  contestErr = 0, arcSin: number = SHOOT.arcSin, arcCos: number = SHOOT.arcCos,
): { vx: number; vy: number; vz: number } {
  const err = (charge - SHOOT.meterMaxCharge / 2) * SHOOT.errPerSec + contestErr;
  const speed = baseSpeed + err;
  const el = arcCos;
  let vx = (dirX / dirL) * speed * el;
  let vz = (dirZ / dirL) * speed * el;
  const vy = speed * arcSin;
  // lateral (aim) jitter: perpendicular direction scaled by signed error
  const perpX = -dirZ / dirL, perpZ = dirX / dirL;
  const lat = err * SHOOT.errAimJitter;
  vx += perpX * lat;
  vz += perpZ * lat;
  return { vx, vy, vz };
}

/** meter charge for a given release — exposed for client UI mapping */
export function chargeErrorSeconds(charge: number): number {
  return charge - SHOOT.meterMaxCharge / 2;
}
