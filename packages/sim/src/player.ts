/**
 * packages/sim/player.ts — kinematic character controller (PHASE_PLAN P3):
 * accel/decel curves, sprint, hard stops, pushout vs court bounds + hoop assembly.
 *
 * Determinism: float64 only; NO transcendentals in state paths. Facing is a unit VECTOR in
 * state (fx, fz) — slewed by normalized-lerp (pure arithmetic). Clients derive a render-only
 * yaw with Math.atan2 (visual, not hashed state).
 */

import { COURT, PLAYER } from './constants';
import { q } from './quant';
import type { PlayerState, HoopConfig } from './state';

/** per-tick player intent (edges are set by the client for the exact tick the key event happened) */
export interface PlayerInput {
  /** movement axes in [-1,1] (quantized to 1e-3 on record) */
  mx: number; mz: number;
  sprint: boolean;
  /** meter charge held this tick */
  shootHeld: boolean;
  /** edge: shot released this tick */
  shootRelease: boolean;
  /** edges: one-shot moves */
  crossover: boolean;
  fake: boolean;
  stepBack: boolean;
  steal: boolean;
  block: boolean;
}

export const NEUTRAL_INPUT: PlayerInput = {
  mx: 0, mz: 0, sprint: false, shootHeld: false, shootRelease: false,
  crossover: false, fake: false, stepBack: false, steal: false, block: false,
};

/** normalized-lerp facing toward a target point; k grows with rate·dt (trig-free) */
export function slewFacing(p: PlayerState, tx: number, tz: number, dt: number, rate = PLAYER.turnRate): void {
  const dx = tx - p.x, dz = tz - p.z;
  const l2 = dx * dx + dz * dz;
  if (l2 < 1e-8) return;
  const l = Math.sqrt(l2);
  const txv = dx / l, tzv = dz / l;
  const k = Math.min(1, rate * dt);
  let nfx = p.fx + (txv - p.fx) * k;
  let nfz = p.fz + (tzv - p.fz) * k;
  const nl = Math.sqrt(nfx * nfx + nfz * nfz);
  if (nl < 1e-9) return;
  nfx /= nl; nfz /= nl;
  p.fx = nfx; p.fz = nfz;
}

/** one fixed-dt player controller step (movement + timers; possession handled separately) */
export function stepPlayer(p: PlayerState, input: PlayerInput, hoop: HoopConfig, dt: number): void {
  // --- timers ---
  p.stealActiveT = Math.max(0, p.stealActiveT - dt);
  p.stealCooldownT = Math.max(0, p.stealCooldownT - dt);
  p.blockActiveT = Math.max(0, p.blockActiveT - dt);
  p.blockCooldownT = Math.max(0, p.blockCooldownT - dt);
  p.crossoverT = Math.max(0, p.crossoverT - dt);
  p.fakeT = Math.max(0, p.fakeT - dt);
  p.stepBackCooldownT = Math.max(0, p.stepBackCooldownT - dt);
  p.releaseCooldownT = Math.max(0, p.releaseCooldownT - dt);
  // lunge decay
  p.lungeVx *= Math.max(0, 1 - 8 * dt);
  p.lungeVz *= Math.max(0, 1 - 8 * dt);

  // --- movement: target speed by axis magnitude + sprint band ---
  const ax = q(input.mx), az = q(input.mz);
  const mag = Math.sqrt(ax * ax + az * az);
  const dirL = mag > 1e-6 ? 1 / mag : 0;
  let target = 0;
  if (mag > 1e-6) {
    const band = mag < 0.5 ? PLAYER.maxWalk : input.sprint ? PLAYER.maxSprint : PLAYER.maxJog;
    target = Math.min(mag, 1) * band;
  }
  const cur = Math.sqrt(p.vx * p.vx + p.vz * p.vz);
  let nvx = p.vx + p.lungeVx, nvz = p.vz + p.lungeVz;
  const lungeAppliedX = p.lungeVx, lungeAppliedZ = p.lungeVz;
  nvx -= lungeAppliedX; nvz -= lungeAppliedZ; // work on base velocity; lunge added at the end
  if (mag > 1e-6) {
    const tvx = ax * dirL * target, tvz = az * dirL * target;
    const dvx = tvx - nvx, dvz = tvz - nvz;
    const dl = Math.sqrt(dvx * dvx + dvz * dvz);
    if (dl > 1e-9) {
      const stepA = Math.min(PLAYER.accel * dt, dl);
      nvx += (dvx / dl) * stepA;
      nvz += (dvz / dl) * stepA;
    }
    slewFacing(p, p.x + ax, p.z + az, dt);
  } else if (cur > 1e-9) {
    // decelerate to rest (no input)
    const dec = PLAYER.decel * dt;
    const k = Math.max(0, cur - dec) / cur;
    nvx *= k; nvz *= k;
  }
  p.vx = nvx + lungeAppliedX;
  p.vz = nvz + lungeAppliedZ;
  p.x += (nvx + lungeAppliedX) * dt;
  p.z += (nvz + lungeAppliedZ) * dt;

  // --- facing: hoop while charging (shooting stance) ---
  if (p.charging) {
    slewFacing(p, hoop.rimCenter[0], hoop.rimCenter[2], dt);
  }

  // --- pushout: court bounds + hoop assembly volumes ---
  const halfW = COURT.courtW / 2 - 0.4, halfD = COURT.courtD / 2 - 0.4;
  const bx = Math.max(-halfW, Math.min(halfW, p.x));
  const bz = Math.max(-halfD, Math.min(halfD, p.z));
  if (bx !== p.x) p.vx = 0;
  if (bz !== p.z) p.vz = 0;
  p.x = bx; p.z = bz;
  const poleX = hoop.boardCenter[0] - hoop.boardNormalX * 1.35;
  const pdx = p.x - poleX, pdz = p.z - hoop.boardCenter[2];
  const pd = Math.sqrt(pdx * pdx + pdz * pdz);
  const poleR = 0.09 + PLAYER.radius;
  if (pd < poleR && pd > 1e-9) {
    p.x = poleX + (pdx / pd) * poleR;
    p.z = hoop.boardCenter[2] + (pdz / pd) * poleR;
    // kill velocity into the pole
    const into = p.vx * (pdx / pd) + p.vz * (pdz / pd);
    if (into < 0) { p.vx -= into * (pdx / pd); p.vz -= into * (pdz / pd); }
  }
  // board plane block (players can't cross into the board near it)
  const boardX = hoop.boardCenter[0];
  const nearBoard = Math.abs(p.z - hoop.boardCenter[2]) < COURT.backboardW / 2 + PLAYER.radius;
  if (hoop.boardNormalX === 1 && nearBoard && p.x < boardX + PLAYER.radius && p.x > boardX - 0.6) {
    if (p.x < boardX + PLAYER.radius) { p.x = boardX + PLAYER.radius; if (p.vx < 0) p.vx = 0; }
  }

  // --- locomotion param (anim blend 0..1) smoothed toward speed ratio ---
  const speed = Math.sqrt(p.vx * p.vx + p.vz * p.vz);
  const speedRatio = Math.min(1, speed / PLAYER.maxSprint);
  const blendRate = speedRatio > p.locomotion ? 6 : 4.5;
  p.locomotion += (speedRatio - p.locomotion) * Math.min(1, blendRate * dt);
}
