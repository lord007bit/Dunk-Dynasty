/** Camera rig: orbit + follow modes, perspective with 0..1 depth. */

import { m4LookAt, m4Mul, m4PerspectiveZ01, m4, v3, Mat4, Vec3, v3Lerp } from '../math';

export type CameraMode = 'orbit' | 'follow';

export class Camera {
  readonly view: Mat4 = m4();
  readonly viewProj: Mat4 = m4();
  readonly position: Vec3 = v3(0, 2, 6);
  private readonly target: Vec3 = v3();
  fovY = 50 * Math.PI / 180;
  near = 0.1;
  far = 200;
  mode: CameraMode = 'orbit';

  // orbit state
  azimuth = Math.PI * 0.25;
  elevation = 0.35;
  radius = 7;
  private orbitAzimuthSpeed = 0.06; // rad/s auto-orbit
  autoOrbit = true;

  // follow state
  followTarget: Vec3 | null = null;
  private followPos: Vec3 = v3(0, 3, 8);

  // orbit input intents (rad/s, set by input system each frame)
  orbitPanX = 0;
  orbitPanY = 0;
  orbitZoom = 0;

  update(dt: number, aspect: number): void {
    if (this.mode === 'orbit') {
      if (this.autoOrbit && this.orbitPanX === 0) this.azimuth += this.orbitAzimuthSpeed * dt;
      this.azimuth += this.orbitPanX;
      this.elevation = Math.min(1.45, Math.max(-0.15, this.elevation + this.orbitPanY));
      this.radius = Math.min(20, Math.max(2.5, this.radius * (1 + this.orbitZoom)));
      this.orbitPanX = 0; this.orbitPanY = 0; this.orbitZoom = 0;
      const cy = Math.cos(this.elevation);
      this.position[0] = this.target[0] + Math.sin(this.azimuth) * cy * this.radius;
      this.position[1] = this.target[1] + Math.sin(this.elevation) * this.radius;
      this.position[2] = this.target[2] + Math.cos(this.azimuth) * cy * this.radius;
    } else if (this.followTarget) {
      const desired = v3(
        this.followTarget[0] + 4.5, this.followTarget[1] + 3.2, this.followTarget[2] + 7.5,
      );
      v3Lerp(this.followPos, this.followPos, desired, Math.min(1, dt * 4));
      this.position[0] = this.followPos[0]; this.position[1] = this.followPos[1]; this.position[2] = this.followPos[2];
      this.target[0] = this.followTarget[0]; this.target[1] = this.followTarget[1]; this.target[2] = this.followTarget[2];
    }

    const proj = m4PerspectiveZ01(new Float32Array(16), this.fovY, aspect, this.near, this.far);
    m4LookAt(this.view, this.position, this.target, v3(0, 1, 0));
    m4Mul(this.viewProj, proj, this.view);
  }

  setTarget(x: number, y: number, z: number): void { this.target[0] = x; this.target[1] = y; this.target[2] = z; }
  getTarget(): Vec3 { return this.target; }
}
