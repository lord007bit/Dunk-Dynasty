/**
 * Phase 4 game-layer tests: FSM transition table (exhaustive), AI config audit
 * (no accuracy fields — MASTER_PLAN D.4), AI difficulty differential (Legend ≥8/10 vs
 * Rookie, seeded), DDG1 replay roundtrip, bot-vs-bot balance bands (small-scale;
 * the 500-match evidence run lives in scripts/g3/balance-probe.mjs).
 */
import { describe, it, expect } from 'vitest';
import {
  createGame,
  createAI,
  GameRecorder,
  loadGameReplay,
  AI_AUDIT_KEYS,
} from '@dd/sim';
import { MatchFlow, LEGAL_TRANSITIONS, checkSpots } from '@dd/sim';
import { AI } from '@dd/sim';
import type { FlowPhase, PlayerInput } from '@dd/sim';
import { NEUTRAL_INPUT } from '@dd/sim';

const TICKS_PER_SEC = 120;

const PHASES: FlowPhase[] = ['intro', 'countdown', 'play', 'beat', 'results'];

describe('P4 FSM: transition table is exhaustive and enforced', () => {
  it('every (from, to) pair is either legal per the table or counted as illegal', () => {
    const CHAINS: Record<FlowPhase, FlowPhase[]> = {
      intro: ['intro'],
      countdown: ['intro', 'countdown'],
      play: ['intro', 'countdown', 'play'],
      beat: ['intro', 'countdown', 'play', 'beat'],
      results: ['intro', 'countdown', 'play', 'results'],
    };
    for (const from of PHASES) {
      for (const to of PHASES) {
        const mf = new MatchFlow();
        for (const step of CHAINS[from]) {
          if (step !== 'intro') expect(mf.transition(step)).toBe(true);
        }
        expect(mf.flow.phase).toBe(from);
        const legal = LEGAL_TRANSITIONS[from].includes(to);
        const before = mf.flow.illegalTransitions;
        const applied = mf.transition(to);
        expect(applied).toBe(legal);
        if (!legal) expect(mf.flow.illegalTransitions).toBe(before + 1);
        else expect(mf.flow.illegalTransitions).toBe(before);
      }
    }
  });

  it('legal table shape: exactly the D-8 loop edges', () => {
    expect(LEGAL_TRANSITIONS.intro).toEqual(['countdown']);
    expect(LEGAL_TRANSITIONS.countdown).toEqual(['play']);
    expect(LEGAL_TRANSITIONS.play).toEqual(['beat', 'results']);
    expect(LEGAL_TRANSITIONS.beat).toEqual(['play']);
    expect(LEGAL_TRANSITIONS.results).toEqual(['countdown']);
  });

  it('preStep neutralizes inputs outside play (no charging during countdown)', () => {
    const game = createGame({ difficulty: 'pro', seed: 42, humanSlot: 0, quick: { targetScore: 11, matchCapS: 30 } });
    game.start(); // intro → countdown
    const hold: PlayerInput = { ...NEUTRAL_INPUT, shootHeld: true };
    for (let t = 0; t < TICKS_PER_SEC * 5 && game.flowState.phase !== 'results'; t++) {
      game.step(hold);
      if (game.flowState.phase === 'play') break;
    }
    // countdown expired into play with the held input never charging a meter
    expect(game.flowState.phase).toBe('play');
    expect(game.match.state.players[0].charging).toBe(false);
    expect(game.match.state.players[0].charge).toBe(0);
  });

  it('checkSpots: attacker check at 6.75 m, defender 5.25 m, facing the hoop', () => {
    const rimX = -3;
    const spots = checkSpots(rimX);
    expect(spots[0][0]).toBeCloseTo(rimX + 6.75, 5);
    expect(spots[1][0]).toBeCloseTo(rimX + 5.25, 5);
    expect(spots[0][2][0]).toBe(-1);
    expect(spots[1][2][0]).toBe(1);
  });
});

describe('P4 AI config audit (D.4: delay + noise + tactics, NEVER accuracy)', () => {
  it('difficulty configs have EXACTLY the audited keys', () => {
    for (const diff of Object.keys(AI) as Array<keyof typeof AI>) {
      expect(Object.keys(AI[diff]).sort()).toEqual([...AI_AUDIT_KEYS].sort());
    }
  });

  it('no accuracy-shaped fields anywhere in the AI tables', () => {
    const banned = ['accuracy', 'acc', 'makeProb', 'scoreChance', 'fgPercent', 'shotChance'];
    const keys = Object.keys(AI).flatMap((d) => Object.keys(AI[d as keyof typeof AI]));
    for (const b of banned) expect(keys).not.toContain(b);
  });

  it('ladder ordering: reaction and noise strictly decrease toward legend', () => {
    const order: Array<keyof typeof AI> = ['rookie', 'pro', 'allstar', 'legend'];
    for (let i = 1; i < order.length; i++) {
      expect(AI[order[i]].reactionS).toBeLessThan(AI[order[i - 1]].reactionS);
      expect(AI[order[i]].noise).toBeLessThan(AI[order[i - 1]].noise);
    }
  });
});

describe('P4 AI difficulty differential (seeded, bot-vs-bot)', () => {
  it('Legend beats Rookie head-to-head ≥8/10 (seeds 5000-5009)', () => {
    let legendWins = 0;
    for (let m = 0; m < 10; m++) {
      const game = createGame({ difficulty: 'legend', seed: 5000 + m, humanSlot: null, quick: { targetScore: 11, matchCapS: 220 } });
      game.ai[1] = createAI('rookie', (5000 + m) ^ 0x9e3779b9, 1);
      game.start();
      for (let t = 0; t < TICKS_PER_SEC * 220 && game.flowState.phase !== 'results'; t++) game.step();
      if (game.flowState.winner === 0) legendWins++;
      expect(game.flowState.illegalTransitions).toBe(0);
    }
    expect(legendWins).toBeGreaterThanOrEqual(8);
  }, 60_000);
});

describe('P4 DDG1 replay roundtrip + hash stability', () => {
  it('record → serialize → loadGameReplay → identical game hash (bot-vs-bot)', () => {
    const config = { difficulty: 'pro' as const, seed: 77, humanSlot: null, quick: { targetScore: 3, matchCapS: 40 } };
    const game = createGame(config);
    const rec = new GameRecorder();
    rec.begin(config);
    game.start();
    // DDG1 protocol: record EVERY tick — playback replays every frame, so step counts and
    // phase boundaries align exactly (pre-play inputs are neutralized identically)
    for (let t = 0; t < TICKS_PER_SEC * 40 && game.flowState.phase !== 'results'; t++) {
      game.step();
      rec.record([game.ai[0]!.input, game.ai[1]!.input]);
    }
    const bytes = rec.serialize(game.hash());
    expect(bytes[0]).toBe(0x44); // 'D' — magic 0x31474444 little-endian spells "DDG1"
    expect(bytes[1]).toBe(0x44); // 'D'
    expect(bytes[2]).toBe(0x47); // 'G'
    const { game: replayed, recordedHash, frames } = loadGameReplay(bytes);
    expect(frames.length).toBe(rec.ticks);
    // loadGameReplay consumed every frame: the replayed game IS the terminal state
    expect(replayed.hash()).toBe(recordedHash);
    expect(game.hash()).toBe(recordedHash);
    expect(replayed.match.state.score).toEqual(game.match.state.score);
  });

  it('same seed twice → identical hash streams (game-level determinism)', () => {
    const hashes: string[][] = [[], []];
    for (let run = 0; run < 2; run++) {
      const game = createGame({ difficulty: 'pro', seed: 1234, humanSlot: null, quick: { targetScore: 11, matchCapS: 30 } });
      game.start();
      for (let t = 0; t < TICKS_PER_SEC * 30 && game.flowState.phase !== 'results'; t++) {
        game.step();
        if (t % 600 === 0) hashes[run].push(game.hash());
      }
    }
    expect(hashes[0]).toEqual(hashes[1]);
  });
});

describe('P4 bot-vs-bot balance bands (vitest-scale; ADJUSTABLE per PHASE_PLAN)', () => {
  it('40 pro matches: games finish, zero illegal, scores in band, no shutout epidemic', () => {
    let terminated = 0, totalScore = 0, shutouts = 0, illegal = 0, steals = 0, blocks = 0;
    const N = 40;
    for (let m = 0; m < N; m++) {
      const game = createGame({ difficulty: 'pro', seed: 9000 + m, humanSlot: null, quick: { targetScore: 11, matchCapS: 180 } });
      game.start();
      for (let t = 0; t < TICKS_PER_SEC * 180 && game.flowState.phase !== 'results'; t++) game.step();
      if (game.flowState.phase === 'results') terminated++;
      const s = game.match.state.score;
      totalScore += s[0] + s[1];
      if (s[0] === 0 || s[1] === 0) shutouts++;
      illegal += game.flowState.illegalTransitions;
      steals += game.stats[0].stl + game.stats[1].stl;
      blocks += game.stats[0].blk + game.stats[1].blk;
    }
    expect(terminated).toBe(N); // every game reaches 11 within the 180 s cap
    expect(totalScore / N).toBeGreaterThan(6);
    expect(totalScore / N).toBeLessThan(24);
    expect(shutouts).toBeLessThanOrEqual(N * 0.25);
    expect(illegal).toBe(0);
    expect(steals / N).toBeGreaterThan(0.3);
    expect(blocks / N).toBeGreaterThan(0.1);
  }, 90_000);
});
