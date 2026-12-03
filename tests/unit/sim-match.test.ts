/** packages/sim match facade: createMatch/step/hash contract + 1k-run determinism. */
import { describe, it, expect } from 'vitest';
import { createMatch } from '@dd/sim';
import type { PlayerInput } from '@dd/sim';

const SPAWNS: Array<[number, number, [number, number]]> = [[2, 0, [-1, 0]], [-1, 1.5, [1, 0]]];
const BALL: [number, number, number] = [1.8, 0.5, 0.2];

/** scripted mixed session: drive, sprint, dribble moves, a shot, defense */
function scriptedStream(ticks: number): Array<[PlayerInput, PlayerInput]> {
  const out: Array<[PlayerInput, PlayerInput]> = [];
  const ideal = Math.round(0.55 * 120);
  for (let i = 0; i < ticks; i++) {
    const p1: PlayerInput = {
      mx: Math.sin(i * 0.01), mz: Math.cos(i * 0.013),
      sprint: i % 200 < 120,
      shootHeld: i >= 240 && i < 240 + ideal,
      shootRelease: i === 240 + ideal,
      crossover: i === 100 || i === 200,
      fake: i === 180,
      stepBack: i === 220,
      steal: false, block: false,
    };
    const p2: PlayerInput = {
      mx: -Math.cos(i * 0.011), mz: Math.sin(i * 0.017),
      sprint: i % 150 < 90,
      shootHeld: false, shootRelease: false, crossover: false, fake: false, stepBack: false,
      steal: i === 300 || i === 420,
      block: i === 242 || i === 246,
    };
    out.push([p1, p2]);
  }
  return out;
}

describe('sim match: contract', () => {
  it('steps deterministically and advances tick', () => {
    const m = createMatch({ spawns: SPAWNS, ballSpawn: BALL });
    const t0 = m.state.tick;
    m.step();
    expect(m.state.tick).toBe(t0 + 1);
    const h1 = m.hash();
    m.step();
    expect(m.hash()).not.toBe(h1); // state evolves
  });

  it('600-tick mixed session: finite, bounded, single hash across reruns', () => {
    const stream = scriptedStream(600);
    const run = () => {
      const m = createMatch({ spawns: SPAWNS, ballSpawn: BALL });
      for (const [a, b] of stream) m.step([a, b]);
      return {
        hash: m.hash(),
        fin: [m.state.ball.x, m.state.ball.y, m.state.ball.z, m.state.players[0].x, m.state.players[1].x].every(Number.isFinite),
        inCourt: Math.abs(m.state.ball.x) < 11 && Math.abs(m.state.ball.z) < 9,
      };
    };
    const a = run(), b = run();
    expect(a.fin).toBe(true);
    expect(a.inCourt).toBe(true);
    expect(a.hash).toBe(b.hash);
  });
});

describe('sim match: 1k-run determinism hash (PHASE_PLAN P3 requirement)', () => {
  it('1000 identical runs → identical state hash (300-tick stream)', () => {
    const stream = scriptedStream(300).map(([a, b]) => [a, b] as [PlayerInput, PlayerInput]);
    const m0 = createMatch({ spawns: SPAWNS, ballSpawn: BALL });
    for (const [a, b] of stream) m0.step([a, b]);
    const reference = m0.hash();
    let mismatches = 0;
    for (let run = 0; run < 1000; run++) {
      const m = createMatch({ spawns: SPAWNS, ballSpawn: BALL });
      for (const [a, b] of stream) m.step([a, b]);
      if (m.hash() !== reference) mismatches++;
    }
    expect(mismatches).toBe(0);
  });
});
