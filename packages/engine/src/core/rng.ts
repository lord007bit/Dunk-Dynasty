/** Deterministic RNG: xoshiro128** seeded. Math.random() is banned in game logic (ESLint + review). */

export class Rng {
  private s0 = 0; private s1 = 0; private s2 = 0; private s3 = 0;

  constructor(seed: number | string = 0x9e3779b9) { this.reseed(seed); }

  reseed(seed: number | string): this {
    // splitmix32 to expand the seed into 4 words
    let x = (typeof seed === 'string' ? hashString(seed) : seed) >>> 0;
    const next = () => { x = (x + 0x9e3779b9) >>> 0; let z = x; z = Math.imul(z ^ (z >>> 16), 0x21f0aaad); z = Math.imul(z ^ (z >>> 15), 0x735a2d97); return (z ^ (z >>> 15)) >>> 0; };
    this.s0 = next(); this.s1 = next(); this.s2 = next(); this.s3 = next();
    if ((this.s0 | this.s1 | this.s2 | this.s3) === 0) this.s0 = 1;
    return this;
  }

  private rotl(n: number, k: number): number { return ((n << k) | (n >>> (32 - k))) >>> 0; }

  /** xoshiro128** core; returns raw u32 */
  private nextU32(): number {
    const result = Math.imul(this.rotl(Math.imul(this.s1, 5) >>> 0, 7), 9) >>> 0;
    const t = (this.s1 << 9) >>> 0;
    this.s2 = (this.s2 ^ this.s0) >>> 0;
    this.s3 = (this.s3 ^ this.s1) >>> 0;
    this.s1 = (this.s1 ^ this.s2) >>> 0;
    this.s0 = (this.s0 ^ this.s3) >>> 0;
    this.s2 = (this.s2 ^ t) >>> 0;
    this.s3 = this.rotl(this.s3, 11);
    return result;
  }

  /** uniform float [0,1) */
  next(): number { return this.nextU32() / 4294967296; }
  /** uniform float [min,max) */
  range(min: number, max: number): number { return min + this.next() * (max - min); }
  /** uniform int [min,max] inclusive */
  int(min: number, max: number): number { return Math.floor(this.range(min, max + 1)); }
  /** true with probability p */
  chance(p: number): boolean { return this.next() < p; }
  pick<T>(arr: readonly T[]): T { return arr[Math.floor(this.next() * arr.length)]; }
  state(): [number, number, number, number] { return [this.s0, this.s1, this.s2, this.s3]; }
  restore(state: [number, number, number, number]): this { this.s0 = state[0]; this.s1 = state[1]; this.s2 = state[2]; this.s3 = state[3]; return this; }
}

export function hashString(s: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  return h >>> 0;
}
