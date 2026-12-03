/** packages/sim defense: steal/block windows vs REAL ball position + cooldown enforcement. */
import { describe, it, expect } from 'vitest';
import { DEFENSE, PLAYER, createMatch, NEUTRAL_INPUT } from '@dd/sim';
import type { PlayerInput } from '@dd/sim';

const HOLD = (): PlayerInput => ({ ...NEUTRAL_INPUT, shootHeld: true });
const STEAL = (): PlayerInput => ({ ...NEUTRAL_INPUT, steal: true });
const BLOCK = (): PlayerInput => ({ ...NEUTRAL_INPUT, block: true });

describe('sim defense: steal', () => {
  it('defender within reach of the REAL dribbling ball steals possession', () => {
    // P2 spawned close to P1's dribble socket
    const m = createMatch({
      spawns: [[0, 0, [1, 0]], [0.75, 0.35, [-1, 0]]],
      ballSpawn: [0.5, 0.5, 0],
    });
    for (let i = 0; i < 10; i++) m.step(); // settle dribble
    expect(m.state.possession.kind).toBe('HELD');
    const holder = (m.state.possession as { player: number }).player;
    expect(holder).toBe(0);
    const ev = m.step([NEUTRAL_INPUT, STEAL()]);
    expect(ev.type).toBe('steal');
    expect((ev as { from: number; to: number }).to).toBe(1);
    expect((m.state.possession as { player: number }).player).toBe(1);
  });

  it('defender out of reach cannot steal', () => {
    const m = createMatch({
      spawns: [[0, 0, [1, 0]], [2.5, 2.0, [-1, 0]]],
      ballSpawn: [0.5, 0.5, 0],
    });
    for (let i = 0; i < 10; i++) m.step();
    const before = m.state.possession;
    m.step([NEUTRAL_INPUT, STEAL()]);
    expect(m.state.possession).toEqual(before);
  });

  it('steal respects the cooldown (second immediate attempt fails even in range)', () => {
    const m = createMatch({
      spawns: [[0, 0, [1, 0]], [0.75, 0.35, [-1, 0]]],
      ballSpawn: [0.5, 0.5, 0],
    });
    for (let i = 0; i < 10; i++) m.step();
    m.step([NEUTRAL_INPUT, STEAL()]); // steals
    expect((m.state.possession as { player: number }).player).toBe(1);
    // P0 immediately steals back — but its cooldown just started... P0 wasn't on cooldown; test cooldown via P1 re-steal attempt
    m.step([STEAL(), NEUTRAL_INPUT]); // P0 steals back (P0 had no cooldown)
    expect((m.state.possession as { player: number }).player).toBe(0);
    m.step([NEUTRAL_INPUT, STEAL()]); // P1 tries again immediately — on cooldown
    expect((m.state.possession as { player: number }).player).toBe(0);
    // after cooldown expires P1 can steal again (re-seeded in reach to isolate the cooldown)
    const cd = Math.ceil((DEFENSE.stealCooldown + DEFENSE.stealActive) * 120);
    for (let i = 0; i < cd; i++) m.step();
    m.state.players[1].x = m.state.players[0].x + 0.75;
    m.state.players[1].z = m.state.players[0].z + 0.35;
    m.step([NEUTRAL_INPUT, STEAL()]);
    expect((m.state.possession as { player: number }).player).toBe(1);
  });
});

describe('sim defense: block', () => {
  it('blocker near the shooter deflects the shot within the early window', () => {
    const idealTicks = Math.round(0.55 * 120); // mid-meter
    const m = createMatch({
      spawns: [[4.0, 0, [-1, 0]], [4.2, -0.06, [-1, 0]]], // P2 within block reach of the release socket (socket side)
      ballSpawn: [4.4, 0.5, 0],
    });
    // P2 PRE-JUMPS so the hand apex rises through the release window (blocking strictly
    // after the release is a late jump — the 1.94 m release pocket is unreachable then)
    let blocked = false;
    for (let i = 0; i < idealTicks - 20; i++) m.step([HOLD(), NEUTRAL_INPUT]);
    let ev = { type: 'none' } as ReturnType<typeof m.step>;
    for (let i = 0; i < 20; i++) ev = m.step([HOLD(), BLOCK()]);
    // then run the flight — block resolves while the ball is still near the shooter
    for (let i = 0; i < 40; i++) {
      const e2 = m.step();
      if (e2.type === 'block' || ev.type === 'block') { blocked = true; break; }
    }
    expect(blocked).toBe(true);
    expect(m.state.possession.kind).toBe('FREE');
    // deflected ball must not score
    for (let i = 0; i < 120; i++) m.step();
    expect(m.state.score[0]).toBe(0);
  });

  it('block late in the flight does nothing (window closed)', () => {
    const idealTicks = Math.round(0.55 * 120);
    const m = createMatch({
      spawns: [[4.0, 0, [-1, 0]], [4.75, 0.35, [-1, 0]]],
      ballSpawn: [4.4, 0.5, 0],
    });
    for (let i = 0; i < idealTicks; i++) m.step([HOLD(), NEUTRAL_INPUT]);
    m.step(); // release
    for (let i = 0; i < 30; i++) m.step(); // wait past blockWinEarlyS
    const ev = m.step([NEUTRAL_INPUT, BLOCK()]);
    // window long expired → no block event
    expect(ev.type).not.toBe('block');
  });
});

describe('reach sanity', () => {
  it('hand reach table matches defense windows (docs contract)', () => {
    expect(PLAYER.handReach).toBeGreaterThan(0.7);
    expect(DEFENSE.blockWinEarlyS).toBeLessThan(DEFENSE.blockActive);
  });
});
