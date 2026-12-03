/**
 * phys — game-agnostic physics visual gadgets (ARCHITECTURE.md engine/phys row). Phase 3 births
 * the module with VerletNet: the visual-only basketball net. Simulation contact stays in
 * packages/sim (PHASE_PLAN P3); the net never pushes the ball (MASTER_PLAN D.5 "visual-only").
 *
 * VerletNet: point-mass strands hung from rim anchors, distance constraints, one-way ball push.
 * Pure math — no renderer deps — so it unit-tests in Node.
 */

import type { Vec3Like } from './physics';

export interface VerletNetConfig {
  /** anchor points on the rim ring (world space), in strand order around the circle */
  anchors: Vec3Like[];
  /** segments per strand (vertical resolution) */
  segments: number;
  /** strand rest length per segment (m) */
  segLength: number;
  /** constraint relaxation iterations per step (default 3) */
  iterations?: number;
  /** gravity (m/s², negative Y; default -9.81) */
  gravity?: number;
  /** horizontal shrink toward ring axis at the bottom strand (0..1, default 0.35) */
  taper?: number;
  /** velocity retention per step (0..1, default 0.985) */
  damping?: number;
}

export interface VerletPoint { x: number; y: number; z: number; px: number; py: number; pz: number; pinned: boolean }

export class VerletNet {
  readonly points: VerletPoint[] = [];
  readonly strandCount: number;
  readonly segments: number;
  private constraints: Array<[number, number, number]> = [];
  private cfg: Required<Pick<VerletNetConfig, 'iterations' | 'gravity' | 'taper' | 'damping'>> & VerletNetConfig;

  constructor(cfg: VerletNetConfig) {
    this.cfg = { iterations: 3, gravity: -9.81, taper: 0.35, damping: 0.985, ...cfg };
    this.strandCount = cfg.anchors.length;
    this.segments = cfg.segments;
    const S = this.strandCount, K = this.segments;
    const idx = (s: number, k: number) => s * (K + 1) + k;

    // ring axis (average of anchors) for the taper
    let cx = 0, cz = 0;
    for (const a of cfg.anchors) { cx += a.x; cz += a.z; }
    cx /= S; cz /= S;

    for (let s = 0; s < S; s++) {
      const a = cfg.anchors[s];
      for (let k = 0; k <= K; k++) {
        const f = 1 - this.cfg.taper * (k / K);
        const p: VerletPoint = {
          x: cx + (a.x - cx) * f,
          y: a.y - k * cfg.segLength,
          z: cz + (a.z - cz) * f,
          px: 0, py: 0, pz: 0,
          pinned: k === 0,
        };
        p.px = p.x; p.py = p.y; p.pz = p.z;
        this.points.push(p);
      }
    }

    // constraints: verticals along each strand + horizontal ring links between neighbors
    for (let s = 0; s < S; s++) {
      for (let k = 0; k < K; k++) this.constraints.push([idx(s, k), idx(s, k + 1), cfg.segLength]);
      const s2 = (s + 1) % S;
      const a = cfg.anchors[s], b = cfg.anchors[s2];
      const ringBase = Math.hypot(b.x - a.x, b.z - a.z);
      for (let k = 1; k <= K; k++) {
        this.constraints.push([idx(s, k), idx(s2, k), ringBase * (1 - this.cfg.taper * (k / K))]);
      }
    }
  }

  /**
   * Fixed-step integrate + relax. `ball` is a one-way pusher: points inside the ball volume are
   * projected to its surface and pick up a fraction of its velocity; the ball itself is untouched.
   */
  step(dt: number, ball: Vec3Like & { radius: number; vx?: number; vy?: number; vz?: number }): void {
    const g = this.cfg.gravity, damp = this.cfg.damping;
    const gdt2 = g * dt * dt;
    for (const p of this.points) {
      if (p.pinned) continue;
      const vx = (p.x - p.px) * damp;
      const vy = (p.y - p.py) * damp;
      const vz = (p.z - p.pz) * damp;
      p.px = p.x; p.py = p.y; p.pz = p.z;
      p.x += vx; p.y += vy + gdt2; p.z += vz;
    }
    const r = ball.radius + 0.01, r2 = r * r;
    for (const p of this.points) {
      if (p.pinned) continue;
      const dx = p.x - ball.x, dy = p.y - ball.y, dz = p.z - ball.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < r2 && d2 > 1e-9) {
        const d = Math.sqrt(d2);
        const push = (r - d) / d;
        p.x += dx * push; p.y += dy * push; p.z += dz * push;
        if (ball.vx !== undefined) p.px -= ball.vx * dt * 0.35;
        if (ball.vy !== undefined) p.py -= ball.vy * dt * 0.35;
        if (ball.vz !== undefined) p.pz -= ball.vz * dt * 0.35;
      }
    }
    for (let i = 0; i < this.cfg.iterations; i++) {
      for (const [ia, ib, rest] of this.constraints) {
        const a = this.points[ia], b = this.points[ib];
        const aPin = a.pinned, bPin = b.pinned;
        if (aPin && bPin) continue;
        const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
        const d = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-9;
        const diff = (d - rest) / d;
        if (aPin) { b.x -= dx * diff; b.y -= dy * diff; b.z -= dz * diff; }
        else if (bPin) { a.x += dx * diff; a.y += dy * diff; a.z += dz * diff; }
        else {
          const h = diff * 0.5;
          a.x += dx * h; a.y += dy * h; a.z += dz * h;
          b.x -= dx * h; b.y -= dy * h; b.z -= dz * h;
        }
      }
    }
  }

  /** flat XYZ positions for line rendering (strand-major, points.length * 3 floats) */
  writePositions(out: Float32Array): void {
    for (let i = 0; i < this.points.length; i++) {
      out[i * 3] = this.points[i].x;
      out[i * 3 + 1] = this.points[i].y;
      out[i * 3 + 2] = this.points[i].z;
    }
  }

  get positionCount(): number { return this.points.length; }
}
