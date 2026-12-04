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
import { randomInt } from 'node:crypto';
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
  const raw = process.env.NODE_ENV === 'production' ? undefined : process.env.DD_NET_QUICK;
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
  phase: 'new' | 'queued' | 'room' | 'closing';
  name: string;
  ip: string;
  openedAt: number;
  lastMessageAt: number;
}

export class NetManager {
  rooms = new Map<string, Room>();
  private conns = new Set<ConnState>();
  private queue1v1: ConnState[] = [];
  private queueRace: ConnState[] = [];
  private loopTimer: ReturnType<typeof setInterval> | null = null;
  stats = { roomsSpawned: 0, matchesPaired: 0, rejectedOrigin: 0, violationsTotal: 0 };

  /** Production requires an explicit origin allowlist; no-Origin clients are dev-only. */
  originOk(origin: string | undefined, host: string | undefined): boolean {
    const production = process.env.NODE_ENV === 'production';
    if (!origin) return !production;
    try {
      const parsed = new URL(origin);
      if (!['http:', 'https:'].includes(parsed.protocol) || parsed.origin !== origin) return false;
      const extra = (process.env.DD_NET_ALLOW_ORIGIN ?? '').split(',').map((s) => s.trim()).filter(Boolean);
      if (production) return extra.includes(parsed.origin);
      return parsed.host === host || extra.includes(parsed.origin) || extra.includes(parsed.host);
    } catch { return false; }
  }

  addSocket(ws: WebSocket, origin: string | undefined, host: string | undefined, ip = 'unknown'): ConnState | null {
    // Always consume socket errors, including transport payload-limit failures.
    ws.on('error', () => { /* close event performs cleanup */ });
    if (!this.originOk(origin, host)) {
      this.stats.rejectedOrigin++;
      ws.close(1008, 'origin rejected');
      return null;
    }
    if (this.conns.size >= MAX_SOCKETS || [...this.conns].filter((c) => c.ip === ip).length >= 30) {
      ws.close(1013, 'server full');
      return null;
    }
    const st: ConnState = { ws, room: null, seat: null, framesThisSecond: 0, windowStart: Date.now(), phase: 'new', name: '', ip, openedAt: Date.now(), lastMessageAt: Date.now() };
    this.conns.add(st);
    ws.on('message', (data, isBinary) => {
      try {
        if (!isBinary || Array.isArray(data)) { this.kick(st, 'binary frame required'); return; }
        this.onMessage(st, new Uint8Array(data as Buffer));
      } catch {
        if (st.phase === 'closing') st.ws.terminate();
        else this.kick(st, 'invalid message');
      }
    });
    ws.on('close', () => this.onClose(st));
    this.startLoop();
    return st;
  }

  private onMessage(st: ConnState, bytes: Uint8Array): void {
    if (st.phase === 'closing') return;
    const now = Date.now();
    st.lastMessageAt = now;
    if (now - st.windowStart >= 1000) { st.windowStart = now; st.framesThisSecond = 0; }
    if (++st.framesThisSecond > 240) { this.kick(st, 'frame rate'); return; }
    if (bytes.length > MAX_FRAME) { this.kick(st, 'oversized frame'); return; }
    const frame = decodeFrame(bytes);
    if (!frame) { this.kick(st, 'malformed frame'); return; }
    const lengths: Record<number, number> = { [OP.INPUT]: 11, [OP.FORFEIT]: 0, [OP.RECONNECT]: 16, [OP.PING]: 4, [OP.PONG]: 4, [OP.DISCONNECT]: 0 };
    if (frame.op !== OP.HELLO && (lengths[frame.op] === undefined || lengths[frame.op] !== frame.len)) {
      this.kick(st, 'invalid opcode or length'); return;
    }
    if (frame.op === OP.DISCONNECT) {
      st.phase = 'closing'; this.removeFromQueues(st); st.ws.close(1000, 'left'); return;
    }
    if (frame.op === OP.RECONNECT) {
      if (st.phase !== 'new') { this.kick(st, 'invalid reconnect state'); return; }
      const token = Buffer.from(bytes.subarray(frame.off, frame.off + 16)).toString('hex');
      const found = this.findByToken(token);
      const seat = found?.room.reconnect(token, st.ws, now);
      if (found && seat !== null && seat !== undefined) {
        st.room = found.room; st.seat = seat; st.phase = 'room';
      } else {
        st.phase = 'closing';
        st.ws.send(toBuf(encodeFrame(OP.DISCONNECT, new Uint8Array([DISCONNECT_REASON.ROOM_GONE]))));
        st.ws.close(1008, 'reconnect rejected');
      }
      return;
    }
    if (frame.op === OP.HELLO) {
      if (st.phase !== 'new') { this.kick(st, 'repeated hello'); return; }
      const h = decodeHelloPayload(frame.dv, frame.off, frame.len);
      // The original encoder pads up to six zero bytes; accept only that legacy padding.
      const codeLen = frame.len >= 3 ? frame.dv.getUint8(frame.off + 2) : 255;
      const nameLenOffset = frame.off + 4 + codeLen;
      const nameLen = nameLenOffset < frame.off + frame.len ? frame.dv.getUint8(nameLenOffset) : 255;
      const end = nameLenOffset + 1 + nameLen;
      const padding = frame.off + frame.len - end;
      const validPadding = padding >= 0 && padding <= 6 && bytes.subarray(end, frame.off + frame.len).every((v) => v === 0);
      if (!h || h.ver !== PROTO_VERSION || h.mode > HELLO_MODE.PRACTICE || h.difficulty >= DIFFS.length || codeLen > 6 || nameLen > 96 || h.name.length > 24 || !validPadding || Array.from(h.name).some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127) || (h.mode === HELLO_MODE.JOIN_ROOM ? !/^[A-HJ-NP-Z2-9]{6}$/i.test(h.code) : h.code !== '')) {
        this.kick(st, 'bad hello'); return;
      }
      st.name = h.name || 'player';
      this.dispatchHello(st, h.mode, h.code, DIFFS[h.difficulty], st.name);
      return;
    }
    if (st.phase === 'room' && st.room && st.seat !== null) {
      if (frame.op === OP.INPUT && (Math.abs(frame.dv.getInt16(frame.off + 6, true)) > 1000 || Math.abs(frame.dv.getInt16(frame.off + 8, true)) > 1000)) { this.kick(st, 'invalid input axes'); return; }
      if (frame.op === OP.PONG) return; // reserved for future server-driven RTT probes
      st.room.handleFrame(st.seat, frame);
      return;
    }
    this.kick(st, 'frame before room');
  }

  private dispatchHello(st: ConnState, mode: number, code: string, diff: DifficultyName, name: string): void {
    if (this.rooms.size >= MAX_ROOMS && mode !== HELLO_MODE.JOIN_ROOM) { this.kick(st, 'server full'); return; }
    switch (mode) {
      case HELLO_MODE.QUEUE_1V1:
      case HELLO_MODE.QUEUE_RACE: {
        const q = mode === HELLO_MODE.QUEUE_1V1 ? this.queue1v1 : this.queueRace;
        st.phase = 'queued';
        st.ws.send(toBuf(encodeFrame(OP.EVENT, encodeEvent(0, 0, 0, 'queued'))));
        const partnerIdx = q.findIndex((c) => c !== st && c.room === null && c.ws.readyState === 1);
        if (partnerIdx >= 0) {
          const partner = q.splice(partnerIdx, 1)[0];
          this.spawnMatch(mode === HELLO_MODE.QUEUE_1V1 ? '1v1' : 'race', diff, st, partner, name);
        } else if (!q.includes(st)) {
          q.push(st);
        }
        break;
      }
      case HELLO_MODE.CREATE_ROOM: {
        const seed = (Math.random() * 0xffffffff) >>> 0;
        const room = new Room({ mode: '1v1', difficulty: diff, seed, code: this.makeUniqueCode(), seat0Name: name, hooks: { onClosed: (id) => this.closeRoom(id) }, quick: quickFromEnv() });
        room.recordedSeed = seed;
        this.rooms.set(room.id, room);
        this.stats.roomsSpawned++;
        st.room = room;
        st.seat = 0;
        st.phase = 'room';
        room.attach(0, st.ws, name);
        break;
      }
      case HELLO_MODE.JOIN_ROOM: {
        const room = [...this.rooms.values()].find((r) => r.code === code.toUpperCase() && r.overAtNull());
        if (!room) {
          st.phase = 'closing';
          st.ws.send(toBuf(encodeFrame(OP.DISCONNECT, new Uint8Array([DISCONNECT_REASON.ROOM_GONE]))));
          st.ws.close(1008, 'room unavailable');
          return;
        }
        const seat = room.freeSeat();
        if (seat === null) {
          st.phase = 'closing';
          st.ws.send(toBuf(encodeFrame(OP.DISCONNECT, new Uint8Array([DISCONNECT_REASON.ROOM_GONE]))));
          st.ws.close(1008, 'room unavailable');
          return;
        }
        st.room = room;
        st.seat = seat;
        st.phase = 'room';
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
        st.phase = 'room';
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
        st.phase = 'room';
        room.attach(0, st.ws, name);
        break;
      }
      default:
        this.kick(st, 'bad hello mode');
    }
  }

  private makeUniqueCode(): string {
    for (let i = 0; i < 16; i++) {
      const code = makeCode();
      if (![...this.rooms.values()].some((room) => room.code === code)) return code;
    }
    throw new Error('room code unavailable');
  }

  private spawnMatch(mode: '1v1' | 'race', diff: DifficultyName, a: ConnState, b: ConnState, nameA: string): void {
    const seed = (Math.random() * 0xffffffff) >>> 0;
    const room = new Room({ mode, difficulty: diff, seed, code: null, seat0Name: nameA, hooks: { onClosed: (id) => this.closeRoom(id) }, quick: quickFromEnv() });
    room.recordedSeed = seed;
    this.rooms.set(room.id, room);
    this.stats.roomsSpawned++;
    this.stats.matchesPaired++;
    a.room = room; a.seat = 0; a.phase = 'room';
    b.room = room; b.seat = 1; b.phase = 'room';
    room.attach(0, a.ws, nameA);
    room.attach(1, b.ws, b.name || 'player 2');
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
    if (st.phase === 'closing') return;
    st.phase = 'closing';
    this.stats.violationsTotal++;
    this.removeFromQueues(st);
    try {
      if (st.ws.readyState === 1) st.ws.send(toBuf(encodeFrame(OP.DISCONNECT, new Uint8Array([DISCONNECT_REASON.VIOLATIONS]))));
      st.ws.close(1008, why.slice(0, 100));
    } catch { st.ws.terminate(); }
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
      for (const st of this.conns) {
        if ((st.phase === 'new' && now - st.openedAt >= 10_000) || (st.phase === 'queued' && now - st.openedAt >= 120_000) || (st.phase === 'room' && now - st.lastMessageAt >= 60_000)) this.kick(st, 'connection timeout');
        if (st.ws.bufferedAmount > 256 * 1024) this.kick(st, 'slow consumer');
      }
      for (const room of [...this.rooms.values()]) {
        try { room.update(now); } catch { console.error('[dd-server] room update failed'); this.closeRoom(room.id); }
      }
      // pair queues that grew since last pass (single-queue fallback after 5 s — G.3 band)
      for (const [q, mode] of [[this.queue1v1, '1v1'], [this.queueRace, 'race']] as Array<[ConnState[], '1v1' | 'race']>) {
        for (let i = q.length - 1; i >= 0; i--) {
          if (q[i].phase !== 'queued' || q[i].ws.readyState !== 1) q.splice(i, 1);
        }
        while (q.length >= 2 && this.rooms.size < MAX_ROOMS) {
          const a = q.shift()!;
          const b = q.shift()!;
          if (a.phase === 'queued' && b.phase === 'queued' && a.ws.readyState === 1 && b.ws.readyState === 1) {
            this.spawnMatch(mode, 'pro', a, b, a.name || 'player');
          }
        }
      }
    }, 2);
  }

  stop(): void {
    if (this.loopTimer) { clearInterval(this.loopTimer); this.loopTimer = null; }
    for (const st of this.conns) {
      try { st.ws.send(toBuf(encodeFrame(OP.DISCONNECT, new Uint8Array([DISCONNECT_REASON.SHUTDOWN])))); st.ws.close(1001); } catch { /* gone */ }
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
  for (let i = 0; i < 6; i++) code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return code;
}

function toBuf(bytes: Uint8Array): Uint8Array {
  return bytes;
}
