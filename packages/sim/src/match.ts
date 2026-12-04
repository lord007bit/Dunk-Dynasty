/**
 * packages/sim/match.ts — createMatch facade (architecture contract: `createMatch(config)`,
 * `match.step(inputs)`, `match.hash()`). Fixed 120 Hz tick; one deterministic step per call.
 *
 * Tick order (state-affecting, deterministic):
 *   1. edges → one-shot actions (charge begin, crossover/fake/stepBack, steal/block opens)
 *   2. player controllers (movement/timers/facing)
 *   3. possession step (attach/dribble/pickup/charge advance)
 *   4. shot release (solve + error model) → SHOT
 *   5. ball physics (FREE/SHOT only)
 *   6. score/rim-out detection (SHOT vs rim plane)
 *   7. defense resolution (windows vs REAL ball position)
 */

import { CONTEST, FINISH, HANDLING, SHOOT, TICK } from './constants';
import { stepBall, applyShotSpin } from './ball';
import { stepPlayer, NEUTRAL_INPUT, type PlayerInput } from './player';
import { stepPossession, advanceCharge, handSocket, beginCharge } from './possession';
import { solveLaunch, erroredLaunch, chargeErrorSeconds } from './shoot';
import { trySteal, tryBlock, resolveDefense, isThreePointer, type RewindView } from './defense';
import { StateHash } from './quant';
import { DEFAULT_HOOP, makeState, type HoopConfig, type MatchState, type SimEvent } from './state';

export interface MatchConfig {
  /** player spawns [x, z, [fx, fz]] */
  spawns: Array<[number, number, [number, number]]>;
  ballSpawn: [number, number, number];
  hoop?: HoopConfig;
}

export interface Match {
  readonly config: MatchConfig;
  readonly hoop: HoopConfig;
  state: MatchState;
  /** tick of the current SHOT possession start (block window timing) */
  shotReleaseTick: number;
  /** release distance for points classification */
  shotReleaseDist: number;
  /** release position (race-mode rack validation, shot charts) */
  shotReleaseX: number;
  shotReleaseZ: number;
  /** contextual finish style of the latest release ('jump' | 'layup' | 'dunk') */
  shotStyle: 'jump' | 'layup' | 'dunk';
  /** lag-compensated step: rewind views per acting defender (G.1, bounded 250 ms) */
  step(inputs?: PlayerInput[], lag?: LagCompRequest): SimEvent;
  /** rewind view: positions of both players + ball `ticks` ago (0 = now, max 40) */
  rewind(ticks: number): RewindView;
  hash(): string;
}

/** per-defender lag-comp request (server passes RTT/2 in TICKS, bounded 0..40) */
export interface LagCompRequest {
  [defender: number]: number;
}

/** shared 'no event' object (GC-free tick path — events REPLACE it, never mutate it) */
const EV_NONE: SimEvent = { type: 'none' };

export function createMatch(config: MatchConfig): Match {
  const hoop = config.hoop ?? DEFAULT_HOOP;
  const state: MatchState = makeState(config.spawns, hoop, config.ballSpawn);
  // lag-comp history ring: per tick [p0x,p0z,p0fx,p0fz, p1x,p1z,p1fx,p1fz, ballx,bally,ballz]
  const HISTORY = 40;
  const hist: Float64Array[] = [];
  for (let i = 0; i < HISTORY; i++) hist.push(new Float64Array(11));
  let histHead = 0;

  const match: Match = {
    config,
    hoop,
    state,
    shotReleaseTick: -1,
    shotReleaseDist: 0,
    shotReleaseX: 0,
    shotReleaseZ: 0,
    shotStyle: 'jump',
    step(inputs?: PlayerInput[], lag?: LagCompRequest): SimEvent {
      const ins = inputs ?? state.players.map(() => NEUTRAL_INPUT);
      let ev: SimEvent = EV_NONE;
      const dt = TICK.dt;
      state.tick++;

      // 1. edges → action opens
      for (let i = 0; i < state.players.length; i++) {
        const p = state.players[i];
        const input = ins[i] ?? NEUTRAL_INPUT;
        if (state.possession.kind === 'HELD' && state.possession.player === i) {
          if (input.shootHeld && p.releaseCooldownT <= 0 && !p.charging) beginCharge(p);
          if (input.crossover && p.crossoverT <= 0 && !p.charging) {
            p.handSide = -p.handSide;
            p.crossoverT = HANDLING.crossoverBlendS;
          }
          if (input.fake && p.fakeT <= 0 && !p.charging) p.fakeT = HANDLING.fakeDuration;
          if (input.stepBack && p.stepBackCooldownT <= 0 && !p.charging) {
            p.vx -= p.fx * HANDLING.stepBackPush;
            p.vz -= p.fz * HANDLING.stepBackPush;
            p.stepBackCooldownT = HANDLING.stepBackCooldown;
          }
        }
        if (input.steal) trySteal(state, i, dt);
        if (input.block) tryBlock(state, i);
      }

      // 2. player controllers
      for (let i = 0; i < state.players.length; i++) stepPlayer(state.players[i], ins[i] ?? NEUTRAL_INPUT, hoop, dt);

      // 3. possession / handling
      stepPossession(state, hoop.rimCenter, dt);

      // 4. shot release
      for (let i = 0; i < state.players.length; i++) {
        const p = state.players[i];
        if (state.possession.kind === 'HELD' && state.possession.player === i) {
          if (p.charging) advanceCharge(p, dt);
          const input = ins[i] ?? NEUTRAL_INPUT;
          if (p.charging && (input.shootRelease || !input.shootHeld)) {
            // release: solve ideal speed from hand position, apply error model
            const socket = handSocket(p, state.dribblePhase, p.handSide, true);
            const rc = hoop.rimCenter;
            const dx = rc[0] - socket.x, dz = rc[2] - socket.z;
            const dl = Math.sqrt(dx * dx + dz * dz);
            if (dl > 1e-6) {
              // --- contest (D-22): defender proximity × front alignment → launch-speed error ---
              const defender = state.players[1 - i];
              const ddx = defender.x - p.x, ddz = defender.z - p.z;
              const dDist = Math.sqrt(ddx * ddx + ddz * ddz);
              let contestErr = 0;
              if (dDist < CONTEST.radius) {
                const ux = dDist > 1e-9 ? ddx / dDist : dx / dl, uz = dDist > 1e-9 ? ddz / dDist : dz / dl;         // toward defender
                const front = (dx / dl) * ux + (dz / dl) * uz;    // defender between → hoop side
                if (front > CONTEST.frontConeDot) {
                  contestErr = CONTEST.maxSpeedErr * (1 - dDist / CONTEST.radius) * Math.min(1, front);
                }
              }
              // --- contextual finish detection (MASTER_PLAN D.3) ---
              const hSpeed = Math.sqrt(p.vx * p.vx + p.vz * p.vz);
              const driveDot = hSpeed > 1e-6 ? ((p.vx / hSpeed) * (dx / dl) + (p.vz / hSpeed) * (dz / dl)) : 0;
              const beatenDd = Math.sqrt((p.x - defender.x) ** 2 + (p.z - defender.z) ** 2);
              const defenderBehind = (dx / dl) * ((defender.x - p.x) / (beatenDd || 1)) + (dz / dl) * ((defender.z - p.z) / (beatenDd || 1)) < -0.2;
              const isDunk = dl < FINISH.dunkDist && input.sprint && hSpeed > FINISH.dunkApproach
                && defenderBehind && beatenDd > FINISH.dunkDefenderBeaten;
              const isLayup = !isDunk && dl < FINISH.layupDist && hSpeed > 0.6 && driveDot > FINISH.layupDriveDot;
              match.shotStyle = isDunk ? 'dunk' : isLayup ? 'layup' : 'jump';
              state.ball.x = socket.x; state.ball.y = socket.y; state.ball.z = socket.z;
              if (isDunk) {
                // The 2D foundation has no dunk animation/hand path. Launch from the actual
                // hand using the existing close-range arc instead of teleporting past a defender.
                const sol = solveLaunch(hoop, socket.x, socket.y, socket.z, dx, dz, dl, FINISH.layupArc2Sin, FINISH.layupArc2Cos);
                const launch = erroredLaunch(sol.idealSpeed, dx, dz, dl, p.charge, contestErr, FINISH.layupArc2Sin, FINISH.layupArc2Cos);
                state.ball.vx = launch.vx; state.ball.vy = launch.vy; state.ball.vz = launch.vz;
                applyShotSpin(state.ball);
              } else if (isLayup) {
                let aS: number = FINISH.layupArcSin, aC: number = FINISH.layupArcCos;
                let sol = solveLaunch(hoop, socket.x, socket.y, socket.z, dx, dz, dl, aS, aC);
                if (!sol.found) { // sub-1.3 m: 65° has no descending crossing — steepen to 78°
                  aS = FINISH.layupArc2Sin; aC = FINISH.layupArc2Cos;
                  sol = solveLaunch(hoop, socket.x, socket.y, socket.z, dx, dz, dl, aS, aC);
                }
                const launch = erroredLaunch(sol.idealSpeed, dx, dz, dl, p.charge, contestErr, aS, aC);
                state.ball.vx = launch.vx; state.ball.vy = launch.vy; state.ball.vz = launch.vz;
                applyShotSpin(state.ball);
              } else {
                const sol = solveLaunch(hoop, socket.x, socket.y, socket.z, dx, dz, dl);
                const launch = erroredLaunch(sol.idealSpeed, dx, dz, dl, p.charge, contestErr);
                state.ball.vx = launch.vx; state.ball.vy = launch.vy; state.ball.vz = launch.vz;
                applyShotSpin(state.ball);
              }
              state.possession = { kind: 'SHOT', shooter: i };
              match.shotReleaseTick = state.tick;
              match.shotReleaseDist = dl;
              match.shotReleaseX = socket.x;
              match.shotReleaseZ = socket.z;
            }
            p.charging = false;
            p.charge = 0;
            p.releaseCooldownT = SHOOT.releaseCooldown;
          }
        }
      }

      // 5. ball physics (FREE/SHOT)
      const stats = { bounces: 0, byShape: {} as Record<string, number> };
      const prevBallY = state.ball.y;
      if (state.possession.kind !== 'HELD') {
        stats.bounces = stepBall(state.ball, dt, hoop, stats);
      }

      // 6. score / rim-out detection (SHOT): downward crossing of the rim plane
      if (state.possession.kind === 'SHOT') {
        const rc = hoop.rimCenter;
        const crossedDown = prevBallY > rc[1] && state.ball.y <= rc[1] && state.ball.vy < 0;
        if (crossedDown && state.ball.y > rc[1] - 0.6) {
          const dx = state.ball.x - rc[0], dz = state.ball.z - rc[2];
          const radial = Math.sqrt(dx * dx + dz * dz);
          if (radial < SHOOT.makeRadial) { // shared with solveLaunch probe — margins must match
            const points = match.shotReleaseDist > 6.75 + 0.06 ? 3 : 2;
            const shooter = state.possession.shooter;
            state.score[shooter] += points;
            if (ev.type === 'none') ev = { type: 'score', player: shooter, points: points as 2 | 3 };
            void isThreePointer;
            state.possession = { kind: 'FREE' };
            // ball falls through net; pickup cooldown so the shooter doesn't instantly re-grab
            for (const pl of state.players) pl.releaseCooldownT = Math.max(pl.releaseCooldownT, 0.15);
          }
        }
        // rim-out / brick: SHOT ball touches the floor without scoring → miss confirmed
        if (state.possession.kind === 'SHOT' && stats.byShape['floor'] > 0) {
          if (ev.type === 'none') ev = { type: 'rimout', player: state.possession.shooter };
          state.possession = { kind: 'FREE' };
        }
        // shots that fly far out of bounds → FREE (rebound chase)
        const hw = 15 / 2 + 3, hd = 11 / 2 + 3;
        if (Math.abs(state.ball.x) > hw || Math.abs(state.ball.z) > hd) state.possession = { kind: 'FREE' };
      }

      // 7. defense resolution vs REAL ball position — reach checks optionally rewound
      // (lag comp: the defender's view of the world at RTT/2 ago, bounded by the ring)
      let rewind: RewindView | undefined;
      if (lag) {
        rewind = {};
        for (const iStr of Object.keys(lag)) {
          const i = Number(iStr);
          const t = Math.max(0, Math.min(40, Math.round(lag[i])));
          if (t > 0) rewind[i] = match.rewind(t)[i];
        }
      }
      ev = resolveDefense(state, ev, match.shotReleaseTick, rewind);

      // bounce event (any meaningful contact)
      if (ev.type === 'none' && stats.bounces > 0) ev = { type: 'bounce' };
      state.event = ev;
      // lag-comp history capture (post-step positions = what a peer at this tick sees)
      const h = hist[histHead];
      h[0] = state.players[0].x; h[1] = state.players[0].z; h[2] = state.players[0].fx; h[3] = state.players[0].fz;
      h[4] = state.players[1].x; h[5] = state.players[1].z; h[6] = state.players[1].fx; h[7] = state.players[1].fz;
      h[8] = state.ball.x; h[9] = state.ball.y; h[10] = state.ball.z;
      histHead = (histHead + 1) % HISTORY;
      return ev;
    },

    rewind(ticks: number): RewindView {
      const t = Math.max(0, Math.min(HISTORY, Math.round(ticks)));
      // capture is POST-step with post-increment head → newest capture is head-1
      const idx = (histHead - 1 - t + HISTORY * 2) % HISTORY;
      const h = hist[idx];
      const view: RewindView = {};
      for (let i = 0; i < state.players.length; i++) {
        const o = i === 0 ? 1 : 0;
        view[i] = {
          oppX: h[o * 4], oppZ: h[o * 4 + 1], oppFx: h[o * 4 + 2], oppFz: h[o * 4 + 3],
          ballX: h[8], ballY: h[9], ballZ: h[10],
        };
      }
      return view;
    },
    hash(): string {
      const h = new StateHash();
      const s = state;
      h.u(s.tick);
      h.f(s.ball.x).f(s.ball.y).f(s.ball.z).f(s.ball.vx).f(s.ball.vy).f(s.ball.vz);
      h.f(s.ball.wx).f(s.ball.wy).f(s.ball.wz);
      for (const p of s.players) {
        h.f(p.x).f(p.y).f(p.z).f(p.vx).f(p.vz).f(p.fx).f(p.fz).f(p.locomotion);
        h.u(p.handSide === 1 ? 1 : 0);
        h.f(p.charge);
        h.u(p.charging ? 1 : 0);
        h.f(p.stealActiveT).f(p.stealCooldownT).f(p.blockActiveT).f(p.blockCooldownT);
        h.f(p.crossoverT).f(p.fakeT).f(p.stepBackCooldownT).f(p.releaseCooldownT);
        h.f(p.lungeVx).f(p.lungeVz);
      }
      h.u(s.possession.kind === 'FREE' ? 0 : s.possession.kind === 'HELD' ? 1 + s.possession.player * 8 : 2 + s.possession.shooter * 8);
      h.u(s.score[0]).u(s.score[1]);
      h.f(s.dribblePhase);
      return h.hex();
    },
  };
  return match;
}

export { chargeErrorSeconds };
