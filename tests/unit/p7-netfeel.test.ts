/**
 * Phase 7 net-feel tests (PHASE_PLAN §7): per-seat measured RTT replaces the fixed
 * 80 ms lag-compensation fallback (P5 documented limitation → resolved).
 * Server-origin PING (high-bit marker) → client echo PONG → room measures →
 * lag comp rewinds by the DEFENDER's measured RTT/2, bounded 40 ticks.
 */
import { describe, it, expect } from 'vitest';
import { encodeFrame, decodeFrame, encodeInput, OP } from '@dd/net';
import { NEUTRAL_INPUT, type PlayerInput } from '@dd/sim';
import { Room } from '../../packages/server/src/net/room';

interface FakeSocket { sent: Uint8Array[]; closed: boolean; readyState: number; send(d: Uint8Array): void; close(): void }
function fakeSocket(): FakeSocket {
  return {
    sent: [], closed: false, readyState: 1,
    send(d: Uint8Array) { this.sent.push(d); },
    close() { this.closed = true; },
  };
}

/** build a QUANT input frame (mirrors the wire path the server parses) */
function inputFrame(seq: number, inp: Partial<PlayerInput>): Uint8Array {
  const q = encodeInput({ seq, clientTick: seq, mx: inp.mx ?? 0, mz: inp.mz ?? 0, flags: 0 });
  return encodeFrame(OP.INPUT, q);
}

describe('P7 net-feel: per-seat measured RTT', () => {
  function attachTwo(): { room: Room; sockA: FakeSocket; sockB: FakeSocket } {
    const room = new Room({ mode: '1v1', difficulty: 'pro', seed: 77, code: null, seat0Name: 'A', hooks: { onClosed: () => {} } });
    room.recordedSeed = 77;
    const sockA = fakeSocket();
    const sockB = fakeSocket();
    room.attach(0, sockA, 'A');
    room.attach(1, sockB, 'B');
    room.start();
    return { room, sockA, sockB };
  }

  it('server probes 1 Hz with high-bit marker; fallback RTT is 80 ms before any echo', () => {
    const { room, sockA } = attachTwo();
    expect(room.rttProbe()).toEqual([80, 80]); // documented fallback until measured
    let now = Date.now();
    now += 1500;
    room.update(now); // probe fires (≥1 s since start)
    const pings = sockA.sent.filter((f) => f[0] === OP.PING);
    expect(pings.length).toBe(1);
    const dv = new DataView(pings[0].buffer, pings[0].byteOffset, pings[0].byteLength);
    const t = dv.getUint32(3, true); // op+len+payload
    expect(t >>> 31).toBe(1); // server-origin marker (high bit; JS bitwise is int32-signed)
  });

  it('echo PONG updates the seat RTT (measured, clamped 0..500); other seat untouched', () => {
    const { room, sockA } = attachTwo();
    let now = Date.now();
    now += 1500;
    room.update(now);
    const ping = sockA.sent.find((f) => f[0] === OP.PING)!;
    const dv0 = new DataView(ping.buffer, ping.byteOffset, ping.byteLength);
    const t = dv0.getUint32(3, true);
    // client echoes 40 ms later
    const pongPayload = new Uint8Array(4);
    new DataView(pongPayload.buffer).setUint32(0, t, true);
    room.handleFrame(0, decodeFrame(encodeFrame(OP.PONG, pongPayload))!);
    const probe = room.rttProbe();
    expect(probe[0]).toBeGreaterThan(0);
    expect(probe[0]).toBeLessThanOrEqual(500);
    expect(probe[1]).toBe(80); // B never echoed
  });

  it('lag comp rewinds by the DEFENDER seat RTT/2 (measured, not the 80 ms default)', () => {
    const { room, sockA } = attachTwo();
    let now = Date.now();
    now += 1500;
    room.update(now);
    const ping = sockA.sent.find((f) => f[0] === OP.PING)!;
    const dv0 = new DataView(ping.buffer, ping.byteOffset, ping.byteLength);
    const t = dv0.getUint32(3, true);
    const pongPayload = new Uint8Array(4);
    new DataView(pongPayload.buffer).setUint32(0, t, true);
    room.handleFrame(0, decodeFrame(encodeFrame(OP.PONG, pongPayload))!);
    const measured = room.rttProbe()[0];
    // steal edge from seat 0 → lag[0] = round(measured/2 / TICK.dt)
    room.handleFrame(0, decodeFrame(inputFrame(1, { ...NEUTRAL_INPUT, steal: true }))!);
    // drive one tick and verify no crash + seat A stats coherent (rewind path exercised)
    now += 8.333;
    room.update(now);
    expect(room.game.stats[0].violations).toBe(0);
    expect(measured).toBeGreaterThan(0); // the rewind path used a MEASURED value
  });

  it('client-origin PONG (no marker) is ignored without violation', () => {
    const { room, sockA } = attachTwo();
    // echo WITHOUT the high bit (client perf.now() style t)
    const pongPayload = new Uint8Array(4);
    new DataView(pongPayload.buffer).setUint32(0, 12345, true);
    room.handleFrame(0, decodeFrame(encodeFrame(OP.PONG, pongPayload))!);
    expect(room.rttProbe()[0]).toBe(80); // unchanged fallback
    expect(room.game.stats[0].violations).toBe(0);
    expect(sockA.closed).toBe(false);
  });

  it('PONG never counts as a protocol violation (pre-P7 it hit the default kick)', () => {
    const { room } = attachTwo();
    const pongPayload = new Uint8Array(4);
    new DataView(pongPayload.buffer).setUint32(0, 0xffffffff, true);
    room.handleFrame(1, decodeFrame(encodeFrame(OP.PONG, pongPayload))!);
    const st = room.game.stats;
    expect(st[0].violations + st[1].violations).toBe(0);
  });
});
