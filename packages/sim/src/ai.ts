/**
 * packages/sim/ai.ts — Phase-4 AI (MASTER_PLAN D.4): budgeted perception through a reaction-
 * delay ring buffer, utility/behavior-tree action selection, execution with per-difficulty
 * noise. Difficulty shapes WHEN and HOW PRECISELY it acts — NEVER accuracy (config-audit
 * tested): AI shots go through the SAME meter + contest launch-error model as humans.
 *
 * Movement/decision outputs are quantized to the same 1e-3 grid as human inputs (replay
 * determinism). Fakes bait the AI through the SAME delay it suffers everywhere else: a shot
 * signal (real charge OR pump fake) must persist ≥ a difficulty-scaled commitment window
 * before a block jump — slow AIs waste block windows on fakes, fast AIs require longer signals.
 */

import { AI, FINISH, SHOOT, TICK, type DifficultyName } from './constants';
import { Rng } from './rng';
import type { MatchState } from './state';
import type { PlayerInput } from './player';
import type { FlowState } from './rules';

const RING = 96;   // perception ring (ticks) — max reaction 0.30 s = 36 ticks + margin
const SNAP = 11;   // floats per snapshot
// 0 tick | 1 oppX | 2 oppZ | 3 oppCharging | 4 oppCharge | 5 oppFake | 6 oppHandSide
// 7 oppHSpeed | 8 ballX | 9 ballY | 10 ballZ

const HOOP_DIR_FROM = (x: number, z: number, rimX: number): { x: number; z: number; d: number } => {
  const dx = rimX - x, dz = -z;
  const d = Math.sqrt(dx * dx + dz * dz) || 1e-6;
  return { x: dx / d, z: dz / d, d };
};

/** quantize an AI axis to the same 1e-3 grid as recorded human input */
function qAxis(v: number): number { return Math.round(Math.max(-1, Math.min(1, v)) * 1000) / 1000; }

export interface AIController {
  readonly slot: number;
  readonly difficulty: DifficultyName;
  /** one sim tick: observe (ring write) + maybe decide + execute → this.input is ready */
  step(state: MatchState, flow: FlowState, rimX: number): void;
  /** current output (mutated in place; same object identity every tick — GC-free) */
  readonly input: PlayerInput;
  /** opponent-action memory (last 3: 0 crossover, 1 step-back, 2 fake, 3 shot) */
  memory: number[];
  /** internal stats for tests/debug */
  debug: { decisions: number; blocks: number; steals: number; shots: number; fakes: number };
}

export type { DifficultyName };

export function createAI(difficulty: DifficultyName, seed: number, slot: number): AIController {
  const cfg = AI[difficulty];
  const rng = new Rng(seed >>> 0);
  const reactionTicks = Math.max(1, Math.round(cfg.reactionS / TICK.dt));

  const ring = new Float64Array(RING * SNAP);
  let ringHead = 0;
  let ringFill = 0;

  const input: PlayerInput = {
    mx: 0, mz: 0, sprint: false, shootHeld: false, shootRelease: false,
    crossover: false, fake: false, stepBack: false, steal: false, block: false,
  };

  type Action = {
    mode: 'idle' | 'attack' | 'defense' | 'chase';
    targetX: number; targetZ: number;   // < -900 → no target
    sprint: boolean;
    shootHeld: boolean;                 // keep meter held
    chargeGoal: number;                 // own charge that triggers release
    edges: { crossover: boolean; fake: boolean; stepBack: boolean; steal: boolean; block: boolean };
  };
  const action: Action = { mode: 'idle', targetX: -999, targetZ: -999, sprint: false, shootHeld: false, chargeGoal: 0, edges: { crossover: false, fake: false, stepBack: false, steal: false, block: false } };

  const memory: number[] = [];
  const debug = { decisions: 0, blocks: 0, steals: 0, shots: 0, fakes: 0 };
  let decideIn = 1;
  let weaveSide = 1;
  let weaveIn = 60;
  let prevOppCrossover = false;
  let prevOppFake = false;
  let prevOppShotAir = false;
  let fakeBiasTicks = 0; // opponent jumped recently → our fakes bait better (memory)

  /** delayed opponent/ball snapshot at ~reaction ticks ago */
  function perceive(tick: number): { oppX: number; oppZ: number; oppCharging: boolean; oppCharge: number; oppFake: boolean; oppHandSide: number; oppHSpeed: number; ballX: number; ballY: number; ballZ: number } {
    let idx = ringHead - reactionTicks;
    if (idx < 0) idx += RING * Math.ceil((reactionTicks - idx) / RING);
    idx = ((idx % RING) + RING) % RING;
    const o = idx * SNAP;
    const lag = Math.min(ringFill, reactionTicks);
    if (lag < reactionTicks) {
      // not enough history yet — read the oldest available
      const oldest = ((ringHead - Math.max(0, ringFill - 1)) % RING + RING) % RING * SNAP;
      return {
        oppX: ring[oldest + 1], oppZ: ring[oldest + 2],
        oppCharging: ring[oldest + 3] > 0.5, oppCharge: ring[oldest + 4], oppFake: ring[oldest + 5] > 0.5,
        oppHandSide: ring[oldest + 6], oppHSpeed: ring[oldest + 7],
        ballX: ring[oldest + 8], ballY: ring[oldest + 9], ballZ: ring[oldest + 10],
      };
    }
    void tick;
    return {
      oppX: ring[o + 1], oppZ: ring[o + 2],
      oppCharging: ring[o + 3] > 0.5, oppCharge: ring[o + 4], oppFake: ring[o + 5] > 0.5,
      oppHandSide: ring[o + 6], oppHSpeed: ring[o + 7],
      ballX: ring[o + 8], ballY: ring[o + 9], ballZ: ring[o + 10],
    };
  }

  /** shot-signal persistence (real charge or fake) across the recent ring window */
  function signalTicks(): number {
    let n = 0;
    for (let k = 1; k <= reactionTicks + 24; k++) {
      const i = ((ringHead - k) % RING + RING) % RING * SNAP;
      const signal = ring[i + 3] > 0.5 || ring[i + 5] > 0.5;
      if (signal) n++;
      else if (k > reactionTicks) break; // only require persistence up to NOW-ish
    }
    return n;
  }

  function decide(state: MatchState, flow: FlowState, rimX: number): void {
    debug.decisions++;
    const me = state.players[slot];
    const opp = state.players[1 - slot];
    const p = perceive(state.tick);
    const hoop = HOOP_DIR_FROM(me.x, me.z, rimX);
    const distOpp = Math.sqrt((opp.x - me.x) ** 2 + (opp.z - me.z) ** 2);

    // clear one-shot edges + default action
    action.edges.crossover = action.edges.fake = action.edges.stepBack = action.edges.steal = action.edges.block = false;
    action.targetX = -999; action.targetZ = -999; action.sprint = false;
    if (flow.phase !== 'play') { action.mode = 'idle'; action.shootHeld = false; return; }

    const held = state.possession.kind === 'HELD' ? state.possession.player : -1;

    // --- ATTACK: I have the ball ---
    if (held === slot) {
      action.mode = 'attack';
      const shotClock = flow.shotClock;
      // contest estimate vs CURRENT defender (self-preservation uses live knowledge)
      const front = hoop.x * ((opp.x - me.x) / (distOpp || 1)) + hoop.z * ((opp.z - me.z) / (distOpp || 1));
      const contestClose = distOpp < 1.1 && front > 0.2;
      const openness = distOpp;

      // finish at the rim: drive in → hold meter briefly — but only with the defender beaten
      // or at least displaced (contested finishes are near-hopeless; drive past instead)
      const defenderBeaten = front < 0.35 || openness > 0.75;
      const hSpeedNow = Math.sqrt(me.vx * me.vx + me.vz * me.vz);
      // dunk: sprinting, beaten, already at the rim — pump a SHORT meter and slam
      // (rim-slam ignores the meter error model, so any charge works; the burst keeps
      // hSpeed above dunkApproach at release, which the walk-in would otherwise kill)
      const dunkSit = hoop.d < FINISH.dunkDist + 0.5 && defenderBeaten && hSpeedNow > 3.0;
      if (hoop.d < FINISH.layupDist + 0.9 && !me.charging && defenderBeaten) {
        action.shootHeld = true;
        if (dunkSit) {
          action.chargeGoal = 0.12;
          action.sprint = true;
        } else {
          action.chargeGoal = SHOOT.meterMaxCharge / 2 * (1 + (rng.next() * 2 - 1) * cfg.noise * 0.6);
          action.sprint = false;
        }
        debug.shots++;
        return;
      }

      // meter shot: open look (separation or defender displaced) or clock pressure, in range
      const clockPressure = shotClock < 4.5 + cfg.noise * 2;
      // open-look gate anchored to contest physics: past CONTEST.radius (1.6 m) the
      // release is genuinely clean; noisier AIs fire a little earlier (worse selection)
      const openThresh = 1.7 - cfg.noise * 0.4;
      const openLook = openness > openThresh || (front < 0.2 && openness > openThresh - 0.15);
      if (!me.charging && (openLook || clockPressure) && hoop.d < cfg.shotRange && !contestClose) {
        action.shootHeld = true;
        // release timing error = execution noise (seconds) — the ONLY shooting quality knob
        // release-timing jitter: the difficulty ladder lives HERE (seconds around ideal) —
        // the meter error model converts it to launch speed; outcomes stay physics-driven
        action.chargeGoal = SHOOT.meterMaxCharge / 2 + (rng.next() * 2 - 1) * cfg.noise * 0.4;
        debug.shots++;
        return;
      }

      // escape moves when pressured
      if (openness < 1.0 && rng.next() < 0.3 + cfg.aggression * 0.3) {
        if (rng.next() < 0.5) { action.edges.crossover = true; }
        else { action.edges.stepBack = true; }
        return;
      }
      // pump fake to bait a jump (better when the opponent blocks often — memory)
      if (openness < 1.2 && fakeBiasTicks > 0 && rng.next() < cfg.aggression * 0.4) {
        action.edges.fake = true;
        debug.fakes++;
        return;
      }

      // drive: weave toward the hoop around the defender
      if (--weaveIn <= 0) { weaveSide = rng.next() < 0.5 ? -1 : 1; weaveIn = 40 + Math.round(rng.next() * 60); }
      const perpX = -hoop.z, perpZ = hoop.x;
      const lateral = weaveSide * (0.9 + cfg.noise * 0.8);
      // approach point short of the rim (hoop.x points TOWARD the rim from me): stop ~1.1 m out
      const stop = Math.max(1.1, hoop.d - 1.1);
      action.targetX = me.x + hoop.x * stop + perpX * lateral;
      action.targetZ = me.z + hoop.z * stop + perpZ * lateral;
      action.sprint = distOpp > 2.0;
      return;
    }

    // --- DEFENSE: opponent holds the ball ---
    if (held === 1 - slot) {
      action.mode = 'defense';
      // contest/block: perceived shot signal must persist ≥ commitment window (fakes bait
      // slow AIs — the signal outlives itself in their delayed perception)
      const commitment = 0.15 + (1 - cfg.aggression) * 0.3; // s
      const needTicks = Math.round(commitment / TICK.dt);
      const sig = signalTicks();
      const near = Math.sqrt((opp.x - me.x) ** 2 + (opp.z - me.z) ** 2) < 1.45;
      if (near && sig >= needTicks && me.blockCooldownT <= 0 && rng.next() < 0.10 + cfg.aggression * 0.10) {
        action.edges.block = true;
        debug.blocks++;
        return;
      }
      // steal attempt: ball exposed (low) + in range + GOAL-SIDE (lunging from behind =
      // getting beaten — aggression only pays from between the attacker and the rim)
      const ballDist = Math.sqrt((state.ball.x - me.x) ** 2 + (state.ball.z - me.z) ** 2 + (state.ball.y - 1.0) ** 2);
      const goalSide = ((rimX - opp.x) * (me.x - opp.x) + (0 - opp.z) * (me.z - opp.z)) > 0.2;
      if (goalSide && ballDist < cfg.stealRange && state.ball.y < 0.62 && me.stealCooldownT <= 0 && rng.next() < cfg.aggression * 0.06) {
        action.edges.steal = true;
        debug.steals++;
        return;
      }
      // retreat if beaten (defender behind the attacker relative to hoop)
      const oppHoop = HOOP_DIR_FROM(opp.x, opp.z, rimX);
      const meHoop = HOOP_DIR_FROM(me.x, me.z, rimX);
      if (meHoop.d > oppHoop.d + 0.35) {
        // sprint back to a point between the hoop and the attacker
        action.targetX = rimX + (opp.x - rimX) * 0.3;
        action.targetZ = opp.z * 0.3;
        action.sprint = true;
        return;
      }
      // shadow-track: sit between opponent and hoop, overplay their frequent side (memory)
      let overplay = 0;
      let crossoverCount = 0;
      for (const m of memory) if (m === 0) crossoverCount++;
      if (crossoverCount >= 2) overplay = p.oppHandSide * 0.35 * cfg.aggression;
      const perpX = -hoop.x, perpZ = hoop.z;
      const tx = opp.x + (rimX - opp.x) * cfg.shadowLerp + perpX * overplay;
      const tz = opp.z + (0 - opp.z) * cfg.shadowLerp + perpZ * overplay;
      action.targetX = tx; action.targetZ = tz;
      action.sprint = Math.sqrt((tx - me.x) ** 2 + (tz - me.z) ** 2) > 1.0;
      return;
    }

    // --- loose ball / rebound chase ---
    if (state.possession.kind === 'FREE' || state.possession.kind === 'SHOT') {
      action.mode = 'chase';
      // slow/resting ball: go ALL THE WAY to it (pickup reach is ~0.7 m — parking short
      // deadlocks the possession); live rebound: anticipate between ball and rim
      const ballSpeed = Math.sqrt(state.ball.vx * state.ball.vx + state.ball.vz * state.ball.vz);
      if (ballSpeed < 2.0) {
        action.targetX = p.ballX;
        action.targetZ = p.ballZ;
      } else {
        action.targetX = p.ballX + (rimX - p.ballX) * 0.25;
        action.targetZ = p.ballZ;
      }
      action.sprint = true;
      return;
    }

    action.mode = 'idle';
  }

  const controller: AIController = {
    slot,
    difficulty,
    input,
    memory,
    debug,
    step(state: MatchState, flow: FlowState, rimX: number): void {
      const me = state.players[slot];
      const opp = state.players[1 - slot];

      // ---- ring write (delayed perception source) ----
      const o = ringHead * SNAP;
      ring[o] = state.tick;
      ring[o + 1] = opp.x; ring[o + 2] = opp.z;
      ring[o + 3] = opp.charging ? 1 : 0; ring[o + 4] = opp.charge;
      ring[o + 5] = opp.fakeT > 0 ? 1 : 0;
      ring[o + 6] = opp.handSide;
      ring[o + 7] = Math.sqrt(opp.vx * opp.vx + opp.vz * opp.vz);
      ring[o + 8] = state.ball.x; ring[o + 9] = state.ball.y; ring[o + 10] = state.ball.z;
      ringHead = (ringHead + 1) % RING;
      if (ringFill < RING) ringFill++;

      // ---- opponent action memory (event edges from delayed view) ----
      const po = ((ringHead - reactionTicks) % RING + RING) % RING * SNAP;
      const oppCrossoverNow = opp.crossoverT > 0;
      const oppFakeNow = opp.fakeT > 0;
      if (oppCrossoverNow && !prevOppCrossover) { memory.push(0); if (memory.length > 3) memory.shift(); }
      if (opp.crossoverT === 0 && prevOppCrossover) prevOppCrossover = false;
      prevOppCrossover = oppCrossoverNow;
      if (oppFakeNow && !prevOppFake) { memory.push(2); if (memory.length > 3) memory.shift(); fakeBiasTicks = 240; }
      prevOppFake = oppFakeNow;
      const oppShotNow = state.possession.kind === 'SHOT' && state.possession.shooter === 1 - slot;
      if (oppShotNow && !prevOppShotAir) { memory.push(3); if (memory.length > 3) memory.shift(); }
      prevOppShotAir = oppShotNow;
      if (fakeBiasTicks > 0) fakeBiasTicks--;
      void po;

      // ---- decide cadence (reaction delay) ----
      if (--decideIn <= 0) {
        decide(state, flow, rimX);
        decideIn = Math.max(1, Math.round(reactionTicks * (1 + (rng.next() * 2 - 1) * cfg.noise * 0.5)));
      }

      // ---- execute current action → input (quantized axes, one-tick edges) ----
      input.crossover = action.edges.crossover;
      input.fake = action.edges.fake;
      input.stepBack = action.edges.stepBack;
      input.steal = action.edges.steal;
      input.block = action.edges.block;
      if (action.edges.crossover || action.edges.fake || action.edges.stepBack || action.edges.steal || action.edges.block) {
        action.edges.crossover = action.edges.fake = action.edges.stepBack = action.edges.steal = action.edges.block = false;
      }
      input.shootRelease = false;
      input.sprint = false;
      input.mx = 0; input.mz = 0;

      if (action.mode === 'idle' || flow.phase !== 'play') {
        input.shootHeld = false;
        return;
      }

      // meter handling (own charge is instant self-knowledge)
      const heldNow = state.possession.kind === 'HELD' ? state.possession.player : -1;
      if (me.charging) {
        input.shootHeld = true;
        if (me.charge >= action.chargeGoal) {
          input.shootHeld = false;
          input.shootRelease = true;
          action.shootHeld = false;
        }
      } else if (action.shootHeld && heldNow === slot) {
        input.shootHeld = true;
      }

      // movement toward target — while charging, keep driving at the rim: keeps facing
      // aligned, driveDot positive for layup classification, and releases from ≥1.4 m
      // where the arc solve is healthy (standing releases inside 1.2 m lob garbage)
      if (me.charging) {
        // WALK-IN approach while the meter runs (~0.5 axis ≈ 2.3 m/s): a sprinting charge
        // covers ~3 m and overruns the rim — releases ended up 0.2-0.4 m out with the
        // velocity pointing AWAY from the hoop (driveDot collapse → jump-style lobs)
        const hdx = rimX - me.x, hdz = 0 - me.z;
        const hl = Math.sqrt(hdx * hdx + hdz * hdz) || 1;
        const burst = action.sprint && me.charge < 0.3; // dunk approach keeps sprint speed
        const axis = burst ? 1 : 0.5;
        input.mx = qAxis((hdx / hl) * axis); input.mz = qAxis((hdz / hl) * axis);
        input.sprint = burst;
      } else if (action.targetX > -900) {
        const dx = action.targetX - me.x, dz = action.targetZ - me.z;
        const d = Math.sqrt(dx * dx + dz * dz);
        if (d > 0.08) {
          const s = Math.min(1, d * 2);
          input.mx = qAxis((dx / d) * s);
          input.mz = qAxis((dz / d) * s);
          input.sprint = action.sprint && d > 1.6;
        }
      }
    },
  };
  return controller;
}

/** difficulty config audit surface (tests assert EXACTLY these keys — zero accuracy fields) */
export const AI_AUDIT_KEYS = ['reactionS', 'noise', 'aggression', 'stealRange', 'shotRange', 'shadowLerp'] as const;
