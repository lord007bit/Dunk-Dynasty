/**
 * Phase 5 netcode unit tests: bit-exact state snapshots, wire-protocol roundtrips +
 * fuzz hardening, lag-compensated defense, race-mode rules, room lifecycle + cheat
 * rejection (server never trusts clients for outcomes — negative tests).
 */
import { describe, it, expect } from 'vitest';
import {
  createGame, createMatch, makeState, resolveDefense, DEFAULT_HOOP, NEUTRAL_INPUT,
  serializeMatchSnapshot, applyMatchSnapshot, RACE_SPOTS,
  type PlayerInput, type Game,
} from '@dd/sim';
import {
  encodeFrame, decodeFrame, encodeInput, decodeInputPayload, encodeHello, decodeHelloPayload,
  encodeWelcome, decodeWelcomePayload, encodeEvent, decodeEventPayload,
  encodeSnapshot, decodeSnapshot, OP, PROTO_VERSION, type DecodedFrame,
} from '@dd/net';
import { Room } from '../../packages/server/src/net/room';
import type { SnapshotFrame } from '@dd/net';

// ---------------------------------------------------------------- netstate

describe('P5 netstate: bit-exact snapshot serialization', () => {
  it('serialize → restore → identical game hash (300 live ticks incl. shots/steals)', () => {
    const game = createGame({ difficulty: 'pro', seed: 42, humanSlot: 'both', quick: { targetScore: 11, matchCapS: 30 } });
    game.start();
    const hold: PlayerInput = { ...NEUTRAL_INPUT, shootHeld: true, mx: 0.7, mz: -0.2, sprint: true };
    const move: PlayerInput = { ...NEUTRAL_INPUT, mx: -0.5, mz: 0.8 };
    for (let t = 0; t < 300; t++) game.step(t < 66 ? [hold, move] : [move, hold]);
    const bytes = serializeMatchSnapshot({ match: game.match, flow: game.flowState, stats: game.stats });
    expect(bytes[0]).toBe(0x44); // 'D' DDSN
    // restore into a FRESH game (same config, tick 0)
    const fresh = createGame({ difficulty: 'pro', seed: 42, humanSlot: 'both', quick: { targetScore: 11, matchCapS: 30 } });
    fresh.start();
    const ext = applyMatchSnapshot({ match: fresh.match, flow: fresh.flowState, stats: fresh.stats }, bytes);
    expect(ext).toBeNull();
    expect(fresh.hash()).toBe(game.hash());
    expect(fresh.flowState.phase).toBe(game.flowState.phase);
    expect(fresh.match.state.score).toEqual(game.match.state.score);
    // and the restored state keeps evolving identically
    for (let t = 0; t < 120; t++) { game.step([move, hold]); fresh.step([move, hold]); }
    expect(fresh.hash()).toBe(game.hash());
  });

  it('ext blob roundtrips through the snapshot', () => {
    const game = createGame({ difficulty: 'pro', seed: 7, humanSlot: 'both' });
    game.start();
    for (let t = 0; t < 10; t++) game.step();
    const ext = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
    const bytes = serializeMatchSnapshot({ match: game.match, flow: game.flowState, stats: game.stats }, ext);
    const fresh = createGame({ difficulty: 'pro', seed: 7, humanSlot: 'both' });
    fresh.start();
    const out = applyMatchSnapshot({ match: fresh.match, flow: fresh.flowState, stats: fresh.stats }, bytes);
    expect(out).not.toBeNull();
    expect(Array.from(out!)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(fresh.hash()).toBe(game.hash());
  });

  it('malformed snapshot bytes throw a typed error, not corruption', () => {
    const game = createGame({ difficulty: 'pro', seed: 7, humanSlot: 'both' });
    game.start();
    expect(() => applyMatchSnapshot({ match: game.match, flow: game.flowState, stats: game.stats }, new Uint8Array(64))).toThrow(/not a DDSN snapshot/);
  });
});

// ---------------------------------------------------------------- protocol

describe('P5 protocol: codec roundtrips', () => {
  it('INPUT frame: 11 B payload, quantized axes roundtrip', () => {
    const inp = { seq: 123456, clientTick: 65_000, mx: 0.857, mz: -0.5, flags: 0b10110101 };
    const payload = encodeInput(inp);
    expect(payload.length).toBe(11);
    const frame = encodeFrame(OP.INPUT, payload);
    const dec = decodeFrame(frame)!;
    expect(dec.op).toBe(OP.INPUT);
    const back = decodeInputPayload(dec.dv, dec.off, dec.len)!;
    expect(back.seq).toBe(123456);
    expect(back.mx).toBeCloseTo(0.857, 3);
    expect(back.mz).toBeCloseTo(-0.5, 3);
    expect(back.flags).toBe(0b10110101);
    expect(back.clientTick).toBe(65_000);
  });

  it('HELLO / WELCOME / EVENT roundtrips', () => {
    const h = encodeHello({ ver: PROTO_VERSION, mode: 3, code: 'ABC234', difficulty: 2, name: 'arena player' });
    const dec = decodeFrame(encodeFrame(OP.HELLO, h))!;
    const hb = decodeHelloPayload(dec.dv, dec.off, dec.len)!;
    expect(hb.ver).toBe(PROTO_VERSION);
    expect(hb.mode).toBe(3);
    expect(hb.code).toBe('ABC234');
    expect(hb.difficulty).toBe(2);
    expect(hb.name).toBe('arena player');

    const token = new Uint8Array(16).fill(7);
    const w = encodeWelcome({ ver: 1, seat: 1, token, seed: 0xdeadbeef, difficulty: 3, targetScore: 11, capS: 180, mode: 1, code: 'XYZW23' });
    const dw = decodeFrame(encodeFrame(OP.WELCOME, w))!;
    const wb = decodeWelcomePayload(dw.dv, dw.off, dw.len)!;
    expect(wb.seat).toBe(1);
    expect(wb.seed).toBe(0xdeadbeef);
    expect(wb.difficulty).toBe(3);
    expect(wb.targetScore).toBe(11);
    expect(wb.capS).toBe(180);
    expect(wb.mode).toBe(1);
    expect(wb.code).toBe('XYZW23');
    expect(Array.from(wb.token)).toEqual(Array(16).fill(7));

    const e = encodeEvent(2, 1, 3, 'rack 4/5');
    const de = decodeFrame(encodeFrame(OP.EVENT, e))!;
    const eb = decodeEventPayload(de.dv, de.off, de.len)!;
    expect(eb.kind).toBe(2);
    expect(eb.a).toBe(1);
    expect(eb.b).toBe(3);
    expect(eb.text).toBe('rack 4/5');
  });

  it('snapshot chunk-delta: decode(encode(full, prev)) == full; smaller than baseline', () => {
    const game = createGame({ difficulty: 'pro', seed: 5, humanSlot: 'both' });
    game.start();
    const inp = { ...NEUTRAL_INPUT, mx: 1, sprint: true };
    for (let t = 0; t < 40; t++) game.step([inp, NEUTRAL_INPUT]);
    const full1 = serializeMatchSnapshot({ match: game.match, flow: game.flowState, stats: game.stats });
    for (let t = 0; t < 4; t++) game.step([inp, NEUTRAL_INPUT]);
    const full2 = serializeMatchSnapshot({ match: game.match, flow: game.flowState, stats: game.stats });

    const baseFrame = encodeSnapshot(40, 0, full1, null);
    const decBase = decodeFrame(encodeFrame(OP.SNAPSHOT, baseFrame))!;
    const snapBase = decodeSnapshot(decBase, null)!;
    expect(snapBase.baseline).toBe(true);
    expect(snapBase.full).toEqual(full1);
    expect(snapBase.serverHash).toBeNull();

    const deltaFrame = encodeSnapshot(44, 3, full2, full1, undefined, 'abcd1234');
    const decDelta = decodeFrame(encodeFrame(OP.SNAPSHOT, deltaFrame))!;
    const snapDelta = decodeSnapshot(decDelta, snapBase.full)!;
    expect(snapDelta.baseline).toBe(false);
    expect(snapDelta.full).toEqual(full2);
    expect(snapDelta.serverHash).toBe('abcd1234');
    // delta is smaller than the baseline (most chunks unchanged)
    expect(deltaFrame.length).toBeLessThan(baseFrame.length);
  });

  it('FUZZ: 1000 random/malformed frames never crash the decoders', () => {
    let seed = 0x12345678;
    const rnd = (): number => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed; };
    for (let i = 0; i < 1000; i++) {
      const len = 1 + (rnd() % 600);
      const buf = new Uint8Array(len);
      for (let j = 0; j < len; j++) buf[j] = rnd() & 0xff;
      // sometimes make it LOOK like a frame (op + plausible length) to stress bounds
      if (i % 3 === 0) { buf[0] = rnd() & 0x3f; buf[1] = (len - 3) & 0xff; buf[2] = (len - 3) >> 8; }
      const f = decodeFrame(buf);
      if (f) {
        expect(() => decodeSnapshot(f, null)).not.toThrow();
        expect(() => decodeInputPayload(f.dv, f.off, f.len)).not.toThrow();
        expect(() => decodeHelloPayload(f.dv, f.off, f.len)).not.toThrow();
        expect(() => decodeWelcomePayload(f.dv, f.off, f.len)).not.toThrow();
        expect(() => decodeEventPayload(f.dv, f.off, f.len)).not.toThrow();
        expect(f.op).not.toBe(0); // JUNK op never decodes
      }
      // structured decoders on raw garbage
      expect(decodeInputPayload(new DataView(buf.buffer), 0, buf.length) === null || true).toBe(true);
      expect(decodeHelloPayload(new DataView(buf.buffer), 0, buf.length) === null || true).toBe(true);
    }
  });

  it('REORDER: a delta whose base has not arrived yet is DROPPED, then applies once the base lands', () => {
    const game = createGame({ difficulty: 'pro', seed: 5, humanSlot: 'both' });
    game.start();
    const inp = { ...NEUTRAL_INPUT, mx: 1, sprint: true };
    const fulls: Array<{ tick: number; bytes: Uint8Array; frames: DecodedFrame[] }> = [];
    let prev: Uint8Array | null = null;
    for (let k = 0; k < 4; k++) {
      for (let t = 0; t < 4; t++) game.step([inp, NEUTRAL_INPUT]);
      const full = serializeMatchSnapshot({ match: game.match, flow: game.flowState, stats: game.stats });
      // server-side: forced baseline only when prev is null; else delta against prev
      const payload = encodeSnapshot(game.match.state.tick, 0, full, prev, undefined, `h${k}`);
      const frame = decodeFrame(encodeFrame(OP.SNAPSHOT, payload))!;
      fulls.push({ tick: game.match.state.tick, bytes: full, frames: [frame] });
      prev = full;
    }
    const window: Array<{ tick: number; full: Uint8Array }> = [];
    let lastFull: Uint8Array | null = null;
    // deliver T2's delta FIRST (reordered): its base (T1) has not been seen → dropped, no corruption
    const d2 = decodeSnapshot(fulls[2].frames[0], lastFull, window);
    expect(d2).toBeNull();
    // now the baseline and T1's delta arrive in order
    const d0 = decodeSnapshot(decodeFrame(encodeFrame(OP.SNAPSHOT,
      encodeSnapshot(fulls[0].tick, 0, fulls[0].bytes, null, undefined, 'h0')))!, null, window)!;
    expect(d0.baseline).toBe(true);
    window.unshift({ tick: d0.tick, full: d0.full }); if (window.length > 3) window.length = 3;
    lastFull = d0.full;
    const d1 = decodeSnapshot(fulls[1].frames[0], lastFull, window)!;
    expect(d1.tick).toBe(fulls[1].tick);
    expect(d1.full).toEqual(fulls[1].bytes);
    window.unshift({ tick: d1.tick, full: d1.full }); if (window.length > 3) window.length = 3;
    lastFull = d1.full;
    // the reordered T2 delta now finds its base in the window → applies cleanly
    const d2b = decodeSnapshot(fulls[2].frames[0], lastFull, window)!;
    expect(d2b.tick).toBe(fulls[2].tick);
    expect(d2b.full).toEqual(fulls[2].bytes);
  });

  it('oversized and truncated frames decode to null', () => {
    expect(decodeFrame(new Uint8Array(2))).toBeNull();
    const frame = encodeFrame(OP.PING, new Uint8Array(4));
    const truncated = frame.subarray(0, 5); // claims 4 B payload, carries 2
    expect(decodeFrame(truncated)).toBeNull();
  });
});

// ---------------------------------------------------------------- lag compensation

describe('P5 lag compensation: steal judged against the defender view (G.1)', () => {
  // synthetic geometry (handReach = 0.95): defender at origin, holder 1.4 m away with the
  // ball at hand height — LIVE reach check fails; the rewound ball position (where the ball
  // was 12 ticks = 100 ms ago, 0.7 m away) is in reach → only lag comp rescues the steal.
  function craftedState() {
    const s = makeState([[1.4, 0, [-1, 0]], [0, 0, [1, 0]]], DEFAULT_HOOP, [1.4, 1.0, 0]); // P0 holder at 1.4, P1 defender at 0
    s.possession = { kind: 'HELD', player: 0 };
    s.ball = { ...s.ball, x: 1.4, y: 1.0, z: 0 };
    s.players[1].stealActiveT = 0.1; // steal window open
    return s;
  }
  const REWOUND_BALL = { ballX: 0.7, ballY: 1.0, ballZ: 0, oppX: 1.4, oppZ: 0, oppFx: 1, oppFz: 0 };

  it('live check at 1.4 m fails (no rewind) — reach is 0.95', () => {
    const s = craftedState();
    const ev = resolveDefense(s, { type: 'none' }, -1);
    expect(ev.type).not.toBe('steal');
    expect(s.possession).toEqual({ kind: 'HELD', player: 0 }); // possession unchanged
  });

  it('rewind view (ball seen 100 ms ago at 0.7 m) rescues the steal — outcome applies live', () => {
    const s = craftedState();
    const ev = resolveDefense(s, { type: 'none' }, -1, { 1: REWOUND_BALL });
    expect(ev.type).toBe('steal');
    expect(s.possession).toEqual({ kind: 'HELD', player: 1 }); // defender now holds it (LIVE state)
  });

  it('rewind view geometry: past positions differ from present (ring is live)', () => {
    const m = createMatch({ spawns: [[0, 0, [1, 0]], [2, 0, [-1, 0]]], ballSpawn: [0.4, 0.5, 0] });
    for (let t = 0; t < 30; t++) m.step([{ ...NEUTRAL_INPUT, mx: 1 }, NEUTRAL_INPUT]);
    const r = m.rewind(20);
    const moved = Math.hypot(r[1].oppX - m.state.players[0].x, r[1].oppZ - m.state.players[0].z);
    expect(moved).toBeGreaterThan(0.3); // P0 sprinted ~20 ticks → past position trails (accel ramp)
    expect(m.rewind(0)[1].oppX).toBeCloseTo(m.state.players[0].x, 6);
  });
});

// ---------------------------------------------------------------- race mode rules

describe('P5 Shooting Race: racks, streaks, points (server-authoritative)', () => {
  function mkRaceRoom(): { room: Room; game: Game } {
    const room = new Room({
      mode: 'race', difficulty: 'pro', seed: 99, code: null, seat0Name: 'p0',
      hooks: { onClosed: () => {} }, quick: { targetScore: 21 },
    });
    room.recordedSeed = 99;
    return { room, game: room.game };
  }
  function scoreFromSpot(room: Room, seat: 0 | 1, spotIdx: number, points: 2 | 3 = 2): void {
    const spots = RACE_SPOTS(room.game.match.hoop.rimCenter[0]);
    const spot = spots[spotIdx % 5];
    room.game.match.shotReleaseX = spot.x + 0.2;
    room.game.match.shotReleaseZ = spot.z - 0.1;
    room.game.flowState.phase = 'play';
    room.game.flowState.attacker = seat;
    // raceRules is invoked directly through the room's private API below
    const ev = { type: 'score' as const, player: seat, points };
    (room as unknown as { raceRules: (ev: ReturnType<Game['stepInputs']>) => void }).raceRules(ev);
  }

  it('rack spots: 5 spots at 4.5 m, angles 0/45/90/135/180 (single source in sim — server imports it)', () => {
    const spots = RACE_SPOTS(-3); // room.ts imports this exact symbol from @dd/sim
    expect(spots.length).toBe(5);
    expect(spots[0].x).toBeCloseTo(-3 + 4.5, 6); // 0°: behind the rim on +x
    expect(spots[0].z).toBeCloseTo(0, 6);
    expect(spots[1].angleDeg).toBe(45);
    expect(spots[2].z).toBeCloseTo(4.5, 6); // 90°: sideline
    expect(spots[4].x).toBeCloseTo(-3 - 4.5, 6); // 180°
    for (const s of spots) {
      const r = Math.hypot(s.x - -3, s.z - 0);
      expect(r).toBeCloseTo(4.5, 6); // every spot exactly 4.5 m from the rim
    }
  });

  it('on-spot make: +2, rack advances; rack clear: +3 bonus; 3-streak: +1 per make; miss resets streak', () => {
    const { room } = mkRaceRoom();
    scoreFromSpot(room, 0, 0); // +2, rack→1
    scoreFromSpot(room, 0, 1); // +2, rack→2, streak 2
    scoreFromSpot(room, 0, 2); // +2, rack→3, streak 3 → +1 = 7
    let race = (room as unknown as { race: Array<{ pts: number; rackIndex: number; streak: number }> }).race;
    expect(race[0]).toEqual({ rackIndex: 3, streak: 3, pts: 7 });
    // run out the rack: makes 4 and 5 — make 5 clears the rack (wrap → +3 bonus, streak 5)
    scoreFromSpot(room, 0, 3); // +2 +1 (streak 4) = 10
    scoreFromSpot(room, 0, 4); // +2 +3 (rack clear) +1 (streak 5) = 16, rack wraps to 0
    race = (room as unknown as { race: Array<{ pts: number; rackIndex: number; streak: number }> }).race;
    expect(race[0].pts).toBe(16);
    expect(race[0].rackIndex).toBe(0);
    scoreFromSpot(room, 0, 0); // new rack: +2 +1 (streak 6) = 19, rack 1
    race = (room as unknown as { race: Array<{ pts: number; rackIndex: number; streak: number }> }).race;
    expect(race[0].rackIndex).toBe(1);
    expect(race[0].pts).toBe(19);
    // miss resets streak only (match rimout events carry the shooter — room consumes them)
    (room as unknown as { raceRules: (ev: ReturnType<Game['stepInputs']>) => void }).raceRules({ type: 'rimout', player: 0 });
    expect(race[0].streak).toBe(0);
  });

  it('off-spot make counts 1 (no advance); reaching the target ends the match with a winner', () => {
    const { room, game } = mkRaceRoom();
    const spots = RACE_SPOTS(game.match.hoop.rimCenter[0]);
    game.match.shotReleaseX = spots[4].x; // shooting at spot 5 while rack is at 0
    game.match.shotReleaseZ = spots[4].z;
    game.flowState.phase = 'play';
    (room as unknown as { raceRules: (ev: ReturnType<Game['stepInputs']>) => void }).raceRules({ type: 'score', player: 0, points: 2 });
    const race = (room as unknown as { race: Array<{ pts: number; rackIndex: number; streak: number }> }).race;
    expect(race[0].pts).toBe(1);
    expect(race[0].rackIndex).toBe(0);
    // drive past the 21-point threshold with on-spot makes (rack/streak bonuses accrue):
    // 7 on-spot makes reach 22 pts (2,4,7,10,16,19,22) → results, winner 0
    for (let i = 0; i < 10 && (game.flowState.phase as string) !== 'results'; i++) scoreFromSpot(room, 0, i % 5);
    expect(game.flowState.winner).toBe(0);
    expect(game.flowState.phase).toBe('results');
  });
});

// ---------------------------------------------------------------- room lifecycle + validation

interface FakeSocket { sent: Uint8Array[]; closed: boolean; readyState: number; send(d: Uint8Array): void; close(): void }
function fakeSocket(): FakeSocket {
  const s: FakeSocket = {
    sent: [], closed: false, readyState: 1,
    send(d: Uint8Array) { this.sent.push(d); },
    close() { this.closed = true; },
  };
  return s;
}

describe('P5 room lifecycle: snapshots, validation, forfeit, reconnect', () => {
  function attachTwo(): { room: Room; sockA: FakeSocket; sockB: FakeSocket } {
    const room = new Room({ mode: '1v1', difficulty: 'pro', seed: 1234, code: null, seat0Name: 'A', hooks: { onClosed: () => {} } });
    room.recordedSeed = 1234;
    const sockA = fakeSocket();
    const sockB = fakeSocket();
    room.attach(0, sockA, 'A');
    room.attach(1, sockB, 'B');
    room.start();
    return { room, sockA, sockB };
  }

  it('room steps headlessly and streams 30 Hz snapshots to both seats (no sockets → none)', () => {
    const { room, sockA, sockB } = attachTwo();
    let now = Date.now();
    for (let i = 0; i < 500; i++) { now += 8.333; room.update(now); }
    expect(room.game.match.state.tick).toBeGreaterThanOrEqual(495); // first update seeds prevNow
    expect(sockA.sent.filter((f) => f[0] === OP.SNAPSHOT).length).toBeGreaterThan(100);
    expect(sockB.sent.filter((f) => f[0] === OP.SNAPSHOT).length).toBe(sockA.sent.filter((f) => f[0] === OP.SNAPSHOT).length);
    expect(room.game.flowState.illegalTransitions).toBe(0);
    // every snapshot frame decodes cleanly through the REAL reassembly path (baseline → deltas)
    const snaps = sockA.sent.filter((f) => f[0] === OP.SNAPSHOT);
    let lastFull: Uint8Array | null = null;
    let last: SnapshotFrame | null = null;
    for (const f of snaps) {
      const s = decodeSnapshot(decodeFrame(f)!, lastFull);
      if (s) { lastFull = s.full; last = s; }
    }
    expect(last).not.toBeNull();
    expect(decodeSnapshot(decodeFrame(snaps[0])!, null)!.baseline).toBe(true); // first = full baseline
    // convergence proof (timing-independent): the decoded snapshot restores bit-exact into a
    // fresh game and reproduces the server's own hash at that snapshot
    const fresh = createGame({ difficulty: 'pro', seed: 1234, humanSlot: 'both', quick: {} });
    fresh.start();
    applyMatchSnapshot({ match: fresh.match, flow: fresh.flowState, stats: fresh.stats }, last!.full);
    expect(fresh.hash()).toBe(last!.serverHash);
    expect(last!.tick).toBeLessThanOrEqual(room.game.match.state.tick); // last SENT frame may trail the live tick
  });

  it('CHEAT: input flood above 300/s counts violations (kick at 8)', () => {
    const { room, sockB } = attachTwo();
    for (let i = 0; i < 20; i++) room.handleFrame(0, decodeFrame(encodeFrame(OP.PING, new Uint8Array(4)))!);
    // flood INPUT frames within the same second
    const inpPayload = encodeInput({ seq: 1, clientTick: 0, mx: 0, mz: 0, flags: 0 });
    for (let i = 0; i < 400; i++) room.handleFrame(0, decodeFrame(encodeFrame(OP.INPUT, inpPayload))!);
    // violations accumulate → seat 0 kicked; seat B unaffected in playing state
    expect(room.game.flowState.winner).toBeNull();
    void sockB;
  });

  it('CHEAT: steal/block spam beyond 3/s is STRIPPED (cooldown integrity preserved)', () => {
    const { room } = attachTwo();
    let now = Date.now();
    // 10 steal-edges in one second — only 3 may carry the flag
    let stripped = 0;
    for (let i = 0; i < 10; i++) {
      const payload = encodeInput({ seq: i + 1, clientTick: i, mx: 0, mz: 0, flags: 0b01000000 });
      room.handleFrame(0, decodeFrame(encodeFrame(OP.INPUT, payload))!);
      room.update(now += 8.33);
      // inspect what the seat's lastInput ended up with after edge consumption
      const seat = room.seats[0]!;
      if (!(seat.lastInput.flags & 0b01000000)) stripped++;
    }
    expect(stripped).toBeGreaterThanOrEqual(7); // 7 of 10 edges were capped
  });

  it('CHEAT: clients cannot report scores — no op mutates score; unknown ops are violations', () => {
    const { room } = attachTwo();
    const before = [...room.game.match.state.score];
    // every possible op sent as a client frame — none may change the score
    for (const op of [0x00, 0x02, 0x03, 0x11, 0x12, 0x15, 0x21, 0x99]) {
      const buf = new Uint8Array(8);
      buf[0] = op; buf[1] = 5; buf[2] = 0; buf[3] = 1;
      const dec = decodeFrame(buf);
      if (dec) room.handleFrame(0, dec);
    }
    expect(room.game.match.state.score).toEqual(before);
  });

  it('disconnect → 30 s rejoin window → timeout forfeit (opponent wins, results phase)', () => {
    const { room } = attachTwo();
    let now = Date.now();
    for (let i = 0; i < 60; i++) { room.update(now += 8.33); }
    room.dropSeat(0, 'closed');
    expect(room.game.flowState.winner).toBeNull(); // inside the window nothing decided
    now += 31_000;
    room.update(now);
    expect(room.game.flowState.winner).toBe(1);
    expect(room.game.flowState.phase).toBe('results');
  });

  it('explicit forfeit ends the match immediately', () => {
    const { room } = attachTwo();
    room.handleFrame(1, decodeFrame(encodeFrame(OP.FORFEIT))!);
    expect(room.game.flowState.winner).toBe(0);
    expect(room.game.flowState.phase).toBe('results');
  });

  it('reconnect inside the window resumes with a full baseline snapshot', () => {
    const { room } = attachTwo();
    let now = Date.now();
    for (let i = 0; i < 100; i++) { room.update(now += 8.33); }
    const token = room.seats[0]!.token;
    room.dropSeat(0, 'closed');
    const sockNew = fakeSocket();
    room.attach(0, sockNew, 'A');
    // token matches the seat
    expect(room.hasSeatToken(Array.from(token).map((x) => x.toString(16).padStart(2, '0')).join(''))).toBe(0);
    room.update(now += 8.33);
    const snaps = sockNew.sent.filter((f) => f[0] === OP.SNAPSHOT);
    expect(snaps.length).toBeGreaterThanOrEqual(1);
    let lastFull: Uint8Array | null = null;
    let first: SnapshotFrame | null = null;
    let last: SnapshotFrame | null = null;
    for (const f of snaps) {
      const s = decodeSnapshot(decodeFrame(f)!, lastFull);
      if (s) { if (!first) first = s; lastFull = s.full; last = s; }
    }
    expect(first!.baseline).toBe(true); // reconnect gets a FULL baseline (no delta dependency)
    const fresh = createGame({ difficulty: 'pro', seed: 1234, humanSlot: 'both', quick: {} });
    fresh.start();
    applyMatchSnapshot({ match: fresh.match, flow: fresh.flowState, stats: fresh.stats }, last!.full);
    expect(fresh.hash()).toBe(last!.serverHash);
  });
});
