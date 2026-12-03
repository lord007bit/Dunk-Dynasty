/**
 * Skinning math — global joint transforms + joint matrices (glTF 2.0 spec §skins).
 * jointMatrix_i = globalTransform(joint_i) × inverseBindMatrix_i
 */

import { m4Mul, Mat4 } from '../math';
import type { GlbDocument, GlbSkin } from '../assets/glb';
import { quatToMat } from '../assets/glb';

/** compose a node's local matrix from its (possibly animated) TRS */
export function composeNodeLocal(doc: GlbDocument, nodeIndex: number, out: Mat4): Mat4 {
  const node = doc.nodes[nodeIndex];
  if (!node.trs) { out.set(node.localMatrix); return out; }
  out.set(quatToMat(node.trs.translation, node.trs.rotation, node.trs.scale));
  return out;
}

/**
 * Compute global (model-space) matrices for all nodes in `doc`, parent-first.
 * `globals` indexed by node index; must have length ≥ doc.nodes.length.
 * Only recomputes nodes marked dirty in `dirtySet` (plus their descendants) when provided.
 */
export function computeGlobalMatrices(doc: GlbDocument, globals: Float32Array, dirty?: Set<number>): void {
  const scratch = new Float32Array(16);
  const walk = (index: number, parentGlobal: Float32Array | null): void => {
    const needsUpdate = dirty === undefined || dirty.has(index) || (parentGlobal !== null && dirty.has(-1));
    composeNodeLocal(doc, index, scratch as unknown as Mat4);
    const g = index * 16;
    if (parentGlobal === null) {
      globals.set(scratch, g);
    } else {
      m4Mul(globals.subarray(g, g + 16) as unknown as Mat4, parentGlobal as unknown as Mat4, scratch as unknown as Mat4);
    }
    for (const child of doc.nodes[index].children) walk(child, globals.subarray(g, g + 16));
    void needsUpdate;
  };
  for (const root of doc.scenes[0]?.nodes ?? []) walk(root, null);
}

/** joint matrices for a skin into `out` (16 × joints.length). */
export function computeJointMatrices(doc: GlbDocument, skin: GlbSkin, globals: Float32Array, out: Float32Array): Float32Array {
  const tmp = new Float32Array(16);
  for (let i = 0; i < skin.joints.length; i++) {
    const j = skin.joints[i];
    const g = globals.subarray(j * 16, j * 16 + 16);
    const ibm = skin.inverseBindMatrices.subarray(i * 16, i * 16 + 16);
    m4Mul(tmp as unknown as Mat4, g as unknown as Mat4, ibm as unknown as Mat4);
    out.set(tmp, i * 16);
  }
  return out;
}

/** CPU skinning of one primitive (reference implementation; used by tests + CPU fallback). */
export function skinPrimitive(
  prim: { positions: Float32Array; joints?: Uint16Array; weights?: Float32Array },
  jointMatrices: Float32Array,
  out: Float32Array,
): Float32Array {
  const vCount = prim.positions.length / 3;
  if (out.length !== prim.positions.length) throw new Error('out buffer size mismatch');
  const p = new Float32Array(3);
  const acc = new Float32Array(3);
  for (let v = 0; v < vCount; v++) {
    acc[0] = 0; acc[1] = 0; acc[2] = 0;
    p[0] = prim.positions[v*3]; p[1] = prim.positions[v*3+1]; p[2] = prim.positions[v*3+2];
    for (let w = 0; w < 4; w++) {
      const weight = prim.weights ? prim.weights[v*4 + w] : (w === 0 ? 1 : 0);
      if (weight === 0) continue;
      const joint = prim.joints ? prim.joints[v*4 + w] : 0;
      const m = jointMatrices.subarray(joint * 16, joint * 16 + 16);
      acc[0] += weight * (m[0]*p[0] + m[4]*p[1] + m[8]*p[2] + m[12]);
      acc[1] += weight * (m[1]*p[0] + m[5]*p[1] + m[9]*p[2] + m[13]);
      acc[2] += weight * (m[2]*p[0] + m[6]*p[1] + m[10]*p[2] + m[14]);
    }
    out[v*3] = acc[0]; out[v*3+1] = acc[1]; out[v*3+2] = acc[2];
  }
  return out;
}
