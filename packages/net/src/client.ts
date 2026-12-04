/**
 * packages/net/client.ts — isomorphic authoritative-match client (G.1/G.2).
 *
 * Transport-agnostic: the browser passes the native WebSocket, Node harnesses (tools/net-sim)
 * pass a `ws` WebSocket — both satisfy ISocketLike. The client handles:
 *   - handshake (HELLO → WELCOME → GO), matchmaking intent, room codes
 *   - 60 Hz seq'd INPUT sends (caller-driven via sendInput)
 *   - snapshot reassembly (chunk-delta → full DDSN baseline), snapshot callbacks
 *   - RTT probe (1 Hz PING/PONG), reconnect with session token
 *   - local violation-free packet accounting (rate cap mirrors the server's)
 */
import {
  OP, PROTO_VERSION, MAX_FRAME, DISCONNECT_REASON,
  encodeFrame, encodeHello, encodeInput, decodeFrame, decodeSnapshot, decodeWelcomePayload,
  decodeEventPayload, type QuantInput, type WelcomeInfo, type SnapshotFrame,
} from './protocol';

export interface ISocketLike {
  send(data: Uint8Array): void;
  close(code?: number): void;
  readonly readyState: number; // 0 connecting, 1 open, 2 closing, 3 closed
  onopen: (() => void) | null;
  onmessage: ((data: Uint8Array) => void) | null;
  onclose: (() => void) | null;
  onerror: ((err: unknown) => void) | null;
}

export type NetPhase = 'idle' | 'connecting' | 'queued' | 'room' | 'live' | 'reconnecting' | 'closed';

export interface NetClientCallbacks {
  onWelcome?: (w: WelcomeInfo) => void;
  onGo?: () => void;
  onSnapshot?: (snap: SnapshotFrame, ext: Uint8Array | null) => void;
  onEvent?: (kind: number, a: number, b: number, text: string) => void;
  onDisconnect?: (reason: number) => void;
  onRtt?: (ms: number) => void;
  onPhase?: (p: NetPhase) => void;
}

export class NetClient {
  phase: NetPhase = 'idle';
  welcome: WelcomeInfo | null = null;
  rttMs = 0;
  /** last acked input seq reported by the server (reconciliation uses this) */
  serverAckSeq = 0;
  serverTick = 0;
  /** latest full snapshot baseline (bytes) — callers apply it to their sim */
  private lastFull: Uint8Array | null = null;
  private lastAppliedTick = -1;
  /** recent full snapshots (newest first) — deltas name their base tick so jitter reordering
   *  patches against the right base instead of corrupting (SPEC_NETCODE §snapshot) */
  private fullWindow: Array<{ tick: number; full: Uint8Array }> = [];
  private inputSeq = 1;
  private pingSeq = 1;
  private pingAt = 0;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private cb: NetClientCallbacks;
  private socket: ISocketLike | null = null;
  /** outbound packet counter (rate-limited by the caller; counted here for the HUD) */
  sentThisSecond = 0;

  constructor(cb: NetClientCallbacks) {
    this.cb = cb;
  }

  /** attach an OPEN socket (browser WebSocket or ws WebSocket) and run the handshake */
  attach(socket: ISocketLike, hello: { mode: number; code?: string; difficulty?: number; name?: string }): void {
    this.socket = socket;
    this.phase = 'connecting';
    this.cb.onPhase?.(this.phase);
    socket.onmessage = (data) => this.handle(data);
    socket.onclose = () => {
      this.stopPing();
      if (this.phase !== 'closed') {
        this.phase = 'closed';
        this.cb.onPhase?.(this.phase);
        this.cb.onDisconnect?.(DISCONNECT_REASON.CLOSED);
      }
    };
    socket.onerror = () => { /* close follows */ };
    socket.onopen = () => {
      const code = hello.code ?? '';
      const h = encodeHello({ ver: PROTO_VERSION, mode: hello.mode, code, difficulty: hello.difficulty ?? 1, name: hello.name ?? 'player' });
      this.raw(encodeFrame(OP.HELLO, h));
    };
    if (socket.readyState === 1) socket.onopen();
  }

  private raw(bytes: Uint8Array): void {
    if (this.socket && this.socket.readyState === 1) {
      this.socket.send(bytes);
      this.sentThisSecond++;
    }
  }

  private handle(data: Uint8Array | ArrayBuffer): void {
    // normalize the transport: browser WebSocket → ArrayBuffer, node ws → Buffer/Uint8Array
    const bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : data;
    const frame = decodeFrame(bytes);
    if (!frame) return; // malformed → drop (server never sends malformed; defensive)
    const { dv, op, off, len } = frame;
    switch (op) {
      case OP.WELCOME: {
        const w = decodeWelcomePayload(dv, off, len);
        if (!w || w.ver !== PROTO_VERSION) { this.leave(); return; }
        this.welcome = w;
        // a new WELCOME = a new room: reset the reassembly state so the new room's
        // tick space (starting near 0) is not swallowed by the previous room's ticks
        // (long-lived harness clients re-queue across matches; the browser builds a fresh
        // NetClient per match, so this only bites the soak/net-sim — still, correctness)
        this.lastFull = null;
        this.lastAppliedTick = -1;
        this.fullWindow = [];
        this.serverAckSeq = 0;
        this.phase = 'room';
        this.cb.onPhase?.(this.phase);
        this.cb.onWelcome?.(w);
        break;
      }
      case OP.GO: {
        this.phase = 'live';
        this.cb.onPhase?.(this.phase);
        this.cb.onGo?.();
        break;
      }
      case OP.SNAPSHOT: {
        const snap = decodeSnapshot(frame, this.lastFull, this.fullWindow);
        if (!snap || snap.tick <= this.lastAppliedTick) return;
        this.lastFull = snap.full;
        this.lastAppliedTick = snap.tick;
        this.serverTick = snap.tick;
        this.serverAckSeq = snap.ackSeq;
        this.fullWindow.unshift({ tick: snap.tick, full: snap.full });
        if (this.fullWindow.length > 3) this.fullWindow.length = 3;
        this.cb.onSnapshot?.(snap, snap.ext);
        break;
      }
      case OP.EVENT: {
        const ev = decodeEventPayload(dv, off, len);
        if (ev) this.cb.onEvent?.(ev.kind, ev.a, ev.b, ev.text);
        break;
      }
      case OP.PONG: {
        if (len !== 4) break;
        const t = dv.getUint32(off, true);
        this.rttMs = Math.max(0, performanceNow() - t);
        this.cb.onRtt?.(this.rttMs);
        break;
      }
      case OP.DISCONNECT: {
        if (len !== 1) break;
        const reason = dv.getUint8(off);
        this.stopPing();
        this.phase = 'closed';
        this.cb.onPhase?.(this.phase);
        this.cb.onDisconnect?.(reason);
        break;
      }
      default:
        break;
    }
  }

  /** send one input (caller pace: 60 Hz). seq auto-increments. */
  sendInput(input: { mx: number; mz: number; flags: number; clientTick: number }): void {
    if (!this.socket || this.socket.readyState !== 1) return;
    const q: QuantInput = { seq: this.inputSeq++, clientTick: input.clientTick & 0xffff, mx: input.mx, mz: input.mz, flags: input.flags };
    this.raw(encodeFrame(OP.INPUT, encodeInput(q)));
  }

  forfeit(): void {
    this.raw(encodeFrame(OP.FORFEIT));
  }

  leave(): void {
    this.raw(encodeFrame(OP.DISCONNECT));
    this.stopPing();
    this.phase = 'closed';
  }

  /** reconnect with the session token from WELCOME (30 s rejoin window, G.3).
   *  Sends ONLY the RECONNECT frame — a HELLO here would re-queue us into matchmaking. */
  reconnect(socket: ISocketLike): void {
    if (!this.welcome) return;
    this.phase = 'reconnecting';
    this.cb.onPhase?.(this.phase);
    const token = this.welcome.token;
    this.socket = socket;
    socket.onmessage = (data) => this.handle(data);
    socket.onclose = () => {
      this.stopPing();
      if (this.phase !== 'closed') {
        this.phase = 'closed';
        this.cb.onPhase?.(this.phase);
        this.cb.onDisconnect?.(DISCONNECT_REASON.CLOSED);
      }
    };
    socket.onerror = () => { /* close follows */ };
    socket.onopen = () => {
      this.raw(encodeFrame(OP.RECONNECT, token.slice(0, 16)));
    };
    if (socket.readyState === 1) socket.onopen();
  }

  startPing(): void {
    this.stopPing();
    this.pingTimer = setInterval(() => {
      this.pingAt = performanceNow();
      const payload = new Uint8Array(4);
      new DataView(payload.buffer).setUint32(0, this.pingAt >>> 0, true);
      this.raw(encodeFrame(OP.PING, payload));
    }, 1000);
  }

  stopPing(): void {
    if (this.pingTimer) { clearInterval(this.pingTimer); this.pingTimer = null; }
  }

  close(): void {
    this.stopPing();
    this.phase = 'closed';
    this.socket?.close();
  }
}

/** monotonic ms; uses Date.now in Node (performance exists in both modern runtimes) */
function performanceNow(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

export { MAX_FRAME };
