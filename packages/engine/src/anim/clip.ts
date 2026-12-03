/**
 * Animation sampling — per-channel TRS evaluation over glTF clips.
 * Supports LINEAR (lerp/slerp), STEP, CUBICSPLINE (Hermite per component; rotation normalized).
 */

import type { AnimSampler } from '../assets/glb';

/** evaluate sampler at time t (seconds, already wrapped by caller) into out[0..dim) */
export function sampleSampler(s: AnimSampler, t: number, out: Float32Array, qNormalize: boolean): void {
  const { times, values, dim } = s;
  const n = times.length;
  if (n === 0) return;
  if (t <= times[0]) { copyKey(s, 0, out); if (qNormalize && dim === 4) normalizeQuat(out); return; }
  if (t >= times[n - 1]) { copyKey(s, n - 1, out); if (qNormalize && dim === 4) normalizeQuat(out); return; }
  // binary search for upper bound
  let hi = 1, lo = 0;
  {
    let a = 0, b = n - 1;
    while (b - a > 1) { const m = (a + b) >> 1; if (times[m] <= t) a = m; else b = m; }
    lo = a; hi = b;
  }
  const t0 = times[lo], t1 = times[hi];
  const dt = t1 - t0;
  const u = dt > 0 ? (t - t0) / dt : 0;

  if (s.interpolation === 'STEP') { copyKey(s, lo, out); if (qNormalize && dim === 4) normalizeQuat(out); return; }

  if (s.interpolation === 'CUBICSPLINE') {
    // values layout per key: [in-tangent, value, out-tangent] × dim
    const base0 = lo * 3 * dim, base1 = hi * 3 * dim;
    const v0 = dim, o0 = 2 * dim, i1 = 0, v1 = dim;
    for (let c = 0; c < dim; c++) {
      const p0 = values[base0 + v0 + c];
      const p1 = values[base1 + v1 + c];
      // tangents stored as per-second; scale by dt (glTF spec appendix)
      const m0 = values[base0 + o0 + c] * dt;
      const m1 = values[base1 + i1 + c] * dt;
      const u2 = u * u, u3 = u2 * u;
      out[c] = (2*u3 - 3*u2 + 1) * p0 + (u3 - 2*u2 + u) * m0 + (-2*u3 + 3*u2) * p1 + (u3 - u2) * m1;
    }
    if (dim === 4) normalizeQuat(out);
    return;
  }

  // LINEAR
  const base0 = lo * dim, base1 = hi * dim;
  if (dim === 4) {
    // quaternion nlerp (normalize-after; adequate vs slerp for adjacent clip keys — documented)
    let dot = 0;
    for (let c = 0; c < 4; c++) dot += values[base0 + c] * values[base1 + c];
    const sign = dot < 0 ? -1 : 1;
    for (let c = 0; c < 4; c++) out[c] = values[base0 + c] * (1 - u) + values[base1 + c] * sign * u;
    normalizeQuat(out);
  } else {
    for (let c = 0; c < dim; c++) out[c] = values[base0 + c] * (1 - u) + values[base1 + c] * u;
  }
}

function copyKey(s: AnimSampler, key: number, out: Float32Array): void {
  const { values, dim } = s;
  const base = s.interpolation === 'CUBICSPLINE' ? key * 3 * dim + dim : key * dim;
  for (let c = 0; c < dim; c++) out[c] = values[base + c];
}

function normalizeQuat(v: Float32Array): void {
  const l = Math.hypot(v[0], v[1], v[2], v[3]) || 1;
  v[0] /= l; v[1] /= l; v[2] /= l; v[3] /= l;
}

/** wrap time into [0, duration] for looping clips */
export function wrapTime(t: number, duration: number): number {
  if (duration <= 0) return 0;
  const m = t % duration;
  return m < 0 ? m + duration : m;
}
