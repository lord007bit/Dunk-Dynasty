/** packages/sim player controller: accel/decel bands, sprint, stops, pushout, facing slew. */
import { describe, it, expect } from 'vitest';
import { PLAYER, createMatch, NEUTRAL_INPUT } from '@dd/sim';
import type { PlayerInput } from '@dd/sim';

const SPAWNS: Array<[number, number, [number, number]]> = [[0, 0, [1, 0]], [3, 2, [-1, 0]]];
const BALL: [number, number, number] = [0.5, 0.5, 0];

function run(match: ReturnType<typeof createMatch>, ticks: number, mutate?: (i: number) => PlayerInput) {
  for (let i = 0; i < ticks; i++) match.step(mutate ? [mutate(i), NEUTRAL_INPUT] : undefined);
  return match.state;
}

describe('sim player: speed bands', () => {
  it('full axis + sprint reaches maxSprint; without sprint caps at maxJog (short runs — no court bound)', () => {
    const m1 = createMatch({ spawns: SPAWNS, ballSpawn: BALL });
    run(m1, 80, () => ({ ...NEUTRAL_INPUT, mx: 1, mz: 0, sprint: true }));
    const v1 = Math.hypot(m1.state.players[0].vx, m1.state.players[0].vz);
    expect(Math.abs(v1 - PLAYER.maxSprint)).toBeLessThan(0.35);

    const m2 = createMatch({ spawns: SPAWNS, ballSpawn: BALL });
    run(m2, 80, () => ({ ...NEUTRAL_INPUT, mx: 1, mz: 0 }));
    const v2 = Math.hypot(m2.state.players[0].vx, m2.state.players[0].vz);
    expect(Math.abs(v2 - PLAYER.maxJog)).toBeLessThan(0.35);
    expect(v2).toBeLessThan(v1 - 1);
  });

  it('sub-half axis scales linearly within the walk band', () => {
    const m = createMatch({ spawns: SPAWNS, ballSpawn: BALL });
    run(m, 120, () => ({ ...NEUTRAL_INPUT, mx: 0.4, mz: 0 }));
    const v = Math.hypot(m.state.players[0].vx, m.state.players[0].vz);
    expect(Math.abs(v - PLAYER.maxWalk * 0.4)).toBeLessThan(0.15);
  });

  it('stops within ~0.4 s of neutral input (decel curve)', () => {
    const m = createMatch({ spawns: SPAWNS, ballSpawn: BALL });
    run(m, 180, () => ({ ...NEUTRAL_INPUT, mx: 1, mz: 0, sprint: true }));
    run(m, 60, () => NEUTRAL_INPUT); // 0.5 s
    const v = Math.hypot(m.state.players[0].vx, m.state.players[0].vz);
    expect(v).toBeLessThan(0.15);
  });

  it('pushout: player cannot enter the pole or leave the court', () => {
    const m = createMatch({ spawns: SPAWNS, ballSpawn: BALL });
    // run toward the pole (behind the board at the -X end)
    run(m, 600, () => ({ ...NEUTRAL_INPUT, mx: -1, mz: 0, sprint: true }));
    const p = m.state.players[0];
    const poleX = m.hoop.boardCenter[0] - m.hoop.boardNormalX * 1.35;
    const d = Math.hypot(p.x - poleX, p.z - m.hoop.boardCenter[2]);
    expect(d).toBeGreaterThanOrEqual(0.09 + PLAYER.radius - 0.02);
    expect(Math.abs(p.x)).toBeLessThan(15 / 2);
    expect(Math.abs(p.z)).toBeLessThan(11 / 2);
  });

  it('facing slews toward movement (vector state, render yaw derived)', () => {
    const m = createMatch({ spawns: SPAWNS, ballSpawn: BALL });
    run(m, 30, () => ({ ...NEUTRAL_INPUT, mx: 0, mz: 1 }));
    const p = m.state.players[0];
    // facing should rotate from +X toward +Z
    expect(p.fz).toBeGreaterThan(0.5);
    const len = Math.hypot(p.fx, p.fz);
    expect(Math.abs(len - 1)).toBeLessThan(1e-6);
  });

  it('locomotion param tracks speed ratio for anim blending', () => {
    const m = createMatch({ spawns: SPAWNS, ballSpawn: BALL });
    run(m, 120, () => ({ ...NEUTRAL_INPUT, mx: 1, mz: 0, sprint: true }));
    expect(m.state.players[0].locomotion).toBeGreaterThan(0.85);
    run(m, 120, () => NEUTRAL_INPUT);
    expect(m.state.players[0].locomotion).toBeLessThan(0.2);
  });
});
