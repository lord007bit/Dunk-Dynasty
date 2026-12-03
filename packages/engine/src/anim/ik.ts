/**
 * anim/ik.ts — analytic two-bone IK (ozz-animation math as oracle: law-of-cosines world-space
 * solve producing LOCAL quaternion corrections). Visual-only paths — trig allowed here
 * (the no-transcendental rule governs packages/sim state, not render-rate poses).
 *
 * Convergence: each pass is a first-order solve; `computeGlobalMatrices` refreshes the stale
 * subtree between passes so 3 passes land the leaf on target to float precision (unit-tested).
 */

import { v3, v3Sub, v3Normalize, v3Cross, v3Dot, v3Scale, v3Add, v3Len, q4, q4Mul, q4Normalize, q4FromAxisAngle, type Vec3, type Quat } from '../math';
import { computeGlobalMatrices } from './skin';
import type { GlbDocument } from '../assets/glb';

export interface TwoBoneChain {
  /** joint indices: root (hip/shoulder), mid (knee/elbow), leaf (foot/hand) */
  root: number; mid: number; leaf: number;
}

/**
 * solve one 2-bone chain so the leaf lands on `target` (clamped to reach). Mutates the LOCAL
 * rotations of root+mid in `doc` and refreshes `globals` (16 floats per node, column-major).
 * @param parents node parent indices (-1 root)
 * @param pole world-space knee/elbow hint point
 * @param l1,l2 rest lengths (bind pose)
 */
export function solveTwoBone(
  doc: GlbDocument,
  parents: Int32Array,
  globals: Float32Array,
  chain: TwoBoneChain,
  target: Vec3,
  pole: Vec3,
  l1: number,
  l2: number,
): void {
  for (let p = 0; p < 3; p++) {
    solvePass(doc, parents, globals, chain, target, pole, l1, l2);
    computeGlobalMatrices(doc, globals);
  }
}

function solvePass(
  doc: GlbDocument,
  parents: Int32Array,
  globals: Float32Array,
  chain: TwoBoneChain,
  target: Vec3,
  pole: Vec3,
  l1: number,
  l2: number,
): void {
  const nA = doc.nodes[chain.root];
  const nB = doc.nodes[chain.mid];
  if (!nA.trs || !nB.trs) return;

  // world positions of A, B, C (column-major: translation in m[12..14])
  const w = (j: number): Vec3 => { const m = globals.subarray(j * 16, j * 16 + 16); return v3(m[12], m[13], m[14]); };
  const pA = w(chain.root);
  const pB = w(chain.mid);
  const pC = w(chain.leaf);

  const d0 = v3Len(v3Sub(v3(), target, pA));
  const d = Math.min(Math.max(d0, 0.01), l1 + l2 - 1e-3);
  const dirAT = v3Normalize(v3(), v3Sub(v3(), target, pA));

  // law of cosines
  const cosA = (l1 * l1 + d * d - l2 * l2) / (2 * l1 * d);
  const sinA = Math.sqrt(Math.max(0, 1 - cosA * cosA));

  // pole direction: component of (pole − pA) perpendicular to dirAT
  const poleDirRaw = v3Sub(v3(), pole, pA);
  const proj = v3Scale(v3(), dirAT, v3Dot(poleDirRaw, dirAT));
  const perp = v3Sub(v3(), poleDirRaw, proj);
  const perpLen = v3Len(perp);
  let perpN: Vec3;
  if (perpLen < 1e-6) {
    // degenerate pole: any perpendicular to dirAT
    perpN = v3Cross(v3(), dirAT, v3(0, 1, 0));
    if (v3Len(perpN) < 1e-6) perpN = v3Cross(v3(), dirAT, v3(1, 0, 0));
    v3Normalize(perpN, perpN);
  } else {
    perpN = v3Scale(v3(), perp, 1 / perpLen);
  }

  // desired knee position (exactly l1 from A; leaf exactly l2 from it)
  const kneePos = v3Add(v3(), v3Add(v3(), pA, v3Scale(v3(), dirAT, l1 * cosA)), v3Scale(v3(), perpN, l1 * sinA));

  // --- rotate A so that its bone (A→B) points at kneePos ---
  const dirAB = v3Normalize(v3(), v3Sub(v3(), pB, pA));
  const dirABnew = v3Normalize(v3(), v3Sub(v3(), kneePos, pA));
  const qDelta = worldQuatBetween(dirAB, dirABnew);
  if (qDelta) applyWorldQuat(doc, parents, globals, chain.root, qDelta);

  // --- rotate B so that its bone (B→C) points at target from the knee ---
  // carry the leaf rigidly through the A rotation (exact for the subtree)
  const leafCarried = qDelta ? v3Add(v3(), pA, quatRotateVec(qDelta, v3Sub(v3(), pC, pA))) : pC;
  const dirBC = v3Normalize(v3(), v3Sub(v3(), leafCarried, kneePos));
  const dirBCnew = v3Normalize(v3(), v3Sub(v3(), target, kneePos));
  const qDelta2 = worldQuatBetween(dirBC, dirBCnew);
  if (qDelta2) applyWorldQuat(doc, parents, globals, chain.mid, qDelta2);
}

/** world-space quaternion taking unit vector `from` to unit vector `to`, or null if degenerate */
function worldQuatBetween(from: Vec3, to: Vec3): Quat | null {
  const cross = v3Cross(v3(), from, to);
  const dot = Math.min(1, Math.max(-1, v3Dot(from, to)));
  const angle = Math.acos(dot);
  if (angle < 1e-5 || v3Len(cross) < 1e-6) return null;
  v3Normalize(cross, cross);
  return q4FromAxisAngle(q4(), cross, angle);
}

/**
 * rotate a joint in WORLD space by `qDelta` (about the origin — rotations commute with the
 * pivot translation): converts the world quaternion delta into the joint's LOCAL rotation.
 * local_new = parentWorld⁻¹ ⊗ qDelta ⊗ parentWorld ⊗ local_old
 */
function applyWorldQuat(
  doc: GlbDocument,
  parents: Int32Array,
  globals: Float32Array,
  joint: number,
  qDelta: Quat,
): void {
  const parent = parents[joint];
  const qParentWorld: Quat = parent >= 0
    ? quatFromMat3(globals.subarray(parent * 16, parent * 16 + 16))
    : q4(); // identity
  const qInv = quatConjugate(q4(), qParentWorld);
  const n = doc.nodes[joint];
  if (!n.trs) return;
  const qOld = q4Normalize(q4(), [n.trs.rotation[0], n.trs.rotation[1], n.trs.rotation[2], n.trs.rotation[3]] as unknown as Quat);
  const t = q4Mul(q4(), qParentWorld, qOld);
  const t2 = q4Mul(q4(), qDelta, t);
  const qNew = q4Normalize(q4(), q4Mul(q4(), qInv, t2));
  n.trs.rotation[0] = qNew[0]; n.trs.rotation[1] = qNew[1]; n.trs.rotation[2] = qNew[2]; n.trs.rotation[3] = qNew[3];
}

/** rotate a vector by a unit quaternion (v' = v + 2·q.xyz × (q.xyz × v + w·v)) */
function quatRotateVec(q: Quat, v: Vec3): Vec3 {
  const qx = q[0], qy = q[1], qz = q[2], qw = q[3];
  // t = 2 * cross(q.xyz, v)
  const tx = 2 * (qy * v[2] - qz * v[1]);
  const ty = 2 * (qz * v[0] - qx * v[2]);
  const tz = 2 * (qx * v[1] - qy * v[0]);
  // v + w*t + cross(q.xyz, t)
  return v3(
    v[0] + qw * tx + (qy * tz - qz * ty),
    v[1] + qw * ty + (qz * tx - qx * tz),
    v[2] + qw * tz + (qx * ty - qy * tx),
  );
}

/** quat from the 3x3 rotation part of a column-major mat4 (Shepperd's method) */
function quatFromMat3(m: Float32Array | number[]): Quat {
  // column-major: R(row, col) = m[col * 4 + row]; diagonal = m[0], m[5], m[10]
  const tr = m[0] + m[5] + m[10];
  const q = q4();
  if (tr > 0) {
    const s = Math.sqrt(tr + 1) * 2;
    q[3] = 0.25 * s;
    q[0] = (m[1 * 4 + 2] - m[2 * 4 + 1]) / s; // R21 - R12
    q[1] = (m[2 * 4 + 0] - m[0 * 4 + 2]) / s; // R02 - R20
    q[2] = (m[0 * 4 + 1] - m[1 * 4 + 0]) / s; // R10 - R01
  } else if (m[0] > m[5] && m[0] > m[10]) {
    const s = Math.sqrt(1 + m[0] - m[5] - m[10]) * 2;
    q[3] = (m[1 * 4 + 2] - m[2 * 4 + 1]) / s; // R21 - R12
    q[0] = 0.25 * s;
    q[1] = (m[0 * 4 + 1] + m[1 * 4 + 0]) / s; // R01 + R10
    q[2] = (m[0 * 4 + 2] + m[2 * 4 + 0]) / s; // R02 + R20
  } else if (m[5] > m[10]) {
    const s = Math.sqrt(1 + m[5] - m[0] - m[10]) * 2;
    q[3] = (m[2 * 4 + 0] - m[0 * 4 + 2]) / s; // R02 - R20
    q[0] = (m[0 * 4 + 1] + m[1 * 4 + 0]) / s; // R01 + R10
    q[1] = 0.25 * s;
    q[2] = (m[1 * 4 + 2] + m[2 * 4 + 1]) / s; // R12 + R21
  } else {
    const s = Math.sqrt(1 + m[10] - m[0] - m[5]) * 2;
    q[3] = (m[0 * 4 + 1] - m[1 * 4 + 0]) / s; // R10 - R01
    q[0] = (m[0 * 4 + 2] + m[2 * 4 + 0]) / s; // R02 + R20
    q[1] = (m[1 * 4 + 2] + m[2 * 4 + 1]) / s; // R12 + R21
    q[2] = 0.25 * s;
  }
  return q4Normalize(q, q);
}

function quatConjugate(out: Quat, a: Quat): Quat {
  out[0] = -a[0]; out[1] = -a[1]; out[2] = -a[2]; out[3] = a[3];
  return out;
}
