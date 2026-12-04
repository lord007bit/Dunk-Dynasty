import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import http from 'node:http';
import WebSocket, { WebSocketServer } from 'ws';
import { NetManager } from '../../packages/server/src/net/manager';
import { Room } from '../../packages/server/src/net/room';
import { OP, HELLO_MODE, MAX_FRAME, PROTO_VERSION, decodeFrame, decodeSnapshot, decodeWelcomePayload, encodeFrame, encodeHello, type WelcomeInfo } from '@dd/net';
import { applyMatchSnapshot, createGame } from '@dd/sim';

type Peer = { ws: WebSocket; messages: Uint8Array[]; closed: Promise<number> };
let server: http.Server;
let wss: WebSocketServer;
let manager: NetManager;
let port: number;
let peers: Peer[];

async function waitFor(fn: () => boolean, ms = 3000): Promise<void> {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) throw new Error('timed out waiting for condition');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}
async function connect(origin?: string): Promise<Peer> {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/net`, origin ? { origin } : undefined);
  const messages: Uint8Array[] = [];
  ws.on('message', (data) => messages.push(new Uint8Array(data as Buffer)));
  ws.on('error', () => {});
  const closed = new Promise<number>((resolve) => ws.once('close', resolve));
  const peer = { ws, messages, closed };
  peers.push(peer);
  await new Promise<void>((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
  return peer;
}
function send(peer: Peer, op: number, payload?: Uint8Array): void { peer.ws.send(encodeFrame(op, payload)); }
function hello(peer: Peer, mode: number, code = '', name = 'player'): void {
  send(peer, OP.HELLO, encodeHello({ ver: PROTO_VERSION, mode, difficulty: 1, code, name }));
}
async function take(peer: Peer, op: number): Promise<Uint8Array> {
  await waitFor(() => peer.messages.some((m) => m[0] === op));
  return peer.messages.splice(peer.messages.findIndex((m) => m[0] === op), 1)[0];
}
async function welcome(peer: Peer): Promise<WelcomeInfo> {
  const f = decodeFrame(await take(peer, OP.WELCOME))!;
  return decodeWelcomePayload(f.dv, f.off, f.len)!;
}
async function pair(): Promise<[Peer, Peer, WelcomeInfo, WelcomeInfo]> {
  const a = await connect(); const b = await connect();
  hello(a, HELLO_MODE.QUEUE_1V1, '', 'Alice'); hello(b, HELLO_MODE.QUEUE_1V1, '', 'Bob');
  return [a, b, await welcome(a), await welcome(b)];
}

beforeEach(async () => {
  peers = []; manager = new NetManager(); server = http.createServer();
  wss = new WebSocketServer({ server, maxPayload: MAX_FRAME, perMessageDeflate: false });
  wss.on('connection', (ws, req) => manager.addSocket(ws, req.headers.origin, req.headers.host, req.socket.remoteAddress));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as { port: number }).port;
});
afterEach(async () => {
  manager.stop();
  for (const peer of peers) peer.ws.terminate();
  for (const socket of wss.clients) socket.terminate();
  await new Promise<void>((resolve) => wss.close(() => resolve()));
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe('R2 real WebSocket protocol and lifecycle', () => {
  it('isolates malformed empty/truncated PING from a second healthy match', async () => {
    const [bad, other] = await pair();
    const [healthyA, healthyB] = await pair();
    expect(manager.rooms.size).toBe(2);
    send(bad, OP.PING);
    expect(await bad.closed).toBe(1008);
    send(healthyB, OP.PONG, new Uint8Array(4)); // reserved probe reply is safe
    const ping = new Uint8Array([4, 3, 2, 1]);
    send(healthyA, OP.PING, ping);
    const pong = decodeFrame(await take(healthyA, OP.PONG))!;
    expect(Array.from(new Uint8Array(pong.dv.buffer, pong.dv.byteOffset + pong.off, pong.len))).toEqual(Array.from(ping));
    expect(healthyB.ws.readyState).toBe(WebSocket.OPEN);
    expect(other.ws.readyState).toBe(WebSocket.OPEN);
    const short = await connect();
    short.ws.send(new Uint8Array([OP.PING, 4, 0, 1]));
    expect(await short.closed).toBe(1008);
    expect(manager.rooms.size).toBe(2);
  });

  it('rejects all client-inappropriate opcodes, wrong payload lengths, trailing bytes, text and transport oversize', async () => {
    const invalid = [
      [OP.JUNK, 0], [OP.HELLO, 0], [OP.WELCOME, 0], [OP.GO, 0], [OP.INPUT, 10],
      [OP.SNAPSHOT, 0], [OP.EVENT, 0], [OP.DISCONNECT, 1], [OP.FORFEIT, 1],
      [OP.RECONNECT, 15], [OP.PING, 0], [OP.PONG, 3], [0x99, 0],
    ];
    for (const [op, size] of invalid) {
      const p = await connect(); send(p, op, new Uint8Array(size));
      expect(await p.closed, `op ${op}`).toBe(1008);
    }
    const trailing = await connect(); trailing.ws.send(new Uint8Array([OP.FORFEIT, 0, 0, 99]));
    expect(await trailing.closed).toBe(1008);
    const text = await connect(); text.ws.send('hello'); expect(await text.closed).toBe(1008);
    const huge = await connect(); huge.ws.send(Buffer.alloc(MAX_FRAME + 1)); expect(await huge.closed).toBe(1009);
    const live = await connect(); hello(live, HELLO_MODE.VS_AI_1V1); expect((await welcome(live)).seat).toBe(0);
  });

  it('rejects out-of-range input axes and malformed HELLO padding', async () => {
    const [a, b] = await pair();
    const input = new Uint8Array(11); new DataView(input.buffer).setInt16(6, 1001, true);
    send(a, OP.INPUT, input); expect(await a.closed).toBe(1008);
    expect(b.ws.readyState).toBe(WebSocket.OPEN);
    const p = await connect();
    const h = encodeHello({ ver: PROTO_VERSION, mode: HELLO_MODE.QUEUE_1V1, code: '', difficulty: 1, name: 'P' });
    h[h.length - 1] = 1; send(p, OP.HELLO, h);
    expect(await p.closed).toBe(1008);
  });

  it('rejects truncated frames for every possible opcode over real sockets', async () => {
    const [healthyA, healthyB] = await pair();
    for (let op = 0; op < 256; op++) {
      const peer = await connect();
      peer.ws.send(new Uint8Array([op, 1, 0]));
      expect(await peer.closed, `opcode ${op}`).toBe(1008);
    }
    send(healthyA, OP.PING, new Uint8Array(4)); await take(healthyA, OP.PONG);
    expect(healthyB.ws.readyState).toBe(WebSocket.OPEN);
  });

  it('handles three waiters, cancellation, repeated HELLO and private room capacity', async () => {
    const a = await connect(); const b = await connect(); const c = await connect();
    hello(a, HELLO_MODE.QUEUE_1V1); hello(b, HELLO_MODE.QUEUE_1V1); hello(c, HELLO_MODE.QUEUE_1V1);
    await welcome(a); await welcome(b); await take(c, OP.EVENT);
    const d = await connect(); hello(d, HELLO_MODE.QUEUE_1V1);
    await welcome(c); await welcome(d); expect(manager.rooms.size).toBe(2);
    const cancel = await connect(); hello(cancel, HELLO_MODE.QUEUE_RACE); await take(cancel, OP.EVENT);
    send(cancel, OP.DISCONNECT); expect(await cancel.closed).toBe(1000);
    const queued = await connect(); hello(queued, HELLO_MODE.QUEUE_RACE); await take(queued, OP.EVENT);
    hello(queued, HELLO_MODE.QUEUE_RACE); expect(await queued.closed).toBe(1008);
    const creator = await connect(); hello(creator, HELLO_MODE.CREATE_ROOM); const w = await welcome(creator);
    expect(w.code).toHaveLength(6);
    const joiner = await connect(); hello(joiner, HELLO_MODE.JOIN_ROOM, w.code); expect((await welcome(joiner)).seat).toBe(1);
    const extra = await connect(); hello(extra, HELLO_MODE.JOIN_ROOM, w.code); expect(await extra.closed).toBe(1008);
    expect(creator.ws.readyState).toBe(WebSocket.OPEN);
  });

  it('rejects live-seat takeover, rotates tokens on reconnect, rejects replay and expiry', async () => {
    const [a, b, wa] = await pair();
    const hijack = await connect(); send(hijack, OP.RECONNECT, wa.token); expect(await hijack.closed).toBe(1008);
    a.ws.close(); await a.closed;
    await waitFor(() => [...manager.rooms.values()][0].seats[wa.seat as 0 | 1]!.disconnectAt > 0);
    const rejoin = await connect(); send(rejoin, OP.RECONNECT, wa.token); const rotated = await welcome(rejoin);
    expect(rotated.seat).toBe(wa.seat); expect(Buffer.from(rotated.token).equals(Buffer.from(wa.token))).toBe(false);
    const replay = await connect(); send(replay, OP.RECONNECT, wa.token); expect(await replay.closed).toBe(1008);
    rejoin.ws.close(); await rejoin.closed;
    const room = [...manager.rooms.values()][0];
    await waitFor(() => room.seats[wa.seat as 0 | 1]!.disconnectAt > 0);
    room.seats[wa.seat as 0 | 1]!.disconnectAt = Date.now() - 30_001;
    const expired = await connect(); send(expired, OP.RECONNECT, rotated.token); expect(await expired.closed).toBe(1008);
    expect(b.ws.readyState).toBe(WebSocket.OPEN);
  });

  it('broadcasts identical authoritative forfeit results to both real clients once', async () => {
    const [a, b] = await pair();
    const room = [...manager.rooms.values()][0];
    room.game.flowState.phase = 'beat';
    a.messages.length = 0; b.messages.length = 0;
    send(a, OP.FORFEIT);
    const readResult = async (peer: Peer) => {
      const frame = decodeFrame(await take(peer, OP.SNAPSHOT))!;
      const snap = decodeSnapshot(frame, null)!;
      const game = createGame({ difficulty: 'pro', seed: 1, humanSlot: 'both' });
      applyMatchSnapshot({ match: game.match, flow: game.flowState, stats: game.stats }, snap.full);
      return { phase: game.flowState.phase, winner: game.flowState.winner, score: game.match.state.score };
    };
    const [ra, rb] = await Promise.all([readResult(a), readResult(b)]);
    expect(ra).toEqual(rb); expect(ra.phase).toBe('results');
    const originalWinner = room.game.flowState.winner;
    send(b, OP.FORFEIT); await new Promise((resolve) => setTimeout(resolve, 20));
    expect(room.game.flowState.winner).toBe(originalWinner);
  });

  for (const phase of ['intro', 'countdown', 'play', 'beat'] as const) {
    for (const action of ['forfeit', 'timeout'] as const) {
      it(`real socket ${action} during ${phase} sends authoritative results`, async () => {
        const [a, b, wa] = await pair();
        const room = [...manager.rooms.values()][0];
        room.game.flowState.phase = phase;
        a.messages.length = 0; b.messages.length = 0;
        if (action === 'forfeit') send(a, OP.FORFEIT);
        else {
          a.ws.close(); await a.closed;
          const seat = room.seats[wa.seat as 0 | 1]!;
          await waitFor(() => seat.disconnectAt > 0);
          seat.disconnectAt = Date.now() - 30_001;
        }
        await waitFor(() => room.game.flowState.phase === 'results');
        const frame = decodeFrame(await take(b, OP.SNAPSHOT))!;
        const snap = decodeSnapshot(frame, null)!;
        const game = createGame({ difficulty: 'pro', seed: 1, humanSlot: 'both' });
        applyMatchSnapshot({ match: game.match, flow: game.flowState, stats: game.stats }, snap.full);
        expect(game.flowState.phase).toBe('results');
        expect(game.flowState.winner).toBe(1 - wa.seat);
        expect(room.game.flowState.illegalTransitions).toBe(0);
      });
    }
  }

  it('bounds per-address connections and expires incomplete handshakes', async () => {
    const first = await connect();
    const state = [...(manager as unknown as { conns: Set<{ openedAt: number }> }).conns][0];
    state.openedAt = Date.now() - 10_001;
    expect(await first.closed).toBe(1008);
    for (let i = 0; i < 30; i++) await connect();
    const excess = await connect();
    expect(await excess.closed).toBe(1013);
    expect(manager.tickStats().conns).toBeLessThanOrEqual(30);
  });

  it('expires idle room connections while leaving the other seat alive', async () => {
    const [a, b] = await pair();
    const states = [...(manager as unknown as { conns: Set<{ ws: WebSocket; lastMessageAt: number }> }).conns];
    const target = states[0];
    target.lastMessageAt = Date.now() - 60_001;
    await waitFor(() => a.ws.readyState !== WebSocket.OPEN || b.ws.readyState !== WebSocket.OPEN);
    expect([a.ws.readyState, b.ws.readyState].filter((state) => state === WebSocket.OPEN)).toHaveLength(1);
  });

  it('enforces frame rate without harming another room', async () => {
    const [a, b] = await pair(); const flood = await connect();
    hello(flood, HELLO_MODE.VS_AI_1V1); await welcome(flood);
    for (let i = 0; i < 300; i++) send(flood, OP.PING, new Uint8Array(4));
    expect(await flood.closed).toBe(1008);
    send(a, OP.PING, new Uint8Array(4)); await take(a, OP.PONG);
    expect(b.ws.readyState).toBe(WebSocket.OPEN);
  });
});

describe('R2 legal finalization paths', () => {
  for (const phase of ['intro', 'countdown', 'play', 'beat', 'results'] as const) {
    for (const action of ['forfeit', 'timeout'] as const) {
      it(`${action} in ${phase} finalizes at most once with a stable winner`, () => {
        const final: Array<Parameters<NonNullable<ConstructorParameters<typeof Room>[0]['hooks']['onFinalized']>>[0]> = [];
        const room = new Room({ mode: '1v1', difficulty: 'pro', seed: 1, code: null, seat0Name: 'A', hooks: { onClosed: () => {}, onFinalized: (v) => final.push(v) } });
        const socket = { readyState: 1, send: () => {}, close: () => {} };
        room.attach(0, socket, 'A'); room.attach(1, socket, 'B');
        room.game.flowState.phase = phase;
        if (phase === 'results') { room.game.flowState.winner = 1; room.update(Date.now()); }
        if (action === 'timeout') { room.dropSeat(0, 'closed'); room.seats[0]!.disconnectAt = Date.now() - 31_000; room.update(Date.now()); }
        else room.forfeit(0, 'forfeit');
        room.forfeit(1, 'duplicate'); room.update(Date.now() + 1);
        expect(room.game.flowState.phase).toBe('results');
        expect(room.game.flowState.winner).toBe(1);
        expect(room.game.flowState.illegalTransitions).toBe(0);
        expect(final).toHaveLength(1); expect(final[0].winner).toBe(1);
        expect(final[0].names).toEqual(['A', 'B']); expect(final[0].aiSeats).toEqual([false, false]);
        expect(final[0].mode).toBe('1v1'); expect(Object.isFrozen(final[0].stats[0])).toBe(true);
      });
    }
  }
});
