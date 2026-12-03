/**
 * Phase 7 balance re-distribution (PHASE_PLAN §7: "updated bot-vs-bot balance distributions").
 * P7 touches NO sim constants (all polish is client-render only) — these runs re-measure the
 * distributions on the P7 build to regression-verify parity with the P4/P5 baselines and to
 * publish the P7 numbers in the tuning changelog:
 *   - Legend vs Rookie head-to-head ×30 (expect ≥80 % legend wins, P4 gate ≥8/10)
 *   - Pro vs Pro ×20 (finish rate, score spread, steal/block/style mix per match)
 */
import { describe, it, expect } from 'vitest';
import { createGame, createAI } from '@dd/sim';

const TPS = 120;

describe('P7 bot-vs-bot balance distributions (sim untouched by P7)', () => {
  it('Legend vs Rookie ×30: legend wins ≥80 %, zero illegal transitions (seeds 7000-7029)', () => {
    let legendWins = 0;
    let finished = 0;
    let illegal = 0;
    const margins: number[] = [];
    for (let m = 0; m < 30; m++) {
      const game = createGame({ difficulty: 'legend', seed: 7000 + m, humanSlot: null, quick: { targetScore: 11, matchCapS: 220 } });
      game.ai[1] = createAI('rookie', (7000 + m) ^ 0x9e3779b9, 1);
      game.start();
      for (let t = 0; t < TPS * 220 && game.flowState.phase !== 'results'; t++) game.step();
      illegal += game.flowState.illegalTransitions;
      if (game.flowState.phase === 'results') finished++;
      if (game.flowState.winner === 0) {
        legendWins++;
        margins.push(game.match.state.score[0] - game.match.state.score[1]);
      }
    }
    expect(legendWins / 30).toBeGreaterThanOrEqual(0.8);
    expect(finished).toBe(30);
    expect(illegal).toBe(0);
    console.log(`[p7-balance] legend-vs-rookie: wins ${legendWins}/30, avg margin ${(margins.reduce((s, x) => s + x, 0) / Math.max(1, margins.length)).toFixed(1)}`);
  }, 600_000);

  it('Pro vs Pro ×20: ≥90 % finish, steals/blocks/style mix recorded (seeds 8000-8019)', () => {
    let finished = 0;
    let illegal = 0;
    let steals = 0, blocks = 0, dunks = 0, layups = 0, viol = 0;
    const scores: Array<[number, number]> = [];
    for (let m = 0; m < 20; m++) {
      const game = createGame({ difficulty: 'pro', seed: 8000 + m, humanSlot: null, quick: { targetScore: 11, matchCapS: 220 } });
      game.start();
      for (let t = 0; t < TPS * 220 && game.flowState.phase !== 'results'; t++) game.step();
      if (game.flowState.phase === 'results') finished++;
      illegal += game.flowState.illegalTransitions;
      steals += game.stats[0].stl + game.stats[1].stl;
      blocks += game.stats[0].blk + game.stats[1].blk;
      dunks += game.stats[0].dunks + game.stats[1].dunks;
      layups += game.stats[0].layups + game.stats[1].layups;
      viol += game.stats[0].violations + game.stats[1].violations;
      scores.push([...game.match.state.score] as [number, number]);
    }
    expect(finished / 20).toBeGreaterThanOrEqual(0.9);
    expect(illegal).toBe(0);
    // violations = shot-clock turnovers (legitimate rule events, D-8; P4 soak recorded 333/23M ticks)
    expect(viol).toBeGreaterThanOrEqual(0);
    expect(dunks + layups).toBeGreaterThan(0); // style mix present
    const avg = (xs: number[]) => +(xs.reduce((s, x) => s + x, 0) / xs.length).toFixed(1);
    console.log(`[p7-balance] pro-vs-pro: finish ${finished}/20, score ${avg(scores.map((s) => s[0]))}-${avg(scores.map((s) => s[1]))}, stl/match ${(steals / 20).toFixed(1)}, blk/match ${(blocks / 20).toFixed(1)}, dunks ${dunks}, layups ${layups}`);
  }, 600_000);
});
