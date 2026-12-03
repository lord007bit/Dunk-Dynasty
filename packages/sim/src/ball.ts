/**
 * packages/sim/ball.ts — BallSystem: deterministic fixed-dt ball integration with gravity,
 * quadratic drag, Magnus (spin) lift, and substep-bounded continuous contact.
 *
 * No-tunneling guarantee: per-substep center motion is bounded by BALL.maxSubstepMotion (0.04 m),
 * which is far below the smallest static-shape overlap window (rim tube: 0.137 m, board: 0.146 m)
 * — a property test sweeps extreme velocities and asserts no pass-through.
 *
 * Determinism: float64 only; sqrt is the only "transcendental-adjacent" op (correctly rounded;
 * Math.hypot/sin/cos are implementation-approximated and banned here).
 */

import { BALL, COURT } from './constants';
import { findContact, resolveContact, restitutionFor, frictionFor, type ContactHit } from './contact';
import { len3 } from './quant';
import type { BallState, HoopConfig } from './state';

/** bounce impulse below this impact speed is the rest-constraint, not an event */
export const RESTING_IMPACT = 0.55;

/** per-step contact outcome (optional stats out-param of stepBall) */
export interface StepContactStats { bounces: number; byShape: Record<string, number> }

/** one fixed-dt integration step (with internal substeps + contact resolution).
 *  Returns meaningful bounce count (impact speed > RESTING_IMPACT; resting micro-impulses
 *  are the rest constraint, not events). */
export function stepBall(ball: BallState, dt: number, hoop: HoopConfig, stats?: StepContactStats): number {
  // substep count from worst-case motion (velocity + gravity contribution)
  const speed = len3(ball.vx, ball.vy, ball.vz);
  const motion = speed * dt;
  const n = Math.max(1, Math.ceil(motion / BALL.maxSubstepMotion));
  const h = dt / n;
  const hit: ContactHit = { nx: 0, ny: 0, nz: 0, depth: 0, shape: 'floor' };
  let bounces = 0;

  for (let s = 0; s < n; s++) {
    // forces: gravity, quadratic drag, Magnus (a = kM · (ω × v))
    const v = len3(ball.vx, ball.vy, ball.vz);
    let ax = -BALL.kDrag * v * ball.vx;
    let ay = BALL.gravityY - BALL.kDrag * v * ball.vy;
    let az = -BALL.kDrag * v * ball.vz;
    // ω × v
    const cx = ball.wy * ball.vz - ball.wz * ball.vy;
    const cy = ball.wz * ball.vx - ball.wx * ball.vz;
    const cz = ball.wx * ball.vy - ball.wy * ball.vx;
    ax += BALL.kMagnus * cx;
    ay += BALL.kMagnus * cy;
    az += BALL.kMagnus * cz;

    // semi-implicit Euler
    ball.vx += ax * h;
    ball.vy += ay * h;
    ball.vz += az * h;
    ball.x += ball.vx * h;
    ball.y += ball.vy * h;
    ball.z += ball.vz * h;

    // contacts (loop: a substep can create a new contact after separation — cap iterations)
    for (let it = 0; it < 3; it++) {
      if (!findContact(ball, hoop, hit)) break;
      const frictionGate = hit.shape === 'floor' ? RESTING_IMPACT : 0;
      const impact = resolveContact(ball, hit, restitutionFor(hit.shape), frictionFor(hit.shape), frictionGate);
      if (impact > 0) {
        if (impact > RESTING_IMPACT) {
          bounces++;
          if (stats) stats.byShape[hit.shape] = (stats.byShape[hit.shape] ?? 0) + 1;
        }
        // rolling transition on floor: sub-bounce impact → rest + roll (rolling regime;
        // friction is gated so it does not bleed tangential speed at rest)
        if (hit.shape === 'floor' && impact <= RESTING_IMPACT) {
          ball.vy = 0;
          ball.y = COURT.ballRadius;
          // rolling resistance on horizontal velocity
          const hs = len3(ball.vx, 0, ball.vz);
          if (hs > 1e-6) {
            const dec = Math.min(BALL.rollingResistance * h, hs);
            const k = (hs - dec) / hs;
            ball.vx *= k; ball.vz *= k;
          }
          // spin couple toward rolling (ω = (n × v)/r; n = +Y)
          const inv = 1 / COURT.ballRadius;
          const twx = (-ball.vz) * inv;
          const twz = (ball.vx) * inv;
          ball.wx += (twx - ball.wx) * 0.5;
          ball.wz += (twz - ball.wz) * 0.5;
          ball.wy *= 0.95;
        }
      }
    }
  }
  return bounces;
}

/** spin axis for a shot: backspin about v̂h × up (soft-touch Magnus) */
export function applyShotSpin(ball: BallState): void {
  const hs = len3(ball.vx, 0, ball.vz);
  if (hs < 1e-6) return;
  // v̂h × up(0,1,0) = (vẑ·0 - 0·1? compute: (a × b) with a=(ax,0,az), b=(0,1,0):
  // (0*0 - az*1, az*0 - ax*0, ax*1 - 0*0) = (-az, 0, ax)
  ball.wx = (-ball.vz / hs) * BALL.shotBackspin;
  ball.wy = 0;
  ball.wz = (ball.vx / hs) * BALL.shotBackspin;
}
