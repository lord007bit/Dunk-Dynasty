/**
 * packages/sim/state.ts — MatchState: the entire deterministic game state.
 * Plain float64 fields (JS numbers); hashing walks every field via StateHash (no reflection).
 */

import { COURT } from './constants';

/** static hoop placement (client passes bench/sandbox hoop coordinates) */
export interface HoopConfig {
  /** rim ring center (horizontal circle at rimHeight) */
  rimCenter: [number, number, number];
  /** backboard center; board face normal is +X toward the court in the bench scene */
  boardCenter: [number, number, number];
  /** board face normal direction on X (1 → court is +X of board, as in the bench) */
  boardNormalX: 1 | -1;
}

export const DEFAULT_HOOP: HoopConfig = {
  rimCenter: [-COURT.courtW * 0.2, COURT.rimHeight, 0],
  boardCenter: [-COURT.courtW * 0.2 - COURT.rimRadius - 0.15 - COURT.backboardThickness / 2, COURT.backboardBottomZ + COURT.backboardH / 2, 0],
  boardNormalX: 1,
};

export interface BallState {
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
  /** world angular velocity (rad/s) — Magnus + visual roll */
  wx: number; wy: number; wz: number;
}

export interface PlayerState {
  x: number; y: number; z: number;
  /** horizontal velocity (kinematic — vertical handled by anim/jump in P4) */
  vx: number; vz: number;
  /** facing unit vector (deterministic trig-free state; render yaw derived client-side) */
  fx: number; fz: number;
  /** smoothed locomotion blend param 0..1 (0 idle, 1 sprint) — anim + hash state */
  locomotion: number;
  /** dribbling hand: -1 left, +1 right */
  handSide: number;
  /** shot meter: charging flag + accumulated seconds */
  charging: boolean;
  charge: number;
  /** action window timers (seconds remaining / cooldown remaining) */
  stealActiveT: number;
  stealCooldownT: number;
  blockActiveT: number;
  blockCooldownT: number;
  crossoverT: number;
  fakeT: number;
  stepBackCooldownT: number;
  releaseCooldownT: number;
  /** lunge burst applied on steal attempt (decays) */
  lungeVx: number; lungeVz: number;
}

export type Possession =
  | { kind: 'FREE' }
  | { kind: 'HELD'; player: number }
  | { kind: 'SHOT'; shooter: number };

/** gameplay events surfaced per tick (client consumes; deterministic part of state) */
export type SimEvent =
  | { type: 'none' }
  | { type: 'score'; player: number; points: 2 | 3 }
  | { type: 'steal'; from: number; to: number }
  | { type: 'block'; by: number; shooter: number }
  | { type: 'rimout'; player?: number }
  | { type: 'bounce' };

export interface MatchState {
  tick: number;
  ball: BallState;
  players: PlayerState[];
  possession: Possession;
  score: [number, number];
  event: SimEvent;
  /** dribble cycle phase for HELD ball (0..1) */
  dribblePhase: number;
}

export function makePlayer(x: number, z: number, facing: [number, number]): PlayerState {
  return {
    x, y: 0, z, vx: 0, vz: 0, fx: facing[0], fz: facing[1], locomotion: 0,
    handSide: 1, charging: false, charge: 0,
    stealActiveT: 0, stealCooldownT: 0, blockActiveT: 0, blockCooldownT: 0,
    crossoverT: 0, fakeT: 0, stepBackCooldownT: 0, releaseCooldownT: 0,
    lungeVx: 0, lungeVz: 0,
  };
}

export function makeState(seedSpawn: Array<[number, number, [number, number]]>, hoop: HoopConfig, ballSpawn: [number, number, number]): MatchState {
  return {
    tick: 0,
    ball: {
      x: ballSpawn[0], y: ballSpawn[1], z: ballSpawn[2],
      vx: 0, vy: 0, vz: 0, wx: 0, wy: 0, wz: 0,
    },
    players: seedSpawn.map(([x, z, facing]) => makePlayer(x, z, facing)),
    possession: { kind: 'HELD', player: 0 },
    score: [0, 0],
    event: { type: 'none' },
    dribblePhase: 0,
  };
}

export { COURT };
