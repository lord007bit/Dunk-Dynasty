/**
 * anim/pose.ts — PoseRuntime: the Phase-3 animation layer on top of P2's single-clip Animator.
 *
 *  - 1D locomotion blend tree (idle→walk→jog→sprint, phase-normalized, crossfade by param)
 *  - lower-body = clip layer; upper-body = procedural layer (arm 2-bone IK to the REAL ball
 *    position / aim point — UAL ships no dribble/shoot clips; documented in the phase report)
 *  - foot placement: stance-phase foot locking (no foot sliding on flat ground) + leg IK
 *  - look-at (head) with clamps
 *  - animation events: footfall phases DERIVED from clip data at load (foot height minima)
 *
 * Output: joint matrices for the existing GPU skinning pipeline (same layout as Animator).
 */

import { sampleSampler } from './clip';
import { computeGlobalMatrices, computeJointMatrices } from './skin';
import { solveTwoBone, type TwoBoneChain } from './ik';
import { v3, v3Sub, v3Add, v3Scale, v3Normalize, v3Len, v3Dot, v3Cross, type Vec3 } from '../math';
import type { GlbDocument, AnimClip } from '../assets/glb';

const LOCOMOTION_CLIPS = ['Idle_Loop', 'Walk_Loop', 'Jog_Fwd_Loop', 'Sprint_Loop'];
/** speed (m/s) anchors for the 1D blend param */
const SPEED_ANCHORS = [0, 1.4, 3.2, 5.6];

export interface PoseDrive {
  /** horizontal speed (m/s) — from the sim player state */
  speed: number;
  /** real ball world position (sim) — arms reach it while dribbling/charging */
  ballWorld: { x: number; y: number; z: number } | null;
  /** shot pocket: arms hold the ball at the chest (overrides dribble reach) */
  aiming: boolean;
  /** follow-through timer after release (arms extend toward the hoop) */
  shootFollow: { x: number; y: number; z: number } | null;
  /** head look-at target */
  lookAt: { x: number; y: number; z: number } | null;
}

export class PoseRuntime {
  readonly doc: GlbDocument;
  readonly jointMatrices: Float32Array | null;
  readonly jointCount: number;
  private globals: Float32Array;
  private clips: AnimClip[] = [];
  private n: number;
  private trans: Float32Array;   // bind pose TRS (rest)
  private rot: Float32Array;
  private scale: Float32Array;
  private tmp4 = new Float32Array(4);
  private phase = 0;
  private footfallPhases: { left: number[]; right: number[] } = { left: [], right: [] };
  private footLock = { left: { active: false, x: 0, z: 0 }, right: { active: false, x: 0, z: 0 } };
  private legL: TwoBoneChain; private legR: TwoBoneChain;
  private armL: TwoBoneChain; private armR: TwoBoneChain;
  private headIndex = -1;
  private restL1L = 0.4; private restL2L = 0.4; private restL1R = 0.4; private restL2R = 0.4;
  private restArmL1 = 0.28; private restArmL2 = 0.26;
  private parents: Int32Array;
  /** events since last consume ('footfallL' | 'footfallR'); caller drains the array */
  events: string[] = [];

  constructor(doc: GlbDocument) {
    this.doc = doc;
    this.n = doc.nodes.length;
    this.globals = new Float32Array(this.n * 16);
    for (const name of LOCOMOTION_CLIPS) {
      const c = doc.clips.find((k) => k.name === name);
      if (c) this.clips.push(c);
    }
    this.jointCount = doc.skins.length > 0 ? doc.skins[0].joints.length : 0;
    this.jointMatrices = doc.skins.length > 0 ? new Float32Array(this.jointCount * 16) : null;
    this.trans = new Float32Array(this.n * 3);
    this.rot = new Float32Array(this.n * 4);
    this.scale = new Float32Array(this.n * 3);
    for (let i = 0; i < this.n; i++) {
      const trs = doc.nodes[i].trs;
      if (trs) {
        this.trans.set(trs.translation, i * 3);
        this.rot.set(trs.rotation, i * 4);
        this.scale.set(trs.scale, i * 3);
      } else {
        this.rot[i * 4 + 3] = 1;
        this.scale[i * 3] = 1; this.scale[i * 3 + 1] = 1; this.scale[i * 3 + 2] = 1;
      }
    }
    // parent map (from children lists; roots = scene nodes)
    this.parents = new Int32Array(this.n).fill(-1);
    for (let i = 0; i < this.n; i++) for (const c of doc.nodes[i].children) if (c < this.n) this.parents[c] = i;
    // rig indices
    const idx = (name: string) => doc.nodes.findIndex((nd) => nd.name === name);
    this.legL = { root: idx('thigh_l'), mid: idx('calf_l'), leaf: idx('foot_l') };
    this.legR = { root: idx('thigh_r'), mid: idx('calf_r'), leaf: idx('foot_r') };
    this.armL = { root: idx('upperarm_l'), mid: idx('lowerarm_l'), leaf: idx('hand_l') };
    this.armR = { root: idx('upperarm_r'), mid: idx('lowerarm_r'), leaf: idx('hand_r') };
    this.headIndex = idx('Head');
    // initial compose (for rest lengths + footfall derivation)
    computeGlobalMatrices(doc, this.globals);
    // rest lengths
    const pB = this.worldPos(this.legL.mid); const pA = this.worldPos(this.legL.root); const pC = this.worldPos(this.legL.leaf);
    this.restL1L = Math.max(0.05, v3Len(v3Sub(v3(), pB, pA)));
    this.restL2L = Math.max(0.05, v3Len(v3Sub(v3(), pC, pB)));
    const pB2 = this.worldPos(this.legR.mid); const pA2 = this.worldPos(this.legR.root); const pC2 = this.worldPos(this.legR.leaf);
    this.restL1R = Math.max(0.05, v3Len(v3Sub(v3(), pB2, pA2)));
    this.restL2R = Math.max(0.05, v3Len(v3Sub(v3(), pC2, pB2)));
    const aB = this.worldPos(this.armL.mid); const aA = this.worldPos(this.armL.root);
    this.restArmL1 = Math.max(0.05, v3Len(v3Sub(v3(), aB, aA)));
    const aC = this.worldPos(this.armL.leaf);
    this.restArmL2 = Math.max(0.05, v3Len(v3Sub(v3(), aC, aB)));
    // footfall phases: foot world-height minima over the Jog cycle (derived, not authored)
    this.deriveFootfalls();
  }

  private worldPos(j: number): Vec3 {
    const m = this.globals.subarray(j * 16, j * 16 + 16);
    return v3(m[12], m[13], m[14]);
  }

  /** find foot-height minima phases from the jog clip (deterministic derivation) */
  private deriveFootfalls(): void {
    const jog = this.doc.clips.find((c) => c.name === 'Jog_Fwd_Loop');
    if (!jog) return;
    const footJoints = [this.legL.leaf, this.legR.leaf];
    const N = 60;
    const heights: number[][] = [[], []];
    // sample jog clip into nodes and read foot heights via a temp globals walk
    for (let s = 0; s < N; s++) {
      const t = (s / N) * jog.duration;
      this.resetToBind();
      this.sampleClipIntoNodes(jog, t, 1);
      computeGlobalMatrices(this.doc, this.globals);
      for (let f = 0; f < 2; f++) heights[f].push(this.worldPos(footJoints[f])[1]);
    }
    for (let f = 0; f < 2; f++) {
      const h = heights[f];
      const min = Math.min(...h);
      // local minima below (min + 25% of range) → stance-phase centers
      const range = Math.max(...h) - min || 1;
      const phases: number[] = [];
      for (let s = 0; s < N; s++) {
        const prev = h[(s - 1 + N) % N], next = h[(s + 1) % N];
        if (h[s] <= prev && h[s] <= next && h[s] < min + range * 0.25) {
          phases.push(s / N);
        }
      }
      // merge adjacent
      const merged: number[] = [];
      for (const p of phases) {
        if (merged.length === 0 || Math.abs(p - merged[merged.length - 1]) > 0.08) merged.push(p);
      }
      if (f === 0) this.footfallPhases.left = merged; else this.footfallPhases.right = merged;
    }
  }

  private resetToBind(): void {
    for (let i = 0; i < this.n; i++) {
      const trs = this.doc.nodes[i].trs;
      if (trs) {
        trs.translation.set(this.trans.subarray(i * 3, i * 3 + 3));
        trs.rotation.set(this.rot.subarray(i * 4, i * 4 + 4));
        trs.scale.set(this.scale.subarray(i * 3, i * 3 + 3));
      }
    }
  }

  private sampleClipIntoNodes(clip: AnimClip, t: number, weight: number): void {
    for (const ch of clip.channels) {
      const node = this.doc.nodes[ch.node];
      if (!node?.trs) continue;
      sampleSampler(ch.sampler, t, this.tmp4, ch.property === 'rotation');
      const target = ch.property === 'translation' ? node.trs.translation : ch.property === 'rotation' ? node.trs.rotation : node.trs.scale;
      const dim = ch.sampler.dim;
      for (let c = 0; c < dim; c++) {
        target[c] = target[c] * (1 - weight) + this.tmp4[c] * weight;
      }
    }
  }

  /** one visual-rate update; fills jointMatrices for GPU skinning */
  update(dt: number, drive: PoseDrive): void {
    // 1D blend param from speed (piecewise over SPEED_ANCHORS)
    const param = paramFromSpeed(drive.speed);
    // shared stride phase: cadence scales with speed (derived feel constant, visual-only)
    const cadence = 0.9 + drive.speed * 0.28;
    this.phase = (this.phase + dt * cadence) % 1;

    this.resetToBind();
    // locomotion blend: adjacent clip pair, phase-normalized sample times
    const seg = Math.min(2, Math.floor(param * 3));
    const frac = Math.min(1, Math.max(0, param * 3 - seg));
    const clipA = this.clips[seg], clipB = this.clips[Math.min(3, seg + 1)];
    if (clipA && clipB && frac > 0) {
      const tA = this.phase * clipA.duration;
      const tB = this.phase * clipB.duration;
      this.sampleClipIntoNodes(clipA, tA, 1);
      this.sampleClipIntoNodes(clipB, tB, frac * 0.9);
    } else if (clipA) {
      this.sampleClipIntoNodes(clipA, this.phase * clipA.duration, 1);
    }
    // (no cache flush here: sampleClipIntoNodes already wrote trs; IK mutates trs below)
    computeGlobalMatrices(this.doc, this.globals);

    // ---- foot placement (lower-body layer completion) ----
    this.updateFootTargets();
    const groundY = 0.02;
    for (const [leg, rest1, rest2, side] of [
      [this.legL, this.restL1L, this.restL2L, this.footLock.left],
      [this.legR, this.restL1R, this.restL2R, this.footLock.right],
    ] as Array<[TwoBoneChain, number, number, { active: boolean; x: number; z: number }]>) {
      const foot = this.worldPos(leg.leaf);
      const target = v3(foot[0], Math.max(groundY, foot[1]), foot[2]);
      if (side.active) { target[0] = side.x; target[2] = side.z; target[1] = groundY; }
      // knee hint: character forward + up
      const fwd = this.worldPos(this.legL.root); // hip ~ facing proxy
      void fwd;
      const root = this.worldPos(leg.root);
      const hint = v3Add(v3(), v3Add(v3(), root, v3(0, -0.1, 0)), v3Normalize(v3(), v3Cross(v3(), v3Sub(v3(), target, root), v3(0, 1, 0))));
      solveTwoBone(this.doc, this.parents, this.globals, leg, target, hint, rest1, rest2);
    }

    // ---- upper-body procedural layer: arms to the real ball / aim / follow-through ----
    // ballWorld wins (held/dribbling ball is authoritative); aiming/follow-through without a
    // live ball gets a procedural shot-pocket target ahead of the chest
    const handTarget = drive.shootFollow
      ? v3(drive.shootFollow.x, drive.shootFollow.y, drive.shootFollow.z)
      : drive.ballWorld
        ? v3(drive.ballWorld.x, drive.ballWorld.y, drive.ballWorld.z)
        : drive.aiming
          ? this.shotPocket()
          : null;
    if (handTarget) {
      const chest = this.worldPos(this.armR.root);
      const hintR = v3Add(v3(), v3Scale(v3(), v3Normalize(v3(), v3Sub(v3(), handTarget, chest)), 0.25), v3Add(v3(), chest, v3(0.25, 0.1, 0)));
      const hintL = v3Add(v3(), v3Scale(v3(), v3Normalize(v3(), v3Sub(v3(), handTarget, chest)), 0.25), v3Add(v3(), chest, v3(-0.25, 0.1, 0)));
      // measured rest lengths — inflated lengths would force the solver to shape a virtual
      // arm and the hand would never reach the ball (solveTwoBone clamps reach itself)
      solveTwoBone(this.doc, this.parents, this.globals, this.armR, handTarget, hintR, this.restArmL1, this.restArmL2);
      // left hand supports slightly behind the ball
      const support = v3Add(v3(), handTarget, v3(-0.18, -0.05, 0));
      solveTwoBone(this.doc, this.parents, this.globals, this.armL, support, hintL, this.restArmL1, this.restArmL2);
    }

    // ---- look-at (head, clamped) ----
    if (drive.lookAt && this.headIndex >= 0) {
      const head = this.worldPos(this.headIndex);
      const dir = v3Normalize(v3(), v3Sub(v3(), v3(drive.lookAt.x, drive.lookAt.y, drive.lookAt.z), head));
      const fwd = v3(this.globals[(this.headIndex) * 16], 0, this.globals[(this.headIndex) * 16 + 2]);
      const fLen = v3Len(fwd);
      if (fLen > 1e-5) {
        v3Normalize(fwd, fwd);
        const clamped = clampLookDir(fwd, dir, 1.0, 0.5);
        if (clamped) {
          const cross = v3Cross(v3(), fwd, clamped);
          if (v3Len(cross) > 1e-4) {
            // rotate head toward target with the character's facing as base — apply relative
            // to the world forward of the hips (stable)
            const hipFwd = this.hipForward();
            const cur = v3(hipFwd[0], clamped[1] * 0.4, hipFwd[2]);
            v3Normalize(cur, cur);
            solveHeadLook(this.doc, this.globals, this.headIndex, cur, clamped);
          }
        }
      }
    }

    // final compose → joint matrices (trs already carries clip+IK+look-at; bind cache is
    // ONLY a reset reference — flushing it here would wipe the procedural layers)
    computeGlobalMatrices(this.doc, this.globals);
    if (this.jointMatrices) computeJointMatrices(this.doc, this.doc.skins[0], this.globals, this.jointMatrices);
  }

  /** procedural shot-pocket target: ahead of the chest along the hip forward */
  private shotPocket(): Vec3 {
    const chest = this.worldPos(this.armR.root);
    const f = this.hipForward();
    return v3(chest[0] + f[0] * 0.28, chest[1] + 0.06, chest[2] + f[2] * 0.28);
  }

  private hipForward(): Vec3 {
    const pelvis = this.doc.nodes.findIndex((nd) => nd.name === 'pelvis');
    if (pelvis < 0) return v3(1, 0, 0);
    const m = this.globals.subarray(pelvis * 16, pelvis * 16 + 16);
    const f = v3(m[8], 0, m[10]); // +X column of rotation (character forward proxy)
    return v3Len(f) > 1e-5 ? v3Normalize(f, f) : v3(1, 0, 0);
  }

  private updateFootTargets(): void {
    const window = 0.09; // stance half-window (phase units)
    const inStance = (phases: number[], lock: { active: boolean; x: number; z: number }, leaf: number, side: 'L' | 'R'): void => {
      let on = false;
      for (const p of phases) {
        const d = Math.abs(phaseDist(this.phase, p));
        if (d < window) on = true;
      }
      if (on && !lock.active) {
        const w = this.worldPos(leaf);
        lock.active = true; lock.x = w[0]; lock.z = w[2];
        this.events.push('footfall' + side);
      } else if (!on && lock.active) {
        lock.active = false;
      }
    };
    inStance(this.footfallPhases.left, this.footLock.left, this.legL.leaf, 'L');
    inStance(this.footfallPhases.right, this.footLock.right, this.legR.leaf, 'R');
  }

  /** world position of a hand joint (for external sync/debug) */
  handWorld(side: 'l' | 'r'): Vec3 {
    const j = side === 'l' ? this.armL.leaf : this.armR.leaf;
    return this.worldPos(j);
  }

  /** world position of a foot joint (for foot-lock verification) */
  footWorld(side: 'l' | 'r'): Vec3 {
    const j = side === 'l' ? this.legL.leaf : this.legR.leaf;
    return this.worldPos(j);
  }

  /** foot-lock probe (tests/debug) */
  isFootLocked(side: 'l' | 'r'): boolean {
    return side === 'l' ? this.footLock.left.active : this.footLock.right.active;
  }
}

function phaseDist(a: number, b: number): number {
  let d = Math.abs(a - b);
  if (d > 0.5) d = 1 - d;
  return d;
}

export function paramFromSpeed(speed: number): number {
  // piecewise mapping over SPEED_ANCHORS → [0,1]
  for (let i = 0; i < SPEED_ANCHORS.length - 1; i++) {
    if (speed <= SPEED_ANCHORS[i + 1]) {
      const lo = SPEED_ANCHORS[i], hi = SPEED_ANCHORS[i + 1];
      const t = hi > lo ? Math.min(1, Math.max(0, (speed - lo) / (hi - lo))) : 0;
      return (i + t) / (SPEED_ANCHORS.length - 1);
    }
  }
  return 1;
}

function clampLookDir(fwd: Vec3, dir: Vec3, maxYaw: number, maxPitch: number): Vec3 | null {
  const flat = (v: Vec3): Vec3 => v3Normalize(v3(), v3(v[0], 0, v[2]));
  const fwdFlat = flat(fwd);
  const dirFlat = flat(dir);
  if (v3Len(dirFlat) < 1e-5) return null;
  const dot = v3Dot(fwdFlat, dirFlat);
  const cross = v3Cross(v3(), fwdFlat, dirFlat);
  const sign = cross[1] >= 0 ? 1 : -1;
  const angle = Math.acos(Math.min(1, Math.max(-1, dot))) * sign;
  const clampedAngle = Math.max(-maxYaw, Math.min(maxYaw, angle));
  // rotate fwdFlat by clampedAngle around Y
  const c = Math.cos(clampedAngle), s = Math.sin(clampedAngle);
  const yawed = v3(fwdFlat[0] * c + fwdFlat[2] * s, 0, -fwdFlat[0] * s + fwdFlat[2] * c);
  const pitch = Math.max(-maxPitch, Math.min(maxPitch, dir[1]));
  return v3Normalize(v3(), v3Add(v3(), v3Scale(v3(), yawed, Math.cos(pitch)), v3(0, Math.sin(pitch), 0)));
}

/** small head-only look rotation */
function solveHeadLook(doc: GlbDocument, globals: Float32Array, head: number, from: Vec3, to: Vec3): void {
  const cross = v3Cross(v3(), from, to);
  const dot = Math.min(1, Math.max(-1, v3Dot(from, to)));
  const angle = Math.acos(dot) * 0.6; // dampened
  if (angle < 1e-3 || v3Len(cross) < 1e-5) return;
  v3Normalize(cross, cross);
  // convert world axis to head-local via parent world rotation (approx: use global rotation rows)
  const n = doc.nodes[head];
  if (!n.trs) return;
  const m = globals.subarray(head * 16, head * 16 + 16);
  // local axis = R^T · worldAxis (rotation part)
  const lx = m[0] * cross[0] + m[1] * cross[1] + m[2] * cross[2];
  const ly = m[4] * cross[0] + m[5] * cross[1] + m[6] * cross[2];
  const lz = m[8] * cross[0] + m[9] * cross[1] + m[10] * cross[2];
  const axis = v3Normalize(v3(), v3(lx, ly, lz));
  const h = angle / 2;
  const s = Math.sin(h), c = Math.cos(h);
  const qx = axis[0] * s, qy = axis[1] * s, qz = axis[2] * s, qw = c;
  // qNew = qDelta ⊗ qOld
  const o = n.trs.rotation;
  const ax = o[0], ay = o[1], az = o[2], aw = o[3];
  o[0] = qw * ax + qx * aw + qy * az - qz * ay;
  o[1] = qw * ay - qx * az + qy * aw + az * qx;
  o[2] = qw * az + qx * ay - qy * ax + qz * aw;
  o[3] = qw * aw - qx * ax - qy * ay - qz * az;
  const l = Math.hypot(o[0], o[1], o[2], o[3]) || 1;
  o[0] /= l; o[1] /= l; o[2] /= l; o[3] /= l;
}
