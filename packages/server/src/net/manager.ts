/**
 * packages/server/net/manager.ts — WebSocket entry, matchmaking, room lifecycle (G.2/G.3).
 *
 * One /net WebSocketServer. Per-connection state machine:
 *   HELLO(QUEUE_1V1|QUEUE_RACE) → queue → pair → Room(seat) → WELCOME+GO
 *   HELLO(CREATE_ROOM)          → Room with 6-char code → WELCOME (seat 0) → GO when both seats filled (or vs-AI start)
 *   HELLO(JOIN_ROOM {code})     → attach to code room's free seat → WELCOME → GO
 *   HELLO(VS_AI_1V1|VS_AI_RACE) → instant room with an AI seat → WELCOME → GO
 *   RECONNECT {token}           → reattach within the 30 s window → baseline snapshot
 * Hardening step 1 (G.2): origin check (browser origins must match the server host or the
 * preview domain), frame-size cap, per-connection frame rate, unknown-op violations.
 * Clients can never report scores: no such op exists (negative-test asserted).
 */
import type { WebSocket } from 'ws';
import {
  OP, HELLO_MODE, DISCONNECT_REASON, PROTO_VERSION, MAX_FRAME,
  encodeFrame, decodeFrame, decodeHelloPayload, encodeEvent,
} from '@dd/net';
import type { DifficultyName } from '@dd/sim';
import { Room } from './room';

const DIFFS: DifficultyName[] = ['rookie', 'pro', 'allstar', 'legend'];
const MAX_ROOMS = 40;
const MAX_SOCKETS = 100;
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** dev/e2e override: DD_NET_QUICK="targetScore,capS" shortens ALL rooms (documented in
 *  SPEC_NETCODE; production leaves it unset → RULES defaults + race 21) */
function quickFromEnv(): { targetScore?: number; matchCapS?: number } | undefined {
  const raw = process.env.DD_NET_QUICK;
  if (!raw) return undefined;
  const [t, c] = raw.split(',').map((x) => parseInt(x, 10));
  return { targetScore: Number.isFinite(t) ? t : undefined, matchCapS: Number.isFinite(c) ? c : undefined };
}

interface ConnState {
  ws: WebSocket;
  room: Room | null;
  seat: 0 | 1 | null;
  framesThisSecond: number;
  windowStart: number;
  helloed: boolean;
}

export class NetManager {
  rooms = new Map<string, Room>();
  private conns = new Set<ConnState>();
  private queue1v1: ConnState[] = [];
  private queueRace: ConnState[] = [];
  private loopTimer: ReturnType<typeof setInterval> | null = null;
  stats = { roomsSpawned: 0, matchesPaired: 0, rejectedOrigin: 0, violationsTotal: 0 };

  /** origin check (server hardening step 1): browser origins must match the served host or
   *  the preview domain; non-browser clients (no Origin header) are allowed for the
   *  net-sim harness. Override with DD_NET_ALLOW_ORIGIN=a.b.c (comma-separated). */
  originOk(origin: string | undefined, host: string | undefined): boolean {
    if (!origin) return true; // headless harness / same-process clients
    let originHost: string;
    try {
      originHost = new URL(origin).host;
    } catch {
      return false;
    }
    if (!originHost) return false;
    const extra = (process.env.DD_NET_ALLOW_ORIGIN ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    for (const allowed of [host ?? '', 'localhost', '127.0.0.1', ...extra]) {
      if (allowed && originHost === allowed) return true;
      // preview hosts: 4173-<sandbox>.e2b.app and siblings (any port prefix)
      if (allowed && originHost.endsWith('.e2b.app') && host?.endsWith('.e2b.app')) return true;
    }
    return false;
  }

  addSocket(ws: WebSocket, origin: string | undefined, host: string | undefined): ConnState | null {
    if (!this.originOk(origin, host)) {
      this.stats.rejectedOrigin++;
      ws.close(1008, 'origin rejected');
      return null;
    }
    if (this.conns.size >= MAX_SOCKETS) {
      ws.close(1013, 'server full');
      return null;
    }
    const st: ConnState = { ws, room: null, seat: null, framesThisSecond: 0, windowStart: Date.now(), helloed: false };
    this.conns.add(st);
    ws.on('message', (data: Buffer) => this.onMessage(st, new Uint8Array(data)));
    ws.on('close', () => this.onClose(st));
    this.startLoop();
    return st;
  }

  private onMessage(st: ConnState, bytes: Uint8Array): void {
    const now = Date.now();
    if (now - st.windowStart > 1000) { st.windowStart = now; st.framesThisSecond = 0; }
    st.framesThisSecond++;
    if (st.framesThisSecond > 400) { this.kick(st, 'frame rate'); return; }
    if (bytes.length > MAX_FRAME) { this.kick(st, 'oversized frame'); return; }
    const frame = decodeFrame(bytes);
    if (!frame) { this.kick(st, 'malformed frame'); return; }

    // reconnect path (no HELLO required)
    if (frame.op === OP.RECONNECT) {
      const token = Array.from(bytes.subarray(frame.off, frame.off + 16)).map((x) => x.toString(16).padStart(2, '0')).join('');
      const found = this.findByToken(token);
      if (found) {
        this.removeFromQueues(st); // never leave a stale queue entry behind a reattached socket
        st.room = found.room;
        st.seat = found.seat;
        found.room.attach(found.seat, st.ws, found.room.seats[found.seat]?.name ?? 'player');
      } else {
        st.ws.send(toBuf(encodeFrame(OP.DISCONNECT, new Uint8Array([DISCONNECT_REASON.ROOM_GONE]))));
      }
      return;
    }

    if (frame.op === OP.HELLO) {
      const h = decodeHelloPayload(frame.dv, frame.off, frame.len);
      if (!h || h.ver !== PROTO_VERSION) { this.kick(st, 'bad hello'); return; }
      st.helloed = true;
      this.dispatchHello(st, h.mode, h.code, DIFFS[h.difficulty] ?? 'pro', h.name);
      return;
    }

    if (st.room && st.seat !== null) {
      st.room.handleFrame(st.seat, frame);
      return;
    }
    this.kick(st, 'frame before hello/room');
  }

  private dispatchHello(st: ConnState, mode: number, code: string, diff: DifficultyName, name: string): void {
    if (this.rooms.size >= MAX_ROOMS) { this.kick(st, 'server full'); return; }
    switch (mode) {
      case HELLO_MODE.QUEUE_1V1:
      case HELLO_MODE.QUEUE_RACE: {
        const q = mode === HELLO_MODE.QUEUE_1V1 ? this.queue1v1 : this.queueRace;
        st.ws.send(toBuf(encodeFrame(OP.EVENT, encodeEvent(0, 0, 0, 'queued'))));
        const partnerIdx = q.findIndex((c) => c !== st && c.room === null && c.ws.readyState === 1);
        if (partnerIdx >= 0) {
          const partner = q.splice(partnerIdx, 1)[0];
          q.splice(q.indexOf(st), 1);
          this.spawnMatch(mode === HELLO_MODE.QUEUE_1V1 ? '1v1' : 'race', diff, st, partner, name);
        } else if (!q.includes(st)) {
          q.push(st);
        }
        break;
      }
      case HELLO_MODE.CREATE_ROOM: {
        const seed = (Math.random() * 0xffffffff) >>> 0;
        const room = new Room({ mode: '1v1', difficulty: diff, seed, code: makeCode(), seat0Name: name, hooks: { onClosed: (id) => this.closeRoom(id) }, quick: quickFromEnv() });
        room.recordedSeed = seed;
        this.rooms.set(room.id, room);
        this.stats.roomsSpawned++;
        st.room = room;
        st.seat = 0;
        room.attach(0, st.ws, name);
        break;
      }
      case HELLO_MODE.JOIN_ROOM: {
        const room = [...this.rooms.values()].find((r) => r.code === code.toUpperCase() && r.overAtNull());
        if (!room) {
          st.ws.send(toBuf(encodeFrame(OP.DISCONNECT, new Uint8Array([DISCONNECT_REASON.ROOM_GONE]))));
          return;
        }
        const seat = room.freeSeat();
        if (seat === null) {
          st.ws.send(toBuf(encodeFrame(OP.DISCONNECT, new Uint8Array([DISCONNECT_REASON.ROOM_GONE]))));
          return;
        }
        st.room = room;
        st.seat = seat;
        room.attach(seat, st.ws, name);
        if (room.humanCount() === 2) room.start();
        break;
      }
      case HELLO_MODE.VS_AI_1V1:
      case HELLO_MODE.VS_AI_RACE: {
        const roomMode = mode === HELLO_MODE.VS_AI_1V1 ? '1v1' as const : 'race' as const;
        const seed = (Math.random() * 0xffffffff) >>> 0;
        const room = new Room({ mode: roomMode, difficulty: diff, seed, code: null, seat0Name: name, aiSeat: 1, hooks: { onClosed: (id) => this.closeRoom(id) }, quick: quickFromEnv() });
        room.recordedSeed = seed;
        this.rooms.set(room.id, room);
        this.stats.roomsSpawned++;
        st.room = room;
        st.seat = 0;
        room.attach(0, st.ws, name);
        room.start();
        break;
      }
      case HELLO_MODE.PRACTICE: {
        // practice is client-local; the room exists only to satisfy the handshake contract
        const seed = (Math.random() * 0xffffffff) >>> 0;
        const room = new Room({ mode: 'race', difficulty: diff, seed, code: null, seat0Name: name, aiSeat: 1, hooks: { onClosed: (id) => this.closeRoom(id) }, quick: quickFromEnv() });
        room.recordedSeed = seed;
        this.rooms.set(room.id, room);
        st.room = room;
        st.seat = 0;
        room.attach(0, st.ws, name);
        break;
      }
      default:
        this.kick(st, 'bad hello mode');
    }
  }

  private spawnMatch(mode: '1v1' | 'race', diff: DifficultyName, a: ConnState, b: ConnState, nameA: string): void {
    const seed = (Math.random() * 0xffffffff) >>> 0;
    const room = new Room({ mode, difficulty: diff, seed, code: null, seat0Name: nameA, hooks: { onClosed: (id) => this.closeRoom(id) }, quick: quickFromEnv() });
    room.recordedSeed = seed;
    this.rooms.set(room.id, room);
    this.stats.roomsSpawned++;
    this.stats.matchesPaired++;
    a.room = room; a.seat = 0;
    b.room = room; b.seat = 1;
    room.attach(0, a.ws, nameA);
    room.attach(1, b.ws, 'player 2');
    room.start();
  }

  private findByToken(tokenHex: string): { room: Room; seat: 0 | 1 } | null {
    for (const room of this.rooms.values()) {
      const seat = room.hasSeatToken(tokenHex);
      if (seat !== null) return { room, seat };
    }
    return null;
  }

  private kick(st: ConnState, why: string): void {
    this.stats.violationsTotal++;
    if (st.room && st.seat !== null) st.room.violate(st.seat, why);
    st.ws.send(toBuf(encodeFrame(OP.DISCONNECT, new Uint8Array([DISCONNECT_REASON.VIOLATIONS]))));
    st.ws.close(1008, why);
    this.conns.delete(st);
    this.removeFromQueues(st);
  }

  private removeFromQueues(st: ConnState): void {
    const i1 = this.queue1v1.indexOf(st);
    if (i1 >= 0) this.queue1v1.splice(i1, 1);
    const i2 = this.queueRace.indexOf(st);
    if (i2 >= 0) this.queueRace.splice(i2, 1);
  }

  private onClose(st: ConnState): void {
    this.conns.delete(st);
    this.removeFromQueues(st);
    if (st.room && st.seat !== null) st.room.disconnectLater(st.seat, st.ws);
  }

  private closeRoom(id: string): void {
    const room = this.rooms.get(id);
    if (!room) return;
    for (const seat of [0, 1] as const) {
      const s = room.seats[seat];
      if (s?.socket) { try { s.socket.close(1000); } catch { /* already closed */ } }
    }
    this.rooms.delete(id);
  }

  /** global room loop: 2 ms pacing, per-room 120 Hz accumulator inside Room.update */
  private startLoop(): void {
    if (this.loopTimer) return;
    this.loopTimer = setInterval(() => {
      const now = Date.now();
      for (const room of [...this.rooms.values()]) room.update(now);
      // pair queues that grew since last pass (single-queue fallback after 5 s — G.3 band)
      for (const [q, mode] of [[this.queue1v1, '1v1'], [this.queueRace, 'race']] as Array<[ConnState[], '1v1' | 'race']>) {
        while (q.length >= 2) {
          const a = q.shift()!;
          const b = q.shift()!;
          if (a.ws.readyState === 1 && b.ws.readyState === 1) {
            this.spawnMatch(mode, 'pro', a, b, 'player');
          }
        }
      }
    }, 2);
  }

  stop(): void {
    if (this.loopTimer) { clearInterval(this.loopTimer); this.loopTimer = null; }
    for (const st of this.conns) {
      try { st.ws.send(toBuf(encodeFrame(OP.DISCONNECT, new Uint8Array([DISCONNECT_REASON.SHUTDOWN])))); } catch { /* gone */ }
    }
  }

  tickStats(): { rooms: number; conns: number; avgTickMs: number } {
    let samples = 0, count = 0;
    for (const room of this.rooms.values()) {
      samples += room.tickMsSamples;
      count += room.tickMsCount;
    }
    return { rooms: this.rooms.size, conns: this.conns.size, avgTickMs: count ? samples / count : 0 };
  }

  overAtNullForTest(roomId: string): boolean {
    const r = this.rooms.get(roomId);
    return !!r && r.code !== null;
  }
}

function makeCode(): string {
  let code = '';
  for (let i = 0; i < 6; i++) code += CODE_ALPHABET[(Math.random() * CODE_ALPHABET.length) | 0];
  return code;
}

function toBuf(bytes: Uint8Array): Uint8Array {
  return bytes;
}
