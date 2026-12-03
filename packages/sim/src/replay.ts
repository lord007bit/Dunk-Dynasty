/**
 * packages/sim/replay.ts — replay recorder v1: seed + per-tick quantized input stream.
 * Playback = createMatch(config from header) + step per recorded frame → identical hash
 * (determinism contract; tested in sim-replay.test.ts).
 *
 * Frame layout (per player, little-endian):
 *   i16 mx (axes × 1000), i16 mz, u8 flags [sprint|shootHeld|shootRelease|crossover|fake|stepBack|steal|block]
 * Container: [u32 magic 'DDRL'][u16 version][u32 seed][u32 tickCount][u32 playerCount]
 *            [f64 × (3 hoop + 3 ballSpawn)] [spawns: per player f64 x,z,fx,fz]
 *            [frames × tickCount][u32 frameByteLen][u64 sha-ish fnv of frames]
 */

import { createMatch, type MatchConfig } from './match';
import { NEUTRAL_INPUT, type PlayerInput } from './player';
import { fnv1a } from './quant';
import type { HoopConfig } from './state';
import { DEFAULT_HOOP } from './state';

const MAGIC = 0x4c524444; // 'DDRL' LE
const VERSION = 1;

export class ReplayRecorder {
  private frames: Array<{ inputs: PlayerInput[] }> = [];
  private config: MatchConfig | null = null;
  private match: { state: { tick: number }; hash: () => string } | null = null;
  ticks = 0;

  /** begin recording on a fresh match */
  begin(config: MatchConfig): void {
    this.config = config;
    this.frames = [];
    this.ticks = 0;
    this.match = null;
  }

  /** record one tick's inputs (call AFTER match.step with the same inputs) */
  record(inputs: PlayerInput[]): void {
    this.frames.push({ inputs: inputs.map((i) => ({ ...i })) });
    this.ticks++;
  }

  /** serialize; finalHash pins the expected end state */
  serialize(finalHash: string): Uint8Array {
    if (!this.config) throw new Error('recorder not begun');
    const players = this.config.spawns.length;
    const frameBytes = players * 5;
    const headerLen = 4 + 2 + 4 + 4 + 4 + 9 * 8 + players * 4 * 8 + 8; // hoop always serialized (defaults applied)
    const total = headerLen + this.frames.length * frameBytes + finalHash.length;
    const out = new Uint8Array(total);
    const dv = new DataView(out.buffer);
    let o = 0;
    dv.setUint32(o, MAGIC, true); o += 4;
    dv.setUint16(o, VERSION, true); o += 2;
    dv.setUint32(o, 0, true); o += 4; // seed reserved (config carries all state)
    dv.setUint32(o, this.frames.length, true); o += 4;
    dv.setUint32(o, players, true); o += 4;
    const hoop: HoopConfig = this.config.hoop ?? DEFAULT_HOOP; // must match createMatch default
    for (const v of [...hoop.rimCenter, ...hoop.boardCenter]) { dv.setFloat64(o, v, true); o += 8; }
    dv.setUint32(o, hoop.boardNormalX, true); o += 4;
    for (const v of this.config.ballSpawn) { dv.setFloat64(o, v, true); o += 8; }
    for (const sp of this.config.spawns) {
      dv.setFloat64(o, sp[0], true); o += 8;
      dv.setFloat64(o, sp[1], true); o += 8;
      dv.setFloat64(o, sp[2][0], true); o += 8;
      dv.setFloat64(o, sp[2][1], true); o += 8;
    }
    for (const f of this.frames) {
      for (const inp of f.inputs) {
        dv.setInt16(o, Math.max(-1000, Math.min(1000, Math.round(inp.mx * 1000))), true); o += 2;
        dv.setInt16(o, Math.max(-1000, Math.min(1000, Math.round(inp.mz * 1000))), true); o += 2;
        const flags = (inp.sprint ? 1 : 0) | (inp.shootHeld ? 2 : 0) | (inp.shootRelease ? 4 : 0)
          | (inp.crossover ? 8 : 0) | (inp.fake ? 16 : 0) | (inp.stepBack ? 32 : 0)
          | (inp.steal ? 64 : 0) | (inp.block ? 128 : 0);
        dv.setUint8(o, flags); o += 1;
      }
    }
    // hash trailer
    for (let i = 0; i < finalHash.length; i++) out[o + i] = finalHash.charCodeAt(i);
    o += finalHash.length;
    return out.subarray(0, o);
  }

  get frameCount(): number { return this.frames.length; }
}

/** deserialize + replay: returns the replayed match (hash comparable to the recorded one) */
export function loadReplay(bytes: Uint8Array): { match: ReturnType<typeof createMatch>; recordedHash: string; frames: PlayerInput[][] } {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let o = 0;
  const magic = dv.getUint32(o, true); o += 4;
  if (magic !== MAGIC) throw new Error(`not a DD replay (magic 0x${magic.toString(16)})`);
  const version = dv.getUint16(o, true); o += 2;
  if (version !== VERSION) throw new Error(`replay version ${version} unsupported`);
  o += 4; // seed reserved
  const tickCount = dv.getUint32(o, true); o += 4;
  const players = dv.getUint32(o, true); o += 4;
  const rimCenter: [number, number, number] = [dv.getFloat64(o, true), dv.getFloat64(o + 8, true), dv.getFloat64(o + 16, true)]; o += 24;
  const boardCenter: [number, number, number] = [dv.getFloat64(o, true), dv.getFloat64(o + 8, true), dv.getFloat64(o + 16, true)]; o += 24;
  const boardNormalX = dv.getUint32(o, true) as 1 | -1; o += 4;
  const ballSpawn: [number, number, number] = [dv.getFloat64(o, true), dv.getFloat64(o + 8, true), dv.getFloat64(o + 16, true)]; o += 24;
  const spawns: Array<[number, number, [number, number]]> = [];
  for (let i = 0; i < players; i++) {
    const x = dv.getFloat64(o, true); o += 8;
    const z = dv.getFloat64(o, true); o += 8;
    const fx = dv.getFloat64(o, true); o += 8;
    const fz = dv.getFloat64(o, true); o += 8;
    spawns.push([x, z, [fx, fz]]);
  }
  const frames: PlayerInput[][] = [];
  for (let t = 0; t < tickCount; t++) {
    const ins: PlayerInput[] = [];
    for (let i = 0; i < players; i++) {
      const mx = dv.getInt16(o, true) / 1000; o += 2;
      const mz = dv.getInt16(o, true) / 1000; o += 2;
      const flags = dv.getUint8(o); o += 1;
      ins.push({
        mx, mz,
        sprint: !!(flags & 1), shootHeld: !!(flags & 2), shootRelease: !!(flags & 4),
        crossover: !!(flags & 8), fake: !!(flags & 16), stepBack: !!(flags & 32),
        steal: !!(flags & 64), block: !!(flags & 128),
      });
    }
    frames.push(ins);
  }
  const recordedHashLen = bytes.length - o;
    // hash trailer is ASCII hex — decode without platform TextDecoder (sim stays lib-pure)
  let recordedHash = '';
  for (let i = 0; i < recordedHashLen; i++) recordedHash += String.fromCharCode(bytes[o + i]);
  const config: MatchConfig = { spawns, ballSpawn, hoop: { rimCenter, boardCenter, boardNormalX } };
  const match = createMatch(config);
  for (const ins of frames) match.step(ins);
  return { match, recordedHash, frames };
}

/** neutral input helper for replay playback */
export { NEUTRAL_INPUT, fnv1a };
