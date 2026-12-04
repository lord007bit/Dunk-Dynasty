/**
 * packages/sim/rules.ts — Phase-4 gameplay rules (MASTER_PLAN D.8): possession FSM + match
 * flow (intro→countdown→play→beat→results→rematch), 15 s shot clock, OOB/turnover swaps,
 * result beats, check-ball resets, and match statistics capture.
 *
 * Determinism: the flow derives ENTIRELY from match events + clocks — replays record inputs
 * only and reproduce flow bit-identically (game-level hash covers flow + stats).
 * Transitions are table-validated; illegal edges are counted, never applied (soak evidence).
 */

import { COURT, RULES, TICK } from './constants';
import type { Match } from './match';
import type { SimEvent } from './state';

export type FlowPhase = 'intro' | 'countdown' | 'play' | 'beat' | 'results';

export interface BeatInfo {
  kind: 'score' | 'shotclock' | 'oob' | 'cap' | 'target' | 'suddendeath';
  text: string;
  byPlayer: number;
  points: number;
}

export interface FlowState {
  phase: FlowPhase;
  /** seconds remaining in the current countdown/beat phase */
  phaseT: number;
  /** seconds of play remaining (D-8 3:00 cap) */
  matchClock: number;
  /** seconds left on the shot clock for the current possession */
  shotClock: number;
  /** possession player index (attacker) */
  attacker: number;
  /** cap reached with a tie → next basket wins (D-8 sudden death) */
  suddenDeath: boolean;
  winner: number | null;
  beat: BeatInfo | null;
  illegalTransitions: number;
  /** total possessions started (stats) */
  possessions: number;
}

export interface PlayerStats {
  fgm: number; fga: number; tpm: number; tpa: number;
  stl: number; blk: number; tov: number; violations: number; rebs: number;
  layups: number; dunks: number; possessionsWon: number;
}

export function emptyStats(): PlayerStats {
  return { fgm: 0, fga: 0, tpm: 0, tpa: 0, stl: 0, blk: 0, tov: 0, violations: 0, rebs: 0, layups: 0, dunks: 0, possessionsWon: 0 };
}

/** FSM transition table (unit-tested exhaustively; soak asserts zero illegal edges) */
export const LEGAL_TRANSITIONS: Record<FlowPhase, FlowPhase[]> = {
  intro: ['countdown'],
  countdown: ['play'],
  play: ['beat', 'results'],
  beat: ['play'],
  results: ['countdown'],
};

/** check-ball spots from the hoop (single source for createGame spawns AND resets) */
export function checkSpots(hoopRimX: number): Array<[number, number, [number, number]]> {
  const ax = hoopRimX + RULES.checkAttackerDist;
  const dx = hoopRimX + RULES.checkAttackerDist - RULES.checkDefenderGap;
  return [
    [ax, 0, [-1, 0]],  // attacker faces the hoop
    [dx, 0, [1, 0]],   // defender faces the attacker
  ];
}

export class MatchFlow {
  readonly flow: FlowState;
  readonly stats: [PlayerStats, PlayerStats] = [emptyStats(), emptyStats()];
  lastEvent: SimEvent = { type: 'none' };
  private observedHeld = -1;
  private pendingRebound = false;
  private quickTarget: number;
  private quickCap: number;

  constructor(overrides?: { targetScore?: number; matchCapS?: number }) {
    this.quickTarget = overrides?.targetScore ?? RULES.targetScore;
    this.quickCap = overrides?.matchCapS ?? RULES.matchCapS;
    this.flow = {
      phase: 'intro',
      phaseT: RULES.countdownS,
      matchClock: this.quickCap,
      shotClock: RULES.shotClockS,
      attacker: 0,
      suddenDeath: false,
      winner: null,
      beat: null,
      illegalTransitions: 0,
      possessions: 0,
    };
  }

  /** FSM transition — validates against the table, counts illegal edges (never applies them) */
  transition(next: FlowPhase): boolean {
    const cur = this.flow.phase;
    if (!LEGAL_TRANSITIONS[cur].includes(next)) {
      this.flow.illegalTransitions++;
      return false;
    }
    this.flow.phase = next;
    if (next === 'countdown') this.flow.phaseT = RULES.countdownS;
    else if (next === 'beat') this.flow.phaseT = RULES.beatS;
    else this.flow.phaseT = 0;
    if (next === 'play') this.flow.beat = null;
    return true;
  }

  /** check-ball reset: teleport to spots, hand the ball to `attacker`, fresh clocks */
  applyCheck(match: Match, attacker: number): void {
    const spots = checkSpots(match.hoop.rimCenter[0]);
    const s = match.state;
    for (let i = 0; i < s.players.length; i++) {
      const p = s.players[i];
      p.x = spots[i][0]; p.z = spots[i][1];
      p.fx = spots[i][2][0]; p.fz = spots[i][2][1];
      p.vx = 0; p.vz = 0; p.lungeVx = 0; p.lungeVz = 0;
      p.charging = false; p.charge = 0;
      p.stealActiveT = 0; p.stealCooldownT = 0; p.blockActiveT = 0; p.blockCooldownT = 0;
      p.crossoverT = 0; p.fakeT = 0; p.stepBackCooldownT = 0; p.releaseCooldownT = 0;
      p.handSide = 1;
    }
    const a = s.players[attacker];
    s.ball.x = a.x + a.fx * 0.42; s.ball.z = a.z + a.fz * 0.42; s.ball.y = 0.72;
    s.ball.vx = 0; s.ball.vy = 0; s.ball.vz = 0;
    s.dribblePhase = 0.5;
    s.possession = { kind: 'HELD', player: attacker };
    match.shotReleaseTick = -1;
    match.shotReleaseDist = 0;
    match.shotReleaseX = 0;
    match.shotReleaseZ = 0;
    match.shotStyle = 'jump';
    this.flow.attacker = attacker;
    this.flow.shotClock = RULES.shotClockS;
    this.observedHeld = attacker;
    this.pendingRebound = false;
  }

  /** BEFORE match.step: phase timers + input neutralization outside play (mutates in place) */
  preStep(match: Match, inputs: Array<{ mx: number; mz: number; sprint: boolean; shootHeld: boolean; shootRelease: boolean; crossover: boolean; fake: boolean; stepBack: boolean; steal: boolean; block: boolean }>): void {
    const f = this.flow;
    if (f.phase === 'countdown') {
      f.phaseT -= TICK.dt;
      if (f.phaseT <= 0) this.transition('play');
    } else if (f.phase === 'beat') {
      f.phaseT -= TICK.dt;
      if (f.phaseT <= 0) this.transition('play');
    }
    if (f.phase !== 'play') {
      for (const inp of inputs) {
        inp.mx = 0; inp.mz = 0; inp.sprint = false; inp.shootHeld = false; inp.shootRelease = false;
        inp.crossover = false; inp.fake = false; inp.stepBack = false; inp.steal = false; inp.block = false;
      }
    }
  }

  /** AFTER match.step: event consumption → stats, clocks, whistle transitions */
  postStep(match: Match, ev: SimEvent): void {
    const f = this.flow;
    this.lastEvent = ev;
    const s = match.state;

    // stats: possession/player tracking (runs in all phases so pickups during beats resolve)
    const heldPlayer = s.possession.kind === 'HELD' ? s.possession.player : -1;
    if (heldPlayer >= 0 && (heldPlayer !== this.observedHeld || this.pendingRebound)) {
      // new possession assignment (pickup, steal, or check reset)
      if (this.pendingRebound) {
        this.stats[heldPlayer].rebs++;
        this.pendingRebound = false;
      }
      if (f.phase === 'play' && this.observedHeld !== heldPlayer && this.observedHeld !== -1 || f.phase === 'play') {
        // possessionsWon credited on any live possession change in play
        if (this.observedHeld !== heldPlayer) this.stats[heldPlayer].possessionsWon++;
      }
      this.observedHeld = heldPlayer;
      if (f.phase === 'play' && s.possession.kind === 'HELD') {
        // shot clock resets whenever a new player secures the ball (adjustable; SPEC_GAMEPLAY)
        f.shotClock = RULES.shotClockS;
        f.attacker = heldPlayer;
      }
    }

    if (f.phase !== 'play') return;

    // --- shot attempt bookkeeping (release detected by SHOT possession start) ---
    if (s.possession.kind === 'SHOT' && match.shotReleaseTick === s.tick) {
      const st = this.stats[s.possession.shooter];
      st.fga++;
      const three = match.shotReleaseDist > 6.75 + 0.06;
      if (three) st.tpa++;
      if (match.shotStyle === 'layup') st.layups++;
      if (match.shotStyle === 'dunk') st.dunks++;
    }

    // --- clocks ---
    if (!(s.possession.kind === 'SHOT')) {
      f.shotClock -= TICK.dt;
      if (f.shotClock <= 0) {
        // shot-clock violation → turnover swap (D-8). Fires on HELD (bricks the possession)
        // AND on FREE (rebound deadlock guard: the clock never runs unbounded negative).
        this.stats[f.attacker].violations++;
        this.stats[f.attacker].tov++;
        const newAtt = 1 - f.attacker;
        this.stats[newAtt].possessionsWon++;
        this.applyCheck(match, newAtt);
        this.transition('beat');
        this.flow.beat = { kind: 'shotclock', text: 'SHOT CLOCK VIOLATION', byPlayer: newAtt, points: 0 };
        return;
      }
    }
    f.matchClock -= TICK.dt;

    // --- event consumption ---
    if (ev.type === 'score') {
      this.stats[ev.player].fgm++;
      if (ev.points === 3) this.stats[ev.player].tpm++;
      // immediate checkball to the conceding player (D-8: score → swap)
      const newAtt = 1 - ev.player;
      const winByTarget = s.score[ev.player] >= this.quickTarget;
      if (winByTarget || f.suddenDeath) {
        f.winner = ev.player;
        this.applyCheck(match, newAtt);
        this.transition('results');
        return;
      }
      if (f.matchClock <= 0) {
        // cap hit during the same tick as a score — decided by score
        f.winner = s.score[0] === s.score[1] ? ev.player : (s.score[0] > s.score[1] ? 0 : 1);
        this.applyCheck(match, newAtt);
        this.transition('results');
        return;
      }
      this.stats[newAtt].possessionsWon++;
      this.stats[f.attacker].tov++;
      this.applyCheck(match, newAtt);
      this.transition('beat');
      this.flow.beat = { kind: 'score', text: `+${ev.points} P${ev.player + 1}`, byPlayer: ev.player, points: ev.points };
      return;
    }
    if (ev.type === 'steal') {
      this.stats[ev.to].stl++;
      this.stats[ev.from >= 0 ? ev.from : f.attacker].tov++;
      f.attacker = ev.to;
      f.shotClock = RULES.shotClockS;
      // no stoppage (D-8: steal=swap, play continues)
      return;
    }
    if (ev.type === 'block') {
      this.stats[ev.by].blk++;
      this.pendingRebound = true;
      return;
    }
    if (ev.type === 'rimout') {
      this.pendingRebound = true;
      return;
    }

    // --- OOB whistle (court slab + margin) → turnover swap (D-8) ---
    const bx = s.ball.x, bz = s.ball.z;
    if (Math.abs(bx) > COURT.courtW / 2 + RULES.oobMargin || Math.abs(bz) > COURT.courtD / 2 + RULES.oobMargin) {
      this.stats[f.attacker].tov++;
      const newAtt = 1 - f.attacker;
      this.stats[newAtt].possessionsWon++;
      this.applyCheck(match, newAtt);
      this.transition('beat');
      this.flow.beat = { kind: 'oob', text: 'OUT OF BOUNDS', byPlayer: newAtt, points: 0 };
      return;
    }

    // --- cap / sudden death ---
    if (f.matchClock <= 0 && !f.suddenDeath) {
      if (s.score[0] === s.score[1]) {
        f.suddenDeath = true; // play continues — next basket wins (D-8)
        this.transition('beat');
        this.flow.beat = { kind: 'suddendeath', text: 'SUDDEN DEATH — NEXT BASKET WINS', byPlayer: -1, points: 0 };
      } else {
        f.winner = s.score[0] > s.score[1] ? 0 : 1;
        this.transition('results');
      }
    }
  }

  /** start: intro → countdown (legal: intro→countdown) */
  start(): boolean { return this.transition('countdown'); }

  /** results → countdown (rematch): resets clocks, score, stats; P0 checks the ball */
  rematch(match: Match): boolean {
    if (!this.transition('countdown')) return false;
    this.flow.matchClock = this.quickCap;
    this.flow.suddenDeath = false;
    this.flow.winner = null;
    this.flow.possessions = 0;
    this.flow.beat = null;
    match.state.score[0] = 0; match.state.score[1] = 0;
    this.stats[0] = emptyStats(); this.stats[1] = emptyStats();
    this.applyCheck(match, 0);
    return true;
  }
}

/** the 5 Shooting-Race rack spots: 0/45/90/135/180° around the rim at 4.5 m (P5, SPEC_NETCODE) */
export function RACE_SPOTS(rimX: number): Array<{ x: number; z: number; angleDeg: number }> {
  const out: Array<{ x: number; z: number; angleDeg: number }> = [];
  for (const deg of [0, 45, 90, 135, 180]) {
    const a = (deg * Math.PI) / 180;
    out.push({ x: rimX + Math.cos(a) * 4.5, z: Math.sin(a) * 4.5, angleDeg: deg });
  }
  return out;
}
