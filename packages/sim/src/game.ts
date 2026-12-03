/**
 * packages/sim/game.ts — Phase-4 composition root: Match (physics/rules of play) + MatchFlow
 * (match flow FSM, clocks, stats) + AI controllers → `createGame`. One `step(humanInput)`
 * advances one deterministic 120 Hz tick of the FULL 1v1 experience; everything derives from
 * the quantized input stream, so bot matches are replay-stable (DDG1 recording below).
 */

import { DEFAULT_HOOP, type SimEvent } from './state';
import { createMatch, type Match } from './match';
import { MatchFlow, checkSpots, type FlowState, type PlayerStats } from './rules';
import { createAI, type AIController, type DifficultyName } from './ai';
import { ReplayRecorder, loadReplay } from './replay';
import type { PlayerInput } from './player';

export interface GameConfig {
  difficulty: DifficultyName;
  seed: number;
  /** which slot the human controls; null = bot-vs-bot (both AI); 'both' = no AI (net rooms) */
  humanSlot: 0 | 1 | 'both' | null;
  /** e2e/debug overrides of D-8 match length (ADJUSTABLE; documented in SPEC_GAMEPLAY) */
  quick?: { targetScore?: number; matchCapS?: number };
}

export interface Game {
  readonly match: Match;
  readonly flow: MatchFlow;
  readonly flowState: FlowState;
  readonly ai: Array<AIController | null>;
  readonly stats: [PlayerStats, PlayerStats];
  /** advance one tick; human input supplies the human slot (neutral if absent) */
  step(humanInput?: PlayerInput | [PlayerInput, PlayerInput]): SimEvent;
  /** explicit two-seat input (net rooms): advances one tick with exactly these inputs */
  stepInputs(inputs: [PlayerInput, PlayerInput], lag?: Parameters<Match['step']>[1]): SimEvent;
  /** flow-aware hash (match state + flow + stats) — replay-stable */
  hash(): string;
  start(): boolean;
  rematch(): boolean;
}

export function createGame(config: GameConfig): Game {
  const spots = checkSpots(DEFAULT_HOOP.rimCenter[0]);
  const ballSpawn: [number, number, number] = [spots[0][0] - 0.42, 0.72, spots[0][1]];
  const match = createMatch({ spawns: spots, ballSpawn });
  const flow = new MatchFlow(config.quick);
  const ai: Array<AIController | null> = [null, null];
  if (config.humanSlot === null) {
    ai[0] = createAI(config.difficulty, config.seed, 0);
    ai[1] = createAI(config.difficulty, (config.seed ^ 0x9e3779b9) >>> 0, 1);
  } else if (config.humanSlot === 'both') {
    // no AI: both seats fed externally (authoritative net rooms, GameRecorder replays)
  } else {
    ai[1 - config.humanSlot] = createAI(config.difficulty, config.seed, 1 - config.humanSlot);
  }
  const rimX = match.hoop.rimCenter[0];
  const humanSlotArr: [0 | 1 | 2, 0 | 1 | 2] = config.humanSlot === 'both' ? [1, 2] : [config.humanSlot === 0 ? 1 : 0, config.humanSlot === 1 ? 2 : 0];

  // preallocated neutral input for missing human data (GC-free tick path)
  const neutral: PlayerInput = { mx: 0, mz: 0, sprint: false, shootHeld: false, shootRelease: false, crossover: false, fake: false, stepBack: false, steal: false, block: false };
  const ins: PlayerInput[] = [
    { mx: 0, mz: 0, sprint: false, shootHeld: false, shootRelease: false, crossover: false, fake: false, stepBack: false, steal: false, block: false },
    { mx: 0, mz: 0, sprint: false, shootHeld: false, shootRelease: false, crossover: false, fake: false, stepBack: false, steal: false, block: false },
  ];

  const game: Game = {
    match,
    flow,
    flowState: flow.flow,
    ai,
    stats: flow.stats,
    step(humanInput?: PlayerInput): SimEvent {
      // slot inputs: human fills its slot; AI fills theirs; both AI when humanSlot null
      for (let i = 0; i < 2; i++) {
        const ctl = ai[i];
        if (ctl) {
          ctl.step(match.state, flow.flow, rimX);
          ins[i] = ctl.input;
        } else if (humanSlotArr[i] && humanInput) {
          const tup = humanInput as unknown as [PlayerInput, PlayerInput];
          // pair input feeds slots by position; a single object drives the FIRST human slot
          ins[i] = Array.isArray(tup)
            ? (tup[humanSlotArr[i]! - 1] ?? neutral)
            : (humanSlotArr[i] === 1 ? humanInput : neutral);
        } else if (config.humanSlot === i && humanInput) {
          ins[i] = humanInput;
        } else {
          ins[i] = neutral;
        }
      }
      flow.preStep(match, ins);
      const ev = match.step(ins);
      flow.postStep(match, ev);
      return ev;
    },
    /** explicit two-seat input (net rooms): advances one tick with exactly these inputs */
    stepInputs(inputs: [PlayerInput, PlayerInput], lag?: Parameters<Match['step']>[1]): SimEvent {
      flow.preStep(match, inputs);
      const ev = match.step(inputs, lag);
      flow.postStep(match, ev);
      return ev;
    },
    hash(): string {
      // match state hash + flow digest (phase, clocks quantized, score, stats keys)
      const f = flow.flow;
      const bytes = new Uint8Array(8 * 4 + 4);
      const dv = new DataView(bytes.buffer);
      dv.setUint32(0, Math.round(f.matchClock * 1000), true);
      dv.setUint32(4, Math.round(f.shotClock * 1000), true);
      dv.setUint32(8, f.attacker, true);
      dv.setUint32(12, f.illegalTransitions, true);
      dv.setUint32(16, match.state.score[0], true);
      dv.setUint32(20, match.state.score[1], true);
      dv.setUint32(24, flow.stats[0].fga * 7919 + flow.stats[1].fga * 104729 + flow.stats[0].stl * 31 + flow.stats[1].stl * 37);
      dv.setUint32(28, match.state.tick);
      const phase = ['intro', 'countdown', 'play', 'beat', 'results'].indexOf(f.phase);
      bytes[32] = phase;
      const mh = match.hash();
      // fold match hash chars + flow bytes through FNV
      let acc = 0x811c9dc5;
      const fold = (n: number) => { acc = Math.imul(acc ^ (n & 0xff), 0x01000193) >>> 0; acc = Math.imul(acc ^ ((n >>> 8) & 0xff), 0x01000193) >>> 0; };
      for (let i = 0; i < bytes.length; i++) fold(bytes[i]);
      for (let i = 0; i < mh.length; i++) fold(mh.charCodeAt(i));
      fold(phase + 0x5e);
      return (acc >>> 0).toString(16).padStart(8, '0');
    },
    start(): boolean { return flow.start(); },
    rematch(): boolean { return flow.rematch(match); },
  };
  return game;
}

// ---------------------------------------------------------------------------
// DDG1 game recording: header (game config) + DDRL match replay blob. Playback =
// createGame(header) + step per recorded frame → identical game hash.
// ---------------------------------------------------------------------------

const GAME_MAGIC = 0x31474444; // 'DDG1' LE

export class GameRecorder {
  private recorder = new ReplayRecorder();
  private cfg: GameConfig | null = null;
  ticks = 0;

  begin(config: GameConfig): void {
    this.cfg = config;
    this.ticks = 0;
    const spots = checkSpots(DEFAULT_HOOP.rimCenter[0]);
    const ballSpawn: [number, number, number] = [spots[0][0] - 0.42, 0.72, spots[0][1]];
    this.recorder.begin({ spawns: spots, ballSpawn });
  }

  record(inputs: PlayerInput[]): void {
    if (!this.cfg) throw new Error('recorder not begun');
    this.recorder.record(inputs);
    this.ticks++;
  }

  serialize(finalHash: string): Uint8Array {
    if (!this.cfg) throw new Error('recorder not begun');
    const blob = this.recorder.serialize(finalHash);
    const out = new Uint8Array(4 + 2 + 1 + 1 + 4 + 2 + 2 + blob.length);
    const dv = new DataView(out.buffer);
    let o = 0;
    dv.setUint32(o, GAME_MAGIC, true); o += 4;
    dv.setUint16(o, 1, true); o += 2;
    const diffs: DifficultyName[] = ['rookie', 'pro', 'allstar', 'legend'];
    dv.setUint8(o, diffs.indexOf(this.cfg.difficulty)); o += 1;
    const slotByte = this.cfg.humanSlot === null ? 2 : this.cfg.humanSlot === 'both' ? 3 : this.cfg.humanSlot;
    dv.setUint8(o, slotByte); o += 1;
    dv.setUint32(o, this.cfg.seed, true); o += 4;
    dv.setUint16(o, this.cfg.quick?.targetScore ?? 0, true); o += 2;
    dv.setUint16(o, this.cfg.quick?.matchCapS ?? 0, true); o += 2;
    out.set(blob, o);
    return out;
  }
}

export function loadGameReplay(bytes: Uint8Array): { game: Game; recordedHash: string; frames: PlayerInput[][] } {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let o = 0;
  const magic = dv.getUint32(o, true); o += 4;
  if (magic !== GAME_MAGIC) throw new Error(`not a DD game replay (magic 0x${magic.toString(16)})`);
  const version = dv.getUint16(o, true); o += 2;
  if (version !== 1) throw new Error(`game replay version ${version} unsupported`);
  const diffs: DifficultyName[] = ['rookie', 'pro', 'allstar', 'legend'];
  const difficulty = diffs[dv.getUint8(o)]; o += 1;
  const slotRaw = dv.getUint8(o); o += 1;
  const humanSlot: 0 | 1 | 'both' | null = slotRaw === 2 ? null : slotRaw === 3 ? 'both' : (slotRaw as 0 | 1);
  const seed = dv.getUint32(o, true); o += 4;
  const targetScore = dv.getUint16(o, true); o += 2;
  const matchCapS = dv.getUint16(o, true); o += 2;
  const quick = targetScore > 0 || matchCapS > 0 ? { targetScore: targetScore || undefined, matchCapS: matchCapS || undefined } : undefined;
  const inner = bytes.subarray(o);
  const { recordedHash, frames } = loadReplay(inner);
  const game = createGame({ difficulty, seed, humanSlot, quick });
  game.start();
  // record EVERY tick (countdown included) → replay EVERY frame: total step counts are
  // identical by construction, so AI ring/memory and phase boundaries stay in exact sync.
  // Pre-play inputs are harmless: preStep neutralizes them exactly as in the original run.
  const slot = humanSlot === 'both' ? null : humanSlot ?? 0;
  if (slot === null) {
    for (const f of frames) game.stepInputs([f[0], f[1]]);
  } else {
    for (const f of frames) game.step(f[slot]);
  }
  return { game, recordedHash, frames };
}
