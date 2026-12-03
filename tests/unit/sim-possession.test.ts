/** packages/sim possession/handling: real ball position, dribble cycle, crossover, pickup. */
import { describe, it, expect } from 'vitest';
import { COURT, HANDLING, createMatch, NEUTRAL_INPUT } from '@dd/sim';
import type { PlayerInput } from '@dd/sim';

const SPAWNS: Array<[number, number, [number, number]]> = [[0, 0, [1, 0]], [4, 3, [-1, 0]]];
const BALL: [number, number, number] = [0.5, 0.5, 0];

function run(match: ReturnType<typeof createMatch>, ticks: number, mutate?: (i: number) => PlayerInput) {
  for (let i = 0; i < ticks; i++) match.step(mutate ? [mutate(i), NEUTRAL_INPUT] : undefined);
  return match.state;
}

describe('sim possession: HELD dribble', () => {
  it('ball starts HELD by player 0 and has a REAL position near the hand socket', () => {
    const m = createMatch({ spawns: SPAWNS, ballSpawn: BALL });
    const st = run(m, 10);
    expect(st.possession.kind).toBe('HELD');
    expect((st.possession as { player: number }).player).toBe(0);
    const p = st.players[0];
    const d = Math.hypot(st.ball.x - p.x, st.ball.z - p.z);
    expect(d).toBeLessThan(1.0);
  });

  it('dribble cycle reaches the floor touch (real bounce geometry, y ≈ ball radius)', () => {
    const m = createMatch({ spawns: SPAWNS, ballSpawn: BALL });
    let minY = 99, maxY = 0;
    const st = run(m, 240, () => NEUTRAL_INPUT);
    // sample the cycle over another second
    for (let i = 0; i < 120; i++) {
      m.step();
      minY = Math.min(minY, m.state.ball.y);
      maxY = Math.max(maxY, m.state.ball.y);
    }
    void st;
    expect(minY).toBeLessThan(COURT.ballRadius + 0.05);   // touches the floor
    expect(maxY).toBeGreaterThan(HANDLING.dribbleHeight - 0.15); // rises to hand height
    expect(m.state.possession.kind).toBe('HELD');
  });

  it('crossover flips the dribbling hand and sweeps the ball path', () => {
    const m = createMatch({ spawns: SPAWNS, ballSpawn: BALL });
    run(m, 30);
    const sideBefore = m.state.players[0].handSide;
    const latBefore = m.state.ball.z; // facing +X → lateral axis is Z
    m.step([{ ...NEUTRAL_INPUT, crossover: true }, NEUTRAL_INPUT]);
    expect(m.state.players[0].handSide).toBe(-sideBefore);
    // during the blend the ball sweeps laterally across the body (smooth, not a teleport)
    let minLat = latBefore, maxLat = latBefore;
    for (let i = 0; i < Math.round(HANDLING.crossoverBlendS / TICK_D) + 2; i++) {
      m.step();
      minLat = Math.min(minLat, m.state.ball.z);
      maxLat = Math.max(maxLat, m.state.ball.z);
    }
    expect(maxLat - minLat).toBeGreaterThan(0.25);
  });

  it('FREE ball is picked up automatically within reach', () => {
    const m = createMatch({ spawns: SPAWNS, ballSpawn: BALL });
    // steal away then drop: use defense test separately; here: free ball near player 1
    const st = run(m, 5);
    st.possession = { kind: 'FREE' };
    // drop ball right next to player 1
    st.ball.x = st.players[1].x + 0.5;
    st.ball.z = st.players[1].z;
    st.ball.y = 0.5;
    st.ball.vy = 0;
    m.step();
    expect(m.state.possession.kind).toBe('HELD');
    expect((m.state.possession as { player: number }).player).toBe(1);
  });
});

const TICK_D = 1 / 120;
