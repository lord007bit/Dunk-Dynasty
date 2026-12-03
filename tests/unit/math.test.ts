/** Math correctness vs gl-matrix oracle (dev-only dependency; engine runtime stays dependency-free). */
import { describe, it, expect } from 'vitest';
import { mat4, quat } from 'gl-matrix';
import {
  m4Mul, m4LookAt, m4Invert, m4TransformPoint, m4PerspectiveZ01, m4OrthoZ01, m4FromTRS,
  q4FromAxisAngle, q4Mul, q4Normalize, q4Slerp, q4Identity, v3, m4, m4Identity,
} from '../../packages/engine/src/math';

const close = (a: number | ArrayLike<number>, b: number | ArrayLike<number>, eps = 1e-4): boolean => {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) <= eps;
  const fa = a as Float32Array, fb = b as Float32Array;
  if (fa.length !== fb.length) return false;
  for (let i = 0; i < fa.length; i++) if (Math.abs(fa[i] - fb[i]) > eps) return false;
  return true;
};

describe('math vs gl-matrix oracle', () => {
  it('mat4 multiply matches gl-matrix', () => {
    for (let trial = 0; trial < 50; trial++) {
      const a = new Float32Array(Array.from({ length: 16 }, (_, i) => Math.sin(i + trial * 1.7)));
      const b = new Float32Array(Array.from({ length: 16 }, (_, i) => Math.cos(i * 0.7 + trial)));
      const ours = m4Mul(new Float32Array(16), a, b);
      const gm = mat4.mul(new Float32Array(16), a, b);
      expect(close(ours, gm)).toBe(true);
    }
  });

  it('lookAt matches gl-matrix', () => {
    const eye = v3(3, 4, 5), target = v3(0, 1, 0), up = v3(0, 1, 0);
    const ours = m4LookAt(new Float32Array(16), eye, target, up);
    const gm = mat4.lookAt(new Float32Array(16), eye as unknown as Float32Array, target as unknown as Float32Array, up as unknown as Float32Array);
    expect(close(ours, gm)).toBe(true);
  });

  it('invert matches gl-matrix on rigid transforms', () => {
    for (let trial = 0; trial < 30; trial++) {
      const axis = v3(Math.sin(trial), 1, Math.cos(trial));
      const q = q4FromAxisAngle(new Float32Array(4), axis, trial * 0.37);
      const m = m4FromTRS(new Float32Array(16), v3(trial, trial * 2, -trial), q, v3(1, 1, 1));
      const ours = m4Invert(new Float32Array(16), m);
      const gm = mat4.invert(new Float32Array(16), m);
      expect(gm).not.toBeNull();
      expect(close(ours, gm!)).toBe(true);
      // round-trip: m * inv(m) = identity
      const rt = m4Mul(new Float32Array(16), m, ours);
      expect(close(rt, m4Identity(new Float32Array(16)))).toBe(true);
    }
  });

  it('perspective Z01 maps near→0 and far→1 in NDC depth', () => {
    const proj = m4PerspectiveZ01(new Float32Array(16), Math.PI / 4, 1.6, 0.1, 100);
    const near = m4TransformPoint(v3(), proj, v3(0, 0, -0.1));
    const far = m4TransformPoint(v3(), proj, v3(0, 0, -100));
    expect(near[2]).toBeCloseTo(0, 5);
    expect(far[2]).toBeCloseTo(1, 5);
    // in-frustum point stays in NDC
    const mid = m4TransformPoint(v3(), proj, v3(0.2, 0.2, -5));
    expect(Math.abs(mid[0])).toBeLessThan(1); expect(Math.abs(mid[1])).toBeLessThan(1); expect(mid[2]).toBeGreaterThan(0);
  });

  it('ortho Z01 maps near→0 and far→1', () => {
    const proj = m4OrthoZ01(new Float32Array(16), -2, 2, -2, 2, 0.5, 20);
    const near = m4TransformPoint(v3(), proj, v3(0, 0, -0.5));
    const far = m4TransformPoint(v3(), proj, v3(0, 0, -20));
    expect(near[2]).toBeCloseTo(0, 5);
    expect(far[2]).toBeCloseTo(1, 5);
    expect(m4TransformPoint(v3(), proj, v3(-2, 2, -1))[0]).toBeCloseTo(-1, 5);
  });

  it('quat fromAxisAngle + multiply match gl-matrix', () => {
    const a = q4FromAxisAngle(new Float32Array(4), v3(0, 1, 0), Math.PI / 3);
    const b = q4FromAxisAngle(new Float32Array(4), v3(1, 0, 0), Math.PI / 5);
    q4Normalize(a, a); q4Normalize(b, b);
    const ours = q4Mul(new Float32Array(4), a, b);
    const qa = quat.setAxisAngle(quat.create(), [0, 1, 0], Math.PI / 3);
    const qb = quat.setAxisAngle(quat.create(), [1, 0, 0], Math.PI / 5);
    const gm = quat.mul(quat.create(), qa, qb);
    expect(close(ours, gm)).toBe(true);
  });

  it('slerp endpoints and midpoint sanity', () => {
    const a = q4Identity(new Float32Array(4));
    const b = q4FromAxisAngle(new Float32Array(4), v3(0, 1, 0), Math.PI);
    const mid = q4Slerp(new Float32Array(4), a, b, 0.5);
    expect(mid[3]).toBeCloseTo(Math.cos(Math.PI / 4), 4); // half-way rotation angle π/4
    expect(close(q4Slerp(new Float32Array(4), a, b, 0), a)).toBe(true);
    expect(close(q4Slerp(new Float32Array(4), a, b, 1), b)).toBe(true);
  });

  it('transformPoint applies translation', () => {
    const m = m4();
    m[12] = 2; m[13] = 3; m[14] = 4;
    const p = m4TransformPoint(v3(), m, v3(1, 1, 1));
    expect(Array.from(p)).toEqual([3, 4, 5]);
  });
});
