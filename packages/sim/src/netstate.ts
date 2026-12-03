/**
 * packages/sim/netstate.ts — bit-exact match snapshot serialization (Phase 5 netcode).
 *
 * Design (D-23, evidence in SPEC_NETCODE.md): the sim state is ~55 floats, so the wire
 * baseline is FLOAT64-EXACT rather than quantized — a client that restores a snapshot and
 * replays identical inputs converges BIT-IDENTICALLY to the server (state hash equality is
 * the acceptance assertion; quantization would break replay-hash equality and complicate
 * reconciliation for zero measurable bandwidth win at 2 clients / 30 Hz). Chunk-delta
 * compression on top lives in packages/net (protocol layer).
 *
 * Plain DataView reads/writes only — sim stays platform-pure (no node imports).
 */

import type { Match } from './match';
import type { FlowState, PlayerStats } from './rules';
import type { Possession, SimEvent } from './state';

export const NETSTATE_MAGIC = 0x4e534444; // 'DDSN' little-endian
export const NETSTATE_VERSION = 1;

const PHASES = ['intro', 'countdown', 'play', 'beat', 'results'] as const;
const BEAT_KINDS = ['score', 'shotclock', 'oob', 'cap', 'target', 'suddendeath'] as const;
const EV_TYPES = ['none', 'score', 'steal', 'block', 'rimout', 'bounce'] as const;
const STYLES = ['jump', 'layup', 'dunk'] as const;
export const NETSTATE_FLAG_EXT = 1;

/** serialized byte length for a 2-player match (header + payload) */
export function netStateSize(extLen = 0): number {
  // magic4 + ver2 + flags2 | tick4 | poss2 | score4 | event3 | dribble8 |
  // players 2×21×8 | meta (4+8+1) | flow (1+8+8+8+1+1+1+1+4+4) | stats 2×12×2 | ext2+len
  const base = 8 + 4 + 2 + 4 + 3 + 8 + 72 + 2 * 21 * 8 + 13 + 39 + 2 * 24 + 2; // +72 = ball 9×f64
  return base + extLen;
}

export interface SnapshotSrc {
  match: Match;
  flow: FlowState;
  stats: [PlayerStats, PlayerStats];
}

/** serialize the full authoritative match state (bit-exact float64 payload) */
export function serializeMatchSnapshot(src: SnapshotSrc, ext?: Uint8Array): Uint8Array {
  const s = src.match.state;
  const f = src.flow;
  const out = new Uint8Array(netStateSize(ext?.length ?? 0));
  const dv = new DataView(out.buffer);
  let o = 0;
  dv.setUint32(o, NETSTATE_MAGIC, true); o += 4;
  dv.setUint16(o, NETSTATE_VERSION, true); o += 2;
  dv.setUint16(o, ext ? NETSTATE_FLAG_EXT : 0, true); o += 2;
  dv.setUint32(o, s.tick >>> 0, true); o += 4;
  // possession
  const pk = s.possession.kind;
  dv.setUint8(o, pk === 'FREE' ? 0 : pk === 'HELD' ? 1 : 2); o += 1;
  dv.setUint8(o, pk === 'FREE' ? 0 : pk === 'HELD' ? s.possession.player : s.possession.shooter); o += 1;
  dv.setUint16(o, s.score[0], true); o += 2;
  dv.setUint16(o, s.score[1], true); o += 2;
  // event (transient last-tick event — part of state/hash)
  const ev = s.event;
  const evIdx = EV_TYPES.indexOf(ev.type);
  dv.setUint8(o, evIdx < 0 ? 0 : evIdx); o += 1;
  dv.setInt8(o, 'player' in ev && ev.player !== undefined ? ev.player : 'by' in ev ? ev.by : 'from' in ev ? ev.from : -1); o += 1;
  dv.setInt8(o, ev.type === 'score' ? ev.points : 'to' in ev ? ev.to : 'shooter' in ev ? ev.shooter : -1); o += 1;
  dv.setFloat64(o, s.dribblePhase, true); o += 8;
  // ball
  const b = s.ball;
  for (const v of [b.x, b.y, b.z, b.vx, b.vy, b.vz, b.wx, b.wy, b.wz]) { dv.setFloat64(o, v, true); o += 8; }
  // players
  for (const p of s.players) {
    for (const v of [p.x, p.y, p.z, p.vx, p.vz, p.fx, p.fz, p.locomotion, p.handSide,
      p.charging ? 1 : 0, p.charge, p.stealActiveT, p.stealCooldownT, p.blockActiveT,
      p.blockCooldownT, p.crossoverT, p.fakeT, p.stepBackCooldownT, p.releaseCooldownT,
      p.lungeVx, p.lungeVz]) { dv.setFloat64(o, v, true); o += 8; }
  }
  // match meta
  dv.setInt32(o, src.match.shotReleaseTick | 0, true); o += 4;
  dv.setFloat64(o, src.match.shotReleaseDist, true); o += 8;
  dv.setUint8(o, Math.max(0, STYLES.indexOf(src.match.shotStyle))); o += 1;
  // flow
  dv.setUint8(o, Math.max(0, PHASES.indexOf(f.phase as (typeof PHASES)[number]))); o += 1;
  dv.setFloat64(o, f.phaseT, true); o += 8;
  dv.setFloat64(o, f.matchClock, true); o += 8;
  dv.setFloat64(o, f.shotClock, true); o += 8;
  dv.setUint8(o, f.attacker & 0xff); o += 1;
  dv.setUint8(o, f.suddenDeath ? 1 : 0); o += 1;
  dv.setInt8(o, f.winner ?? -1); o += 1;
  dv.setUint8(o, f.beat ? Math.max(0, BEAT_KINDS.indexOf(f.beat.kind as (typeof BEAT_KINDS)[number])) : 0xff); o += 1;
  dv.setInt8(o, f.beat ? f.beat.byPlayer : -1); o += 1;
  dv.setUint8(o, f.beat ? f.beat.points & 0xff : 0); o += 1;
  dv.setUint32(o, f.illegalTransitions >>> 0, true); o += 4;
  dv.setUint32(o, f.possessions >>> 0, true); o += 4;
  // stats
  for (const st of src.stats) {
    for (const v of [st.fgm, st.fga, st.tpm, st.tpa, st.stl, st.blk, st.tov, st.violations, st.rebs, st.layups, st.dunks, st.possessionsWon]) {
      dv.setUint16(o, v & 0xffff, true); o += 2;
    }
  }
  // ext blob
  if (ext) {
    dv.setUint16(o, ext.length, true); o += 2;
    out.set(ext, o); o += ext.length;
  }
  return out.subarray(0, o);
}

export interface SnapshotDst {
  match: Match;
  flow: FlowState;
  stats: [PlayerStats, PlayerStats];
}

/** restore a snapshot IN PLACE (bit-exact); returns the ext blob if present */
export function applyMatchSnapshot(dst: SnapshotDst, bytes: Uint8Array): Uint8Array | null {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let o = 0;
  const magic = dv.getUint32(o, true); o += 4;
  if (magic !== NETSTATE_MAGIC) throw new Error(`not a DDSN snapshot (magic 0x${magic.toString(16)})`);
  const version = dv.getUint16(o, true); o += 2;
  if (version !== NETSTATE_VERSION) throw new Error(`snapshot version ${version} unsupported`);
  const flags = dv.getUint16(o, true); o += 2;
  const s = dst.match.state;
  s.tick = dv.getUint32(o, true); o += 4;
  const pk = dv.getUint8(o); o += 1;
  const parg = dv.getUint8(o); o += 1;
  s.possession = possessionFrom(pk, parg);
  s.score[0] = dv.getUint16(o, true); o += 2;
  s.score[1] = dv.getUint16(o, true); o += 2;
  const et = dv.getUint8(o); o += 1;
  const e1 = dv.getInt8(o); o += 1;
  const e2 = dv.getInt8(o); o += 1;
  s.event = eventFrom(et, e1, e2);
  s.dribblePhase = dv.getFloat64(o, true); o += 8;
  const b = s.ball;
  b.x = dv.getFloat64(o, true); b.y = dv.getFloat64(o + 8, true); b.z = dv.getFloat64(o + 16, true);
  b.vx = dv.getFloat64(o + 24, true); b.vy = dv.getFloat64(o + 32, true); b.vz = dv.getFloat64(o + 40, true);
  b.wx = dv.getFloat64(o + 48, true); b.wy = dv.getFloat64(o + 56, true); b.wz = dv.getFloat64(o + 64, true);
  o += 72;
  for (const p of s.players) {
    p.x = dv.getFloat64(o, true); p.y = dv.getFloat64(o + 8, true); p.z = dv.getFloat64(o + 16, true);
    p.vx = dv.getFloat64(o + 24, true); p.vz = dv.getFloat64(o + 32, true);
    p.fx = dv.getFloat64(o + 40, true); p.fz = dv.getFloat64(o + 48, true);
    p.locomotion = dv.getFloat64(o + 56, true); p.handSide = dv.getFloat64(o + 64, true);
    p.charging = dv.getFloat64(o + 72, true) > 0.5; p.charge = dv.getFloat64(o + 80, true);
    p.stealActiveT = dv.getFloat64(o + 88, true); p.stealCooldownT = dv.getFloat64(o + 96, true);
    p.blockActiveT = dv.getFloat64(o + 104, true); p.blockCooldownT = dv.getFloat64(o + 112, true);
    p.crossoverT = dv.getFloat64(o + 120, true); p.fakeT = dv.getFloat64(o + 128, true);
    p.stepBackCooldownT = dv.getFloat64(o + 136, true); p.releaseCooldownT = dv.getFloat64(o + 144, true);
    p.lungeVx = dv.getFloat64(o + 152, true); p.lungeVz = dv.getFloat64(o + 160, true);
    o += 168;
  }
  dst.match.shotReleaseTick = dv.getInt32(o, true); o += 4;
  dst.match.shotReleaseDist = dv.getFloat64(o, true); o += 8;
  dst.match.shotStyle = STYLES[dv.getUint8(o)] ?? 'jump'; o += 1;
  const f = dst.flow;
  f.phase = PHASES[dv.getUint8(o)] ?? 'intro'; o += 1;
  f.phaseT = dv.getFloat64(o, true); o += 8;
  f.matchClock = dv.getFloat64(o, true); o += 8;
  f.shotClock = dv.getFloat64(o, true); o += 8;
  f.attacker = dv.getUint8(o); o += 1;
  f.suddenDeath = dv.getUint8(o) === 1; o += 1;
  const w = dv.getInt8(o); o += 1;
  f.winner = w < 0 ? null : w;
  const bk = dv.getUint8(o); o += 1;
  const bby = dv.getInt8(o); o += 1;
  const bpts = dv.getUint8(o); o += 1;
  f.beat = bk === 0xff ? null : beatFrom(BEAT_KINDS[bk] ?? 'check', bby, bpts);
  f.illegalTransitions = dv.getUint32(o, true); o += 4;
  f.possessions = dv.getUint32(o, true); o += 4;
  for (const st of dst.stats) {
    st.fgm = dv.getUint16(o, true); st.fga = dv.getUint16(o + 2, true);
    st.tpm = dv.getUint16(o + 4, true); st.tpa = dv.getUint16(o + 6, true);
    st.stl = dv.getUint16(o + 8, true); st.blk = dv.getUint16(o + 10, true);
    st.tov = dv.getUint16(o + 12, true); st.violations = dv.getUint16(o + 14, true);
    st.rebs = dv.getUint16(o + 16, true); st.layups = dv.getUint16(o + 18, true);
    st.dunks = dv.getUint16(o + 20, true); st.possessionsWon = dv.getUint16(o + 22, true);
    o += 24;
  }
  if (flags & NETSTATE_FLAG_EXT) {
    const len = dv.getUint16(o, true); o += 2;
    return bytes.subarray(o, o + len);
  }
  return null;
}

function possessionFrom(kind: number, arg: number): Possession {
  if (kind === 0) return { kind: 'FREE' };
  if (kind === 1) return { kind: 'HELD', player: arg };
  return { kind: 'SHOT', shooter: arg };
}

function eventFrom(t: number, a1: number, a2: number): SimEvent {
  switch (EV_TYPES[t] ?? 'none') {
    case 'score': return { type: 'score', player: a1, points: a2 === 3 ? 3 : 2 };
    case 'steal': return { type: 'steal', from: a1, to: a2 };
    case 'block': return { type: 'block', by: a1, shooter: a2 };
    case 'rimout': return { type: 'rimout', player: a1 >= 0 ? a1 : undefined };
    case 'bounce': return { type: 'bounce' };
    default: return { type: 'none' };
  }
}

function beatFrom(kind: string, byPlayer: number, points: number): FlowState['beat'] {
  // text is presentation — rebuilt client-side (SPEC_NETCODE §snapshot)
  return { kind: kind as NonNullable<FlowState['beat']>['kind'], text: '', byPlayer, points };
}
