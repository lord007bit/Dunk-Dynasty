/**
 * packages/sim/contact.ts — analytic sphere contacts: floor plane, backboard OBB (axis-aligned
 * thin box), rim torus (sphere-vs-centerline-circle), pole capped segment.
 *
 * Per basketball-physics-sim skill: impulse response with restitution + bounded tangential
 * friction; positional separation resolves penetration. All math: float64 + sqrt only.
 */

import { BALL, COURT } from './constants';
import { len3, norm3 } from './quant';
import type { BallState, HoopConfig } from './state';

export interface ContactHit {
  /** unit normal pointing from surface toward ball center */
  nx: number; ny: number; nz: number;
  /** penetration depth (m) */
  depth: number;
  /** which shape */
  shape: 'floor' | 'board' | 'rim' | 'pole';
}

const tmpN = new Float64Array(3);

/**
 * find the deepest contact for the ball against the static court set.
 * Only ONE contact is resolved per call (deepest-first loop by caller).
 */
export function findContact(ball: BallState, hoop: HoopConfig, out: ContactHit): boolean {
  let best = false;
  let bestDepth = -1;
  const r = COURT.ballRadius;

  // --- floor plane y=0 ---
  {
    const depth = r - ball.y;
    if (depth > 0 && depth > bestDepth) {
      bestDepth = depth;
      out.nx = 0; out.ny = 1; out.nz = 0;
      out.depth = depth;
      out.shape = 'floor';
      best = true;
    }
  }

  // --- backboard: axis-aligned box, thin on X ---
  {
    const cx = hoop.boardCenter[0];
    const cy = hoop.boardCenter[1];
    const cz = hoop.boardCenter[2];
    const hx = COURT.backboardThickness / 2;
    const hy = COURT.backboardH / 2;
    const hz = COURT.backboardW / 2;
    // closest point on box
    const px = clamp(ball.x, cx - hx, cx + hx);
    const py = clamp(ball.y, cy - hy, cy + hy);
    const pz = clamp(ball.z, cz - hz, cz + hz);
    const dx = ball.x - px, dy = ball.y - py, dz = ball.z - pz;
    const d = len3(dx, dy, dz);
    if (d < r) {
      // normal from box surface to ball center; if center inside box, push along face normal
      if (d > 1e-9) {
        norm3(tmpN, dx, dy, dz);
      } else {
        tmpN[0] = hoop.boardNormalX; tmpN[1] = 0; tmpN[2] = 0;
      }
      const depth = d > 1e-9 ? r - d : r + (hoop.boardNormalX > 0 ? cx + hx - ball.x : ball.x - (cx - hx));
      if (depth > bestDepth) {
        bestDepth = depth;
        out.nx = tmpN[0]; out.ny = tmpN[1]; out.nz = tmpN[2];
        out.depth = depth;
        out.shape = 'board';
        best = true;
      }
    }
  }

  // --- rim torus: closest point on horizontal centerline circle ---
  {
    const cx = hoop.rimCenter[0], cy = hoop.rimCenter[1], cz = hoop.rimCenter[2];
    const R = COURT.rimRadius;
    const dx0 = ball.x - cx, dz0 = ball.z - cz;
    const radial = Math.sqrt(dx0 * dx0 + dz0 * dz0);
    // closest point on the circle (degenerate center → arbitrary radial direction)
    let ux = 0, uz = 0;
    if (radial > 1e-9) { ux = dx0 / radial; uz = dz0 / radial; }
    else { ux = 1; uz = 0; }
    const px = cx + R * ux;
    const py = cy;
    const pz = cz + R * uz;
    const dx = ball.x - px, dy = ball.y - py, dz = ball.z - pz;
    const d = len3(dx, dy, dz);
    const hitR = COURT.rimTubeRadius + r;
    if (d < hitR) {
      if (d > 1e-9) norm3(tmpN, dx, dy, dz);
      else { tmpN[0] = ux; tmpN[1] = 0; tmpN[2] = uz; }
      const depth = hitR - d;
      if (depth > bestDepth) {
        bestDepth = depth;
        out.nx = tmpN[0]; out.ny = tmpN[1]; out.nz = tmpN[2];
        out.depth = depth;
        out.shape = 'rim';
        best = true;
      }
    }
  }

  // --- pole: vertical segment ---
  {
    const px = hoop.boardCenter[0] - hoop.boardNormalX * 1.35; // matches bench pole offset
    const pz = hoop.boardCenter[2];
    const top = COURT.poleHeight;
    const cy = clamp(ball.y, 0, top);
    const dx = ball.x - px, dy = ball.y - cy, dz = ball.z - pz;
    const d = len3(dx, dy, dz);
    const hitR = 0.09 + r;
    if (d < hitR) {
      if (d > 1e-9) norm3(tmpN, dx, dy, dz);
      else { tmpN[0] = 1; tmpN[1] = 0; tmpN[2] = 0; }
      const depth = hitR - d;
      if (depth > bestDepth) {
        bestDepth = depth;
        out.nx = tmpN[0]; out.ny = tmpN[1]; out.nz = tmpN[2];
        out.depth = depth;
        out.shape = 'pole';
        best = true;
      }
    }
  }

  return best;
}

function clamp(x: number, lo: number, hi: number): number {
  return x < lo ? lo : x > hi ? hi : x;
}

/**
 * resolve a contact: positional separation + impulse (restitution along normal, bounded
 * Coulomb-style friction tangentially). Friction applies only when the normal impact speed
 * exceeds `frictionMinVn` (floor resting contact must NOT bleed tangential speed — rolling
 * resistance in ball.ts handles that regime; documented Phase-3 simplification).
 * Mutates ball in place. Returns the impact speed (-vn) when a bounce impulse was applied,
 * or 0 when the contact was already separating (no impulse).
 */
export function resolveContact(ball: BallState, hit: ContactHit, restitution: number, friction: number, frictionMinVn = 0): number {
  const { nx, ny, nz } = hit;
  // separate penetration first
  ball.x += nx * hit.depth;
  ball.y += ny * hit.depth;
  ball.z += nz * hit.depth;

  const vn = ball.vx * nx + ball.vy * ny + ball.vz * nz;
  if (vn >= 0) return 0; // already separating
  // normal impulse: reflect with restitution
  const jn = -(1 + restitution) * vn;
  ball.vx += jn * nx;
  ball.vy += jn * ny;
  ball.vz += jn * nz;
  // friction: bounded Coulomb-style tangential impulse — only on genuine impacts
  if (-vn > frictionMinVn) {
    const tvx = ball.vx - (ball.vx * nx + ball.vy * ny + ball.vz * nz) * nx;
    const tvy = ball.vy - (ball.vx * nx + ball.vy * ny + ball.vz * nz) * ny;
    const tvz = ball.vz - (ball.vx * nx + ball.vy * ny + ball.vz * nz) * nz;
    const tl = len3(tvx, tvy, tvz);
    if (tl > 1e-9) {
      const jt = Math.min(friction * jn, tl);
      ball.vx -= (tvx / tl) * jt;
      ball.vy -= (tvy / tl) * jt;
      ball.vz -= (tvz / tl) * jt;
    }
  }
  // contact damps spin slightly (energy loss into surface)
  ball.wx *= 0.98; ball.wy *= 0.98; ball.wz *= 0.98;
  return -vn;
}

/** restitution lookup per shape */
export function restitutionFor(shape: ContactHit['shape']): number {
  switch (shape) {
    case 'floor': return BALL.restitutionFloor;
    case 'board': return BALL.restitutionBoard;
    case 'rim': return BALL.restitutionRim;
    case 'pole': return BALL.restitutionPole;
  }
}

/** friction lookup per shape */
export function frictionFor(shape: ContactHit['shape']): number {
  switch (shape) {
    case 'floor': return BALL.floorFriction;
    case 'board': return 0.12;
    case 'rim': return 0.18;
    case 'pole': return 0.25;
  }
}
