/**
 * packages/sim/possession.ts — PossessionFSM + procedural ball handling.
 *
 * Skill contract: HELD attaches the ball to a hand socket with procedural dribble bounces —
 * the ball ALWAYS has a real position, so steal/block windows interact with the actual ball
 * location. Bounce curve is trig-free (determinism): y = r + (H−r)·(1−|2t−1|)².
 */

import { COURT, HANDLING, PLAYER, SHOOT } from './constants';
import { q } from './quant';
import type { MatchState, PlayerState } from './state';

/** dribble bounce curve: 0 at floor touch (t=0/1), 1 at hand peak (t=0.5) — smooth parabola */
export function dribbleCurve(t: number): number {
  const u = t - Math.floor(t);
  const s = 1 - Math.abs(2 * u - 1);
  return s * s;
}

/** hand socket offset (lateral side factor −1..+1, crossover progress 0..1).
 *  Returns a SHARED scratch vector (GC-free tick path): read fields immediately, never store. */
const SOCKET_OUT = { x: 0, y: 0, z: 0 };
export function handSocket(p: PlayerState, dribbleT: number, sideFactor: number, pocket: boolean): { x: number; y: number; z: number } {
  const fwdX = p.fx, fwdZ = p.fz;
  // lateral = perpendicular of facing (right hand = +side): perp = (fz, -fx)? define: side +1 = right
  const perpX = -p.fz, perpZ = p.fx;
  let lat: number = sideFactor * HANDLING.handSide;
  let fwd: number = HANDLING.handForward;
  let y: number;
  if (pocket) {
    // shot pocket: ball above the shoulder at the shooting release point (a 1.06 m hip
    // pocket made jump arcs from range geometrically unsolvable — P4 recalibration)
    lat = sideFactor * 0.16;
    fwd = 0.34;
    y = 1.94;
  } else {
    y = COURT.ballRadius + (HANDLING.dribbleHeight - COURT.ballRadius) * dribbleCurve(dribbleT);
    // ball pushes a bit further forward+out at the floor touch (real dribble geometry)
    const low = 1 - dribbleCurve(dribbleT);
    fwd += 0.12 * low;
    lat *= 1 + 0.25 * low;
  }
  SOCKET_OUT.x = p.x + fwdX * fwd + perpX * lat;
  SOCKET_OUT.y = y;
  SOCKET_OUT.z = p.z + fwdZ * fwd + perpZ * lat;
  return SOCKET_OUT;
}

/**
 * update possession + ball handling for one tick. Handles: HELD attach/dribble/crossover/
 * fake/pocket, FREE pickup, charge meter. Shot release is handled by shoot.ts (called by match).
 */
export function stepPossession(state: MatchState, hoopRim: [number, number, number], dt: number): void {
  const ball = state.ball;

  if (state.possession.kind === 'HELD') {
    const p = state.players[state.possession.player];
    // crossover lateral path: sweep sideFactor smoothly from old side to new side
    // (handSide already flipped at input time; b goes 1→0 over the blend)
    let sideFactor: number = p.handSide;
    if (p.crossoverT > 0) {
      const b = p.crossoverT / HANDLING.crossoverBlendS;
      sideFactor = p.handSide * (2 * (1 - b) - 1);
    }
    const pocket = p.charging || p.fakeT > HANDLING.fakeDuration - 0.18;
    const socket = handSocket(p, state.dribblePhase, sideFactor, pocket);
    // finite-difference velocity for continuity on release/steal
    const vx = (socket.x - ball.x) / dt;
    const vz = (socket.z - ball.z) / dt;
    const vy = (socket.y - ball.y) / dt;
    ball.x = socket.x; ball.y = socket.y; ball.z = socket.z;
    ball.vx = q(vx); ball.vy = q(vy); ball.vz = q(vz);
    // dribble phase advance (rate slows slightly while moving fast — drive cadence)
    const period = HANDLING.dribblePeriod * (p.charging ? 1e9 : 1); // pocket: no bounce cycle
    state.dribblePhase = (state.dribblePhase + dt / period) % 1;
  } else if (state.possession.kind === 'FREE') {
    // auto-pickup: reachable height + proximity + no release cooldown
    for (let i = 0; i < state.players.length; i++) {
      const p = state.players[i];
      if (p.releaseCooldownT > 0) continue;
      const dx = ball.x - p.x, dz = ball.z - p.z;
      const d2 = dx * dx + dz * dz;
      const reach = PLAYER.handReach * 0.8;
      if (d2 < reach * reach && ball.y < 1.25 && ball.y > COURT.ballRadius - 0.05) {
        state.possession = { kind: 'HELD', player: i };
        state.dribblePhase = 0.5; // catch at hand height
        p.charging = false;
        p.charge = 0;
        return;
      }
    }
  }
  void hoopRim;
  void SHOOT;
}

/** start charging the meter (called on shootHeld edge from match) */
export function beginCharge(p: PlayerState): boolean {
  if (p.charging || p.releaseCooldownT > 0) return false;
  p.charging = true;
  p.charge = 0;
  return true;
}

/** advance the meter; returns accumulated charge seconds */
export function advanceCharge(p: PlayerState, dt: number): number {
  if (!p.charging) return p.charge;
  p.charge = Math.min(SHOOT.meterMaxCharge * 1.15, p.charge + dt);
  return p.charge;
}
