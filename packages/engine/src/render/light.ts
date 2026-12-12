/** Directional light + shadow camera (ortho fitted to scene bounds). */

import { m4LookAt, m4Mul, m4OrthoZ01, Mat4, Vec3, v3 } from '../math';

export class DirectionalLight {
  /** direction the light TRAVELS (unit-ish; normalized internally) */
  direction: Vec3 = v3(-0.55, -1.0, -0.4);
  color: Vec3 = v3(1.0, 0.94, 0.82);
  intensity = 1.7;
  /** hemisphere ambient: sky/ground colors + sky.w = ambient intensity */
  skyColor: Vec3 = v3(0.30, 0.36, 0.47);
  groundColor: Vec3 = v3(0.16, 0.14, 0.12);
  ambientIntensity = 0.5;

  /** WebGPU 0..1-depth shadow fit; the current WebGL2 fallback deliberately does not consume it. */
  shadowCenter: Vec3 = v3(0, 0.8, 0);
  shadowRadius = 8;
  readonly viewProj: Mat4;

  constructor() { this.viewProj = new Float32Array(16); }

  updateShadowCamera(): void {
    const d = this.direction;
    const len = Math.hypot(d[0], d[1], d[2]) || 1;
    const dx = d[0] / len, dy = d[1] / len, dz = d[2] / len;
    const dist = this.shadowRadius * 2.4;
    const eye = v3(
      this.shadowCenter[0] - dx * dist,
      this.shadowCenter[1] - dy * dist,
      this.shadowCenter[2] - dz * dist,
    );
    const up = Math.abs(dy) > 0.99 ? v3(0, 0, 1) : v3(0, 1, 0);
    const view = m4LookAt(new Float32Array(16), eye, this.shadowCenter, up);
    const proj = m4OrthoZ01(new Float32Array(16), -this.shadowRadius, this.shadowRadius, -this.shadowRadius, this.shadowRadius, 0.5, dist * 2);
    m4Mul(this.viewProj, proj, view);
  }

  /** pack into the Light uniform layout (128 B): viewProj(64) dir+intensity(16) color(16) sky(16) ground(16) */
  pack(out: Float32Array): void {
    let o = 16;
    const d = this.direction, len = Math.hypot(d[0], d[1], d[2]) || 1;
    out[o++] = d[0] / len; out[o++] = d[1] / len; out[o++] = d[2] / len; out[o++] = this.intensity;
    out[o++] = this.color[0]; out[o++] = this.color[1]; out[o++] = this.color[2]; out[o++] = 0;
    out[o++] = this.skyColor[0]; out[o++] = this.skyColor[1]; out[o++] = this.skyColor[2]; out[o++] = this.ambientIntensity;
    out[o++] = this.groundColor[0]; out[o++] = this.groundColor[1]; out[o++] = this.groundColor[2]; out[o++] = 0;
    out.set(this.viewProj, 0);
  }
}
