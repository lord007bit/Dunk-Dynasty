import { describe, expect, it } from 'vitest';
import { GameKeyboard } from '../../packages/client/src/game/keyboard';
import { COURT, DEFAULT_HOOP, NEUTRAL_INPUT, createMatch, findContact, makeState, resolveContact, resolveDefense } from '@dd/sim';

const neutral = () => ({ ...NEUTRAL_INPUT });

describe('tick-buffered keyboard', () => {
  it('consumes all action presses once even if released before the tick, and ignores repeat', () => {
    const keyboard = new GameKeyboard();
    for (const code of ['KeyJ', 'KeyK', 'KeyL', 'KeyU', 'KeyI']) { keyboard.down(code); keyboard.down(code); keyboard.up(code); }
    expect(keyboard.next()).toMatchObject({ steal: true, block: true, crossover: true, fake: true, stepBack: true });
    expect(keyboard.next()).toMatchObject({ steal: false, block: false, crossover: false, fake: false, stepBack: false });
  });
  it('keeps a short shot tap for one charge tick and one release tick; clearing cancels it', () => {
    const k = new GameKeyboard(); k.down('Space'); k.up('Space');
    expect(k.next()).toMatchObject({ shootHeld: true, shootRelease: false });
    expect(k.next()).toMatchObject({ shootHeld: false, shootRelease: true });
    expect(k.next()).toMatchObject({ shootHeld: false, shootRelease: false });
    k.down('Space'); k.down('KeyW'); k.clear(); k.up('Space');
    expect(k.next()).toMatchObject({ shootHeld: false, shootRelease: false, mz: 0 });
  });
  it('normalizes diagonal axes, tracks both shift keys, and releases movement', () => {
    const k = new GameKeyboard(); k.down('KeyW'); k.down('KeyD'); k.down('ShiftRight');
    const input = k.next(); expect(Math.hypot(input.mx, input.mz)).toBeCloseTo(1); expect(input.sprint).toBe(true);
    k.up('KeyW'); k.up('KeyD'); k.up('ShiftRight'); expect(k.next()).toMatchObject({ mx: 0, mz: 0, sprint: false });
  });
});

describe('degenerate contacts', () => {
  it('separates from the rim centerline, pole axis, and embedded backboard', () => {
    const hoop = DEFAULT_HOOP, rc = hoop.rimCenter, bc = hoop.boardCenter;
    for (const [position, shape] of [
      [[rc[0] + COURT.rimRadius, rc[1], rc[2]], 'rim'],
      [[bc[0] - hoop.boardNormalX * 1.35, 1.2, bc[2]], 'pole'],
      [[bc[0], bc[1], bc[2]], 'board'],
    ] as const) {
      const ball = makeState([], hoop, [...position]).ball;
      const hit = { nx: 0, ny: 0, nz: 0, depth: 0, shape: 'floor' as 'floor' | 'rim' | 'pole' | 'board' };
      expect(findContact(ball, hoop, hit)).toBe(true); expect(hit.shape).toBe(shape);
      expect(Math.hypot(hit.nx, hit.ny, hit.nz)).toBeCloseTo(1);
      resolveContact(ball, hit, 0.5, 0);
      const next = { ...hit };
      if (findContact(ball, hoop, next)) expect(next.shape === shape ? next.depth : 0).toBeLessThan(1e-9);
    }
  });
});

describe('close finish', () => {
  function run() {
    const rim = DEFAULT_HOOP.rimCenter;
    const m = createMatch({ spawns: [[rim[0] + 1.3, 0, [-1, 0]], [rim[0] + 3, 0, [-1, 0]]], ballSpawn: [0, 1, 0] });
    m.state.possession = { kind: 'HELD', player: 0 };
    const p = m.state.players[0]; p.vx = -4; p.charging = true; p.charge = 0.55;
    m.step([{ ...neutral(), mx: -1, sprint: true, shootRelease: true }, neutral()]);
    expect(m.shotStyle).toBe('dunk');
    expect(Math.hypot(m.state.ball.x - m.shotReleaseX, m.state.ball.z - m.shotReleaseZ)).toBeLessThan(0.2);
    expect(m.state.ball.y).toBeLessThan(DEFAULT_HOOP.rimCenter[1]);
    const hashes = [m.hash()];
    for (let i = 0; i < 150; i++) { m.step([neutral(), neutral()]); hashes.push(m.hash()); }
    expect([m.state.ball.x, m.state.ball.y, m.state.ball.z].every(Number.isFinite)).toBe(true);
    return hashes;
  }
  it('starts at the hand and is deterministic throughout its flight', () => expect(run()).toEqual(run()));
  it('an uncontested ideal close finish can score through ball physics', () => {
    const rim = DEFAULT_HOOP.rimCenter;
    const m = createMatch({ spawns: [[rim[0] + 1.3, 0, [-1, 0]], [rim[0] + 3, 0, [-1, 0]]], ballSpawn: [0, 1, 0] });
    m.state.possession = { kind: 'HELD', player: 0 };
    const p = m.state.players[0]; p.vx = -4; p.charging = true; p.charge = 0.55;
    m.step([{ ...neutral(), mx: -1, sprint: true, shootRelease: true }, neutral()]);
    expect(m.shotStyle).toBe('dunk');
    for (let i = 0; i < 180; i++) m.step([neutral(), neutral()]);
    expect(m.state.score[0]).toBe(2);
  });
  it('a defender in reach can interact with the actual released ball', () => {
    const rim = DEFAULT_HOOP.rimCenter;
    const m = createMatch({ spawns: [[rim[0] + 1.3, 0, [-1, 0]], [rim[0] + 3, 0, [-1, 0]]], ballSpawn: [0, 1, 0] });
    m.state.possession = { kind: 'HELD', player: 0 };
    const p = m.state.players[0]; p.vx = -4; p.charging = true; p.charge = 0.55;
    m.step([{ ...neutral(), mx: -1, sprint: true, shootRelease: true }, neutral()]);
    expect(m.shotStyle).toBe('dunk');
    const defender = m.state.players[1];
    defender.x = m.state.ball.x; defender.z = m.state.ball.z; defender.blockActiveT = 0.01;
    expect(resolveDefense(m.state, { type: 'none' }, m.shotReleaseTick)).toMatchObject({ type: 'block', by: 1, shooter: 0 });
    expect(m.state.possession.kind).toBe('FREE');
  });
});

describe('practice milestones and resets', () => {
  it('recognizes steals and rebounds without requiring a score, and resets streaks', async () => {
    const { PracticeTracker } = await import('../../packages/client/src/game/practice');
    const { createGame } = await import('@dd/sim');
    const tracker = new PracticeTracker();
    const game = createGame({ difficulty: 'rookie', seed: 1, humanSlot: 0 });
    const stats = game.stats[0];
    stats.stl = 2;
    expect(tracker.update({ type: 'steal', from: 1, to: 0 }, 'jump', stats)).toContain('steals2');
    stats.rebs = 3;
    expect(tracker.update({ type: 'none' }, 'jump', stats)).toContain('rebs3');
    const score = { type: 'score', player: 0, points: 2 } as const;
    tracker.update(score, 'jump', stats); tracker.update(score, 'jump', stats);
    tracker.update({ type: 'rimout', player: 0 }, 'jump', stats);
    expect(tracker.meterRun).toBe(0);
    tracker.update(score, 'jump', stats); tracker.update(score, 'jump', stats);
    expect(tracker.update(score, 'jump', stats)).toContain('meter3');
    tracker.reset(); expect(tracker.meterRun).toBe(0);
  });
  it('credits the original shooter for recovering their own miss', async () => {
    const { createGame } = await import('@dd/sim');
    const game = createGame({ difficulty: 'rookie', seed: 1, humanSlot: 0 });
    game.start(); game.flow.transition('play');
    game.match.state.possession = { kind: 'FREE' };
    game.flow.postStep(game.match, { type: 'rimout', player: 0 });
    game.match.state.possession = { kind: 'HELD', player: 0 };
    game.flow.postStep(game.match, { type: 'none' });
    expect(game.stats[0].rebs).toBe(1);
    game.flow.postStep(game.match, { type: 'none' });
    expect(game.stats[0].rebs).toBe(1);
  });
});

describe('authoritative input edges', () => {
  it('does not replay the last packet action while axes remain held', async () => {
    const { Room } = await import('../../packages/server/src/net/room');
    const { FLAG } = await import('@dd/net');
    const { vi } = await import('vitest');
    const room = new Room({ mode: '1v1', difficulty: 'rookie', seed: 1, code: null, seat0Name: 'A', hooks: { onClosed: () => {} } });
    room.start(); room.game.flow.transition('play');
    const seat = room.seats[0]!;
    seat.lastInput = { seq: 1, clientTick: 1, mx: 1, mz: 0, flags: FLAG.CROSSOVER };
    seat.pendingEdges = FLAG.CROSSOVER;
    const spy = vi.spyOn(room.game, 'stepInputs');
    const tick = () => (room as unknown as { tickSim(): void }).tickSim();
    tick(); tick();
    expect(spy.mock.calls[0][0][0]).toMatchObject({ mx: 1, crossover: true });
    expect(spy.mock.calls[1][0][0]).toMatchObject({ mx: 1, crossover: false });
  });
});

describe('result and scoreboard perspective', () => {
  it('shows seat B first and distinguishes wins, forfeits, draws and AI watch', async () => {
    const { scoreLabel, resultLabel } = await import('../../packages/client/src/game/presentation');
    expect(scoreLabel([3, 8], 1, 'OPP', false)).toBe('YOU 8 — 3 OPP');
    expect(scoreLabel([3, 8], 0, 'AI', true)).toBe('AI 1 3 — 8 AI');
    expect(resultLabel(1, 1, 'OPP', false)).toBe('YOU WIN');
    expect(resultLabel(0, 1, 'OPP', false)).toBe('OPPONENT WINS');
    expect(resultLabel(null, 1, 'OPP', false)).toBe('DRAW');
    expect(resultLabel(1, 0, 'AI', true)).toBe('AI 2 WINS');
  });
});
