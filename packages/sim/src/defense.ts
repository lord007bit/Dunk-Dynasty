/**
 * packages/sim/defense.ts — StealModel + BlockModel (PHASE_PLAN P3): windows wired to the
 * REAL ball position (skill contract). Deterministic; cooldowns enforced by timers in state.
 */

import { COURT, DEFENSE, PLAYER } from './constants';
import type { MatchState, SimEvent } from './state';

/** horizontal+vertical distance from a player's reach anchor to the ball.
 *  Blockers get a JUMP-RISE anchor: the hand climbs toward ~1.77 m apex over the 0.24 s
 *  active window (pre-jumped timing reaches the 1.94 m release pocket; a block that starts
 *  at release cannot — late jumps legitimately miss). Steals keep the 1.0 m chest anchor. */
function reachDist(p: { x: number; z: number; blockActiveT: number }, ball: { x: number; y: number; z: number }, jumping: boolean): number {
  const dx = ball.x - p.x, dz = ball.z - p.z;
  const anchorY = jumping ? 1.0 + Math.min((DEFENSE.blockActive - p.blockActiveT) * 3.2, 0.77) : 1.0;
  return Math.sqrt(dx * dx + dz * dz + (ball.y - anchorY) * (ball.y - anchorY));
}

/** attempt steal: opens the window; success resolved while the window is open (below) */
export function trySteal(state: MatchState, defender: number, dt: number): void {
  const p = state.players[defender];
  if (p.stealCooldownT > 0 || p.stealActiveT > 0) return;
  p.stealActiveT = DEFENSE.stealActive;
  p.stealCooldownT = DEFENSE.stealCooldown + DEFENSE.stealActive;
  // lunge toward the ball (burst along facing)
  p.lungeVx = p.fx * DEFENSE.stealLunge;
  p.lungeVz = p.fz * DEFENSE.stealLunge;
  void dt;
}

/** attempt block: opens the window; resolution while open (below) */
export function tryBlock(state: MatchState, blocker: number): void {
  const p = state.players[blocker];
  if (p.blockCooldownT > 0 || p.blockActiveT > 0) return;
  p.blockActiveT = DEFENSE.blockActive;
  p.blockCooldownT = DEFENSE.blockCooldown + DEFENSE.blockActive;
}

/**
 * resolve open steal/block windows against the CURRENT ball position (called after ball
 * movement each tick so windows interact with the real ball location).
 */
/** lag-compensation rewind view (G.1: judge steal/block against what the DEFENDER saw).
 *  Per acting defender: the OTHER player + ball positions as they were `ticks` ago;
 *  the defender's own position stays LIVE (their movement/lunge already happened). */
export interface RewindView {
  /** defender slot → { holder/opponent position + ball position at the rewound tick } */
  [defender: number]: { oppX: number; oppZ: number; oppFx: number; oppFz: number; ballX: number; ballY: number; ballZ: number };
}

export function resolveDefense(state: MatchState, ev: SimEvent, releaseTick: number, rewind?: RewindView): SimEvent {
  for (let i = 0; i < state.players.length; i++) {
    const p = state.players[i];

    // --- steal ---
    if (p.stealActiveT > 0) {
      if (state.possession.kind === 'HELD' && state.possession.player !== i) {
        const holder = state.players[state.possession.player];
        // lag comp: reach check against the holder/ball the defender SAW (rewound), while
        // the defender's own position is live — outcome applies to the live state
        const rw = rewind?.[i];
        const seenBall = rw ? { x: rw.ballX, y: rw.ballY, z: rw.ballZ } : state.ball;
        if (reachDist(p, seenBall, false) < PLAYER.handReach && holder.releaseCooldownT <= 0) {
          const from = state.possession.player;
          state.possession = { kind: 'HELD', player: i };
          state.dribblePhase = 0.5;
          holder.charging = false; holder.charge = 0;
          holder.releaseCooldownT = DEFENSE.stealCooldown;
          // knock the ball into the new holder's dribble (small deterministic impulse)
          state.ball.vx *= 0.3; state.ball.vz *= 0.3; state.ball.vy = Math.min(state.ball.vy, 0);
          if (ev.type === 'none') ev = { type: 'steal', from, to: i };
          p.stealActiveT = 0;
        }
      } else if (state.possession.kind === 'FREE') {
        // steal window can also scoop a loose ball (pickup rules apply in possession step)
        const rwFree = rewind?.[i];
        const seenFree = rwFree ? { x: rwFree.ballX, y: rwFree.ballY, z: rwFree.ballZ } : state.ball;
        if (reachDist(p, seenFree, false) < PLAYER.handReach * 0.9 && seenFree.y < 1.3) {
          state.possession = { kind: 'HELD', player: i };
          state.dribblePhase = 0.5;
          if (ev.type === 'none') ev = { type: 'steal', from: -1, to: i };
          p.stealActiveT = 0;
        }
      }
    }

    // --- block: only against a SHOT within the early window ---
    if (p.blockActiveT > 0 && state.possession.kind === 'SHOT') {
      const shotAge = state.tick - releaseTick;
      if (shotAge * (1 / 120) <= DEFENSE.blockWinEarlyS) {
        if (reachDist(p, state.ball, true) < PLAYER.handReach * 0.85) {
          // deflect: damp + push along the blocker's facing (deterministic)
          state.ball.vx *= 0.45; state.ball.vy = Math.max(state.ball.vy * 0.35, 0.8);
          state.ball.vz *= 0.45;
          state.ball.vx += (state.ball.x - p.x) * 2.2 + p.fx * DEFENSE.blockDeflect * 0.4;
          state.ball.vz += (state.ball.z - p.z) * 2.2 + p.fz * DEFENSE.blockDeflect * 0.4;
          const shooter = state.possession.shooter;
          state.possession = { kind: 'FREE' };
          if (ev.type === 'none') ev = { type: 'block', by: i, shooter };
          p.blockActiveT = 0;
        }
      }
    }
  }
  return ev;
}

/** helper: distance from shooter to rim at release (for 2 vs 3 points) */
export function isThreePointer(x: number, z: number, rim: [number, number, number]): boolean {
  const dx = x - rim[0], dz = z - rim[2];
  return Math.sqrt(dx * dx + dz * dz) > 6.75 + COURT.ballRadius * 0.5;
}
