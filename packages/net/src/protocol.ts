/**
 * packages/net/protocol.ts — Phase 5 binary wire protocol (G.2).
 *
 * Frame: [op u8][len u16 LE][payload ≤ 1400 B]. One frame per WS message.
 * All little-endian. decodeFrame NEVER throws on arbitrary bytes (fuzz contract) —
 * malformed frames decode to `null` so server/client can drop + count a violation.
 *
 * Ops:
 *   0x01 HELLO      client → server: handshake + intent (mode, room code, difficulty)
 *   0x02 WELCOME    server → client: seat + token + match config
 *   0x03 GO         server → client: match starts NOW (clients spawn their prediction sim)
 *   0x10 INPUT      client → server: 11 B {seq u32, clientTick u16, mx i16, mz i16, flags u8}
 *   0x11 SNAPSHOT   server → client: {tick u32, ackSeq u32, flags u8, mask u16, chunks…}
 *   0x12 EVENT      server → client: meta event (race ticker, forfeit, join/leave)
 *   0x13 DISCONNECT server → client: {reason u8}
 *   0x14 FORFEIT    client → server
 *   0x15 RECONNECT  client → server: {token 16 B}
 *   0x20 PING / 0x21 PONG: {t u32} RTT probe (client-driven, 1 Hz)
 *   0x00 JUNK: reserved — any unknown op counts as a protocol violation server-side.
 */

export const PROTO_VERSION = 1;
export const MAX_FRAME = 1400;
export const CHUNK = 64; // snapshot delta chunk size (bytes of the DDSN baseline)
export const MAX_CHUNKS = 16; // mask u16 → baseline up to 1024 B (else send baseline frame)

export const OP = {
  JUNK: 0x00,
  HELLO: 0x01,
  WELCOME: 0x02,
  GO: 0x03,
  INPUT: 0x10,
  SNAPSHOT: 0x11,
  EVENT: 0x12,
  DISCONNECT: 0x13,
  FORFEIT: 0x14,
  RECONNECT: 0x15,
  PING: 0x20,
  PONG: 0x21,
} as const;

export const HELLO_MODE = {
  QUEUE_1V1: 0,
  QUEUE_RACE: 1,
  CREATE_ROOM: 2,
  JOIN_ROOM: 3,
  VS_AI_1V1: 4,
  VS_AI_RACE: 5,
  PRACTICE: 6, // single-player practice room (no opponent; drills are client-side)
} as const;

export const DISCONNECT_REASON = {
  CLOSED: 0,
  TIMEOUT: 1,
  VIOLATIONS: 2,
  FORFEIT: 3,
  ROOM_GONE: 4,
  SHUTDOWN: 5,
} as const;

export const EVENT_KIND = {
  OPPONENT_JOINED: 0,
  OPPONENT_LEFT: 1,
  RACK_ADVANCE: 2,
  STREAK: 3,
  FORFEIT: 4,
  RECONNECTED: 5,
  RACE_WIN: 6,
} as const;

/** input flags bitfield (same bit order as the DDRL replay format) */
export const FLAG = {
  SPRINT: 1,
  SHOOT_HELD: 2,
  SHOOT_RELEASE: 4,
  CROSSOVER: 8,
  FAKE: 16,
  STEP_BACK: 32,
  STEAL: 64,
  BLOCK: 128,
} as const;

export interface QuantInput {
  seq: number;
  clientTick: number;
  mx: number; // [-1, 1] quantized to 1e-3
  mz: number;
  flags: number;
}

/** encode one INPUT payload (11 B, G.2 shape) */
export function encodeInput(inp: QuantInput): Uint8Array {
  const out = new Uint8Array(11);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, inp.seq >>> 0, true);
  dv.setUint16(4, inp.clientTick & 0xffff, true);
  const qx = Math.max(-1000, Math.min(1000, Math.round(inp.mx * 1000)));
  const qz = Math.max(-1000, Math.min(1000, Math.round(inp.mz * 1000)));
  dv.setInt16(6, qx, true);
  dv.setInt16(8, qz, true);
  dv.setUint8(10, inp.flags & 0xff);
  return out;
}

export function decodeInputPayload(dv: DataView, off: number, len?: number): QuantInput | null {
  if (len !== undefined && off + len < off + 11) return null;
  if (off + 11 > dv.byteLength) return null;
  return {
    seq: dv.getUint32(off, true),
    clientTick: dv.getUint16(off + 4, true),
    mx: dv.getInt16(off + 6, true) / 1000,
    mz: dv.getInt16(off + 8, true) / 1000,
    flags: dv.getUint8(off + 10),
  };
}

export function encodeFrame(op: number, payload?: Uint8Array): Uint8Array {
  const len = payload?.length ?? 0;
  if (3 + len > MAX_FRAME) throw new Error(`frame too large (${len} B payload)`);
  const out = new Uint8Array(3 + len);
  out[0] = op;
  out[1] = len & 0xff;
  out[2] = (len >> 8) & 0xff;
  if (payload) out.set(payload, 3);
  return out;
}

export interface DecodedFrame {
  op: number;
  dv: DataView;
  /** payload start offset inside dv */
  off: number;
  /** payload length */
  len: number;
}

/** decode one frame; returns null on ANY malformed input (fuzz contract: never throws) */
export function decodeFrame(bytes: Uint8Array): DecodedFrame | null {
  if (!bytes || bytes.length < 3) return null;
  const op = bytes[0];
  const len = bytes[1] | (bytes[2] << 8);
  if (3 + len !== bytes.length) return null; // exactly one frame per message
  if (3 + len > MAX_FRAME) return null; // oversized framing
  if (op === OP.JUNK) return null;
  return { op, dv: new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), off: 3, len };
}

// ---------- snapshot codec (chunk-delta over the DDSN baseline) ----------
//
// Snapshot payload layout (unambiguous, bounds-checked):
//   [tick u32][ackSeq u32][flags u8][mask u16][bodyLen u16][body…][extLen u16?][ext…]
// flags bit0 = baseline (body is the FULL DDSN bytes), bit1 = ext blob present.
// body (delta) = concatenated changed chunks, each written at its NATURAL length
// (CHUNK, except possibly the last chunk of the baseline, which the decoder derives
// from its lastFull baseline length). No padding — bodyLen bounds everything.

export interface SnapshotFrame {
  tick: number;
  ackSeq: number;
  baseline: boolean;
  /** reassembled FULL baseline bytes (delta applied against the caller's last baseline) */
  full: Uint8Array;
  ext: Uint8Array | null;
  /** authoritative server state hash at this tick (convergence assertion, P5) */
  serverHash: string | null;
}

/** encode a snapshot frame: full baseline, or only the chunks that changed vs prevFull */
export function encodeSnapshot(
  tick: number, ackSeq: number, full: Uint8Array, prevFull: Uint8Array | null, ext?: Uint8Array,
  serverHash?: string,
): Uint8Array {
  const nChunks = Math.ceil(full.length / CHUNK);
  const baseline = !prevFull || prevFull.length !== full.length || nChunks > MAX_CHUNKS;
  let mask = 0;
  let bodyLen: number;
  if (baseline) {
    bodyLen = full.length;
  } else {
    let bytes = 0;
    for (let c = 0; c < nChunks; c++) {
      const s = c * CHUNK;
      const e = Math.min(full.length, s + CHUNK);
      let changed = false;
      for (let i = s; i < e; i++) {
        if (full[i] !== prevFull![i]) { changed = true; break; }
      }
      if (changed) { mask |= 1 << c; bytes += e - s; }
    }
    bodyLen = bytes;
  }
  const headLen = 4 + 4 + 1 + 2 + 2;
  // delta frames name their BASE (the snapshot the chunks were diffed against) so a client
  // under reordering can patch against the right base — or drop instead of corrupting
  const baseLen = baseline ? 0 : 4;
  const extLen = ext ? 2 + ext.length : 0;
  const hashLen = serverHash ? 1 + serverHash.length : 0;
  const out = new Uint8Array(headLen + baseLen + bodyLen + extLen + hashLen);
  const dv = new DataView(out.buffer);
  let o = 0;
  dv.setUint32(o, tick >>> 0, true); o += 4;
  dv.setUint32(o, ackSeq >>> 0, true); o += 4;
  dv.setUint8(o, (baseline ? 1 : 0) | (ext ? 2 : 0)); o += 1;
  dv.setUint16(o, baseline ? 0xffff : mask, true); o += 2;
  dv.setUint16(o, bodyLen & 0xffff, true); o += 2;
  if (baseline) {
    out.set(full, o); o += full.length;
  } else {
    const dd = new DataView(prevFull!.buffer, prevFull!.byteOffset, prevFull!.byteLength);
    dv.setUint32(o, dd.getUint32(8, true), true); o += 4; // base tick = prevFull DDSN head @8
    for (let c = 0; c < Math.min(nChunks, MAX_CHUNKS); c++) {
      if (!(mask & (1 << c))) continue;
      const s = c * CHUNK;
      const e = Math.min(full.length, s + CHUNK);
      out.set(full.subarray(s, e), o);
      o += e - s;
    }
  }
  if (ext) {
    dv.setUint16(o, ext.length, true); o += 2;
    out.set(ext, o); o += ext.length;
  }
  if (serverHash) {
    const hb = new TextEncoder().encode(serverHash.slice(0, 255));
    out[o++] = hb.length;
    out.set(hb, o);
  }
  return out;
}

export interface SnapshotWindow {
  lastFull: Uint8Array | null;
  /** most recent full snapshots, newest first (reordering tolerance) */
  recent?: Array<{ tick: number; full: Uint8Array }>;
}

function fullTick(full: Uint8Array): number {
  // DDSN body: [magic u32][ver u16][flags u16][tick u32 @8]
  return new DataView(full.buffer, full.byteOffset, full.byteLength).getUint32(8, true);
}

/** decode + reassemble a snapshot; deltas resolve their base from the window/lastFull.
 *  NEVER throws (fuzz contract). */
export function decodeSnapshot(
  frame: DecodedFrame, lastFull: Uint8Array | null, window?: Array<{ tick: number; full: Uint8Array }>,
): SnapshotFrame | null {
  try {
    const { dv, off, len } = frame;
    if (len < 13) return null;
    const tick = dv.getUint32(off, true);
    const ackSeq = dv.getUint32(off + 4, true);
    const flags = dv.getUint8(off + 8);
    const mask = dv.getUint16(off + 9, true);
    const bodyLen = dv.getUint16(off + 11, true);
    const baseline = (flags & 1) !== 0;
    const hasExt = (flags & 2) !== 0;
    const end = off + len - (hasExt ? 2 : 0);
    let o = off + 13;
    let full: Uint8Array;
    if (baseline) {
      if (o + bodyLen > end) return null;
      if (o + bodyLen > dv.byteLength) return null;
      full = new Uint8Array(dv.buffer.slice(dv.byteOffset + o, dv.byteOffset + o + bodyLen));
      o += bodyLen;
    } else {
      if (len < 17) return null;
      const baseTick = dv.getUint32(off + 13, true); o += 4;
      // resolve the base: exact-tick match from the recent window, else the last applied full
      let base: Uint8Array | null = null;
      if (window) for (const w of window) if (w.tick === baseTick) { base = w.full; break; }
      if (!base && lastFull && fullTick(lastFull) === baseTick) base = lastFull;
      if (!base) return null; // base never seen (reorder past the window) — drop, baseline heals
      full = base.slice();
      for (let c = 0; c < MAX_CHUNKS; c++) {
        if (!(mask & (1 << c))) continue;
        const s = c * CHUNK;
        const e = Math.min(full.length, s + CHUNK);
        const take = e - s;
        if (o + take > off + len) return null;
        for (let i = 0; i < take; i++) full[s + i] = dv.getUint8(o + i);
        o += take;
      }
      if (fullTick(full) !== tick) return null; // patched bytes must agree with the frame tick
    }
    let ext: Uint8Array | null = null;
    if (hasExt) {
      if (o + 2 > off + len) return null;
      const el = dv.getUint16(o, true); o += 2;
      if (o + el > off + len) return null;
      ext = new Uint8Array(dv.buffer.slice(dv.byteOffset + o, dv.byteOffset + o + el));
    }
    let serverHash: string | null = null;
    if (o < off + len) {
      const hl = dv.getUint8(o); o += 1;
      if (o + hl > off + len) return null;
      serverHash = new TextDecoder().decode(new Uint8Array(dv.buffer.slice(dv.byteOffset + o, dv.byteOffset + o + hl)));
    }
    return { tick, ackSeq, baseline, full, ext, serverHash };
  } catch {
    return null;
  }
}

function bytesSlice(dv: DataView, start: number, end: number): Uint8Array {
  return new Uint8Array(dv.buffer.slice(dv.byteOffset + start, dv.byteOffset + end));
}

// ---------- control frame encoders ----------

export function encodeHello(h: { ver: number; mode: number; code: string; difficulty: number; name: string }): Uint8Array {
  const nameB = new TextEncoder().encode(h.name.slice(0, 24));
  const codeB = new TextEncoder().encode(h.code.slice(0, 6));
  const out = new Uint8Array(1 + 1 + 1 + 6 + 1 + 1 + nameB.length);
  const dv = new DataView(out.buffer);
  let o = 0;
  dv.setUint8(o, h.ver & 0xff); o += 1;
  dv.setUint8(o, h.mode); o += 1;
  out[o++] = codeB.length;
  out.set(codeB, o); o += codeB.length;
  dv.setUint8(o, h.difficulty & 0xff); o += 1;
  out[o++] = nameB.length;
  out.set(nameB, o);
  return out;
}

export interface HelloInfo { ver: number; mode: number; code: string; difficulty: number; name: string }

export function decodeHelloPayload(dv: DataView, off: number, len: number): HelloInfo | null {
  try {
    let o = off;
    const ver = dv.getUint8(o); o += 1;
    const mode = dv.getUint8(o); o += 1;
    const codeLen = dv.getUint8(o); o += 1;
    if (o + codeLen > off + len) return null;
    const decoder = new TextDecoder('utf-8', { fatal: true });
    const code = decoder.decode(bytesSlice(dv, o, o + codeLen)); o += codeLen;
    const difficulty = dv.getUint8(o); o += 1;
    const nameLen = dv.getUint8(o); o += 1;
    if (o + nameLen > off + len) return null;
    const name = decoder.decode(bytesSlice(dv, o, o + nameLen));
    return { ver, mode, code, difficulty, name };
  } catch {
    return null;
  }
}

export function encodeWelcome(w: {
  ver: number; seat: number; token: Uint8Array; seed: number; difficulty: number;
  targetScore: number; capS: number; mode: number; code: string;
}): Uint8Array {
  const codeB = new TextEncoder().encode(w.code.slice(0, 6));
  const out = new Uint8Array(1 + 1 + 16 + 4 + 1 + 2 + 2 + 1 + 6);
  const dv = new DataView(out.buffer);
  let o = 0;
  dv.setUint8(o, w.ver & 0xff); o += 1;
  dv.setUint8(o, w.seat); o += 1;
  out.set(w.token.subarray(0, 16), o); o += 16;
  dv.setUint32(o, w.seed >>> 0, true); o += 4;
  dv.setUint8(o, w.difficulty & 0xff); o += 1;
  dv.setUint16(o, w.targetScore & 0xffff, true); o += 2;
  dv.setUint16(o, w.capS & 0xffff, true); o += 2;
  dv.setUint8(o, w.mode); o += 1;
  out.set(codeB, o);
  return out;
}

export interface WelcomeInfo {
  ver: number; seat: number; token: Uint8Array; seed: number; difficulty: number;
  targetScore: number; capS: number; mode: number; code: string;
}

export function decodeWelcomePayload(dv: DataView, off: number, len: number): WelcomeInfo | null {
  if (len < 30) return null;
  let o = off;
  const ver = dv.getUint8(o); o += 1;
  const seat = dv.getUint8(o); o += 1;
  const token = bytesSlice(dv, o, o + 16); o += 16;
  const seed = dv.getUint32(o, true); o += 4;
  const difficulty = dv.getUint8(o); o += 1;
  const targetScore = dv.getUint16(o, true); o += 2;
  const capS = dv.getUint16(o, true); o += 2;
  const mode = dv.getUint8(o); o += 1;
  const code = new TextDecoder().decode(bytesSlice(dv, o, Math.min(o + 6, off + len)));
  return { ver, seat, token, seed, difficulty, targetScore, capS, mode, code };
}

export function encodeEvent(kind: number, a: number, b: number, text = ''): Uint8Array {
  const textB = new TextEncoder().encode(text.slice(0, 60));
  const out = new Uint8Array(3 + textB.length);
  out[0] = kind & 0xff;
  out[1] = a & 0xff;
  out[2] = b & 0xff;
  out.set(textB, 3);
  return out;
}

export function decodeEventPayload(dv: DataView, off: number, len: number): { kind: number; a: number; b: number; text: string } | null {
  if (len < 3) return null;
  const kind = dv.getUint8(off);
  const a = dv.getInt8(off + 1);
  const b = dv.getInt8(off + 2);
  const text = len > 3 ? new TextDecoder().decode(bytesSlice(dv, off + 3, off + len)) : '';
  return { kind, a, b, text };
}
