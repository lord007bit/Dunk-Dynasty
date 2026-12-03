/**
 * packages/sim/quant.ts — deterministic quantization + state hashing.
 *
 * Determinism contract (ecs-game-loop-determinism skill):
 * - float64 arithmetic only; NO transcendentals in state-affecting paths (Math.hypot, sin, cos,
 *   atan2 … are implementation-approximated → quantize + round instead).
 * - State hashes quantize every float to the QUANT_GRID (1e-4) before byte-serializing, so
 *   last-ulp float noise cannot flip a hash.
 * - Hash: FNV-1a 32-bit over the byte stream (deterministic, fast, no deps).
 */

import { QUANT_GRID } from './constants';

/** quantize a float to the grid (rounds to 1e-4 steps) */
export function q(x: number): number {
  return Math.round(x * QUANT_GRID) / QUANT_GRID;
}

/** FNV-1a 32-bit over bytes */
export function fnv1a(bytes: Uint8Array, seed = 0x811c9dc5): number {
  let h = seed >>> 0;
  for (let i = 0; i < bytes.length; i++) {
    h ^= bytes[i];
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

/** incremental hasher: feed quantized floats, get a stable u32 hash */
export class StateHash {
  private buf = new DataView(new ArrayBuffer(8));
  private bytes = new Uint8Array(this.buf.buffer);
  private h: number;
  private count = 0;

  constructor(seed = 0x811c9dc5) { this.h = seed >>> 0; }

  /** feed one float (quantized internally) */
  f(x: number): this {
    const v = q(x);
    // normalize -0 → 0 so hash ignores signed zero
    this.buf.setFloat64(0, v === 0 ? 0 : v);
    for (let i = 0; i < 8; i++) {
      this.h ^= this.bytes[i];
      this.h = Math.imul(this.h, 16777619) >>> 0;
    }
    this.count++;
    return this;
  }

  /** feed an integer (u32) */
  u(x: number): this {
    this.buf.setUint32(0, x >>> 0);
    for (let i = 0; i < 4; i++) {
      this.h ^= this.bytes[i];
      this.h = Math.imul(this.h, 16777619) >>> 0;
    }
    this.count++;
    return this;
  }

  /** hash so far as 8-hex lowercase */
  hex(): string { return (this.h >>> 0).toString(16).padStart(8, '0'); }
  get fed(): number { return this.count; }
}

/** sqrt-based length (deterministic; Math.hypot is implementation-approximated — banned in sim) */
export function len3(x: number, y: number, z: number): number {
  return Math.sqrt(x * x + y * y + z * z);
}

/** fast normalize-or-zero (deterministic) */
export function norm3(out: Float64Array | number[], x: number, y: number, z: number): void {
  const l = len3(x, y, z);
  if (l > 1e-12) { out[0] = x / l; out[1] = y / l; out[2] = z / l; }
  else { out[0] = 0; out[1] = 0; out[2] = 0; }
}
