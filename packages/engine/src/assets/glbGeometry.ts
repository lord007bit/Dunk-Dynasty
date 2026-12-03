/** GLB → engine geometry/material bridge: primitives to interleaved vertex data + skin packing. */

import { GeometryData } from './procedural';
import { GlbMaterialDef, GlbPrimitive } from './glb';
import { MaterialParams } from '../render/material';

export interface GlbPrimitiveGeometry {
  geom: GeometryData;
  /** skinned: per-vertex [4×uint32 joints, 4×float32 weights], stride 32 B (MeshFactory.createSkinned) */
  skinPacked?: Uint32Array<ArrayBuffer>;
}

/** Interleave a GLB primitive into the engine's 8-float vertex layout (+ skin packing when skinned). */
export function glbPrimitiveGeometry(prim: GlbPrimitive): GlbPrimitiveGeometry {
  const n = prim.positions.length / 3;
  const out = new Float32Array(n * 8);
  for (let i = 0; i < n; i++) {
    out[i * 8 + 0] = prim.positions[i * 3 + 0];
    out[i * 8 + 1] = prim.positions[i * 3 + 1];
    out[i * 8 + 2] = prim.positions[i * 3 + 2];
    out[i * 8 + 3] = prim.normals[i * 3 + 0];
    out[i * 8 + 4] = prim.normals[i * 3 + 1];
    out[i * 8 + 5] = prim.normals[i * 3 + 2];
    out[i * 8 + 6] = prim.uvs ? prim.uvs[i * 2 + 0] : 0;
    out[i * 8 + 7] = prim.uvs ? prim.uvs[i * 2 + 1] : 0;
  }
  if (prim.joints && prim.weights) {
    // pack PER-VERTEX interleaved (matches the GPU vertex layout fetch):
    // vertex v → words [v*8 .. v*8+3] = uint32 joint indices, [v*8+4 .. v*8+7] = f32 weight bits
    const packed = new Uint32Array(n * 8);
    const wbits = new Uint32Array(prim.weights.buffer, prim.weights.byteOffset, prim.weights.length);
    for (let v = 0; v < n; v++) {
      packed[v * 8 + 0] = prim.joints[v * 4 + 0];
      packed[v * 8 + 1] = prim.joints[v * 4 + 1];
      packed[v * 8 + 2] = prim.joints[v * 4 + 2];
      packed[v * 8 + 3] = prim.joints[v * 4 + 3];
      packed[v * 8 + 4] = wbits[v * 4 + 0];
      packed[v * 8 + 5] = wbits[v * 4 + 1];
      packed[v * 8 + 6] = wbits[v * 4 + 2];
      packed[v * 8 + 7] = wbits[v * 4 + 3];
    }
    return { geom: { vertices: out, indices: prim.indices }, skinPacked: packed };
  }
  return { geom: { vertices: out, indices: prim.indices } };
}

/** Map a GLB material to engine MaterialParams (textures handled by the caller — needs decode). */
export function glbMaterialParams(mat: GlbMaterialDef | undefined, fallback: Partial<MaterialParams> = {}): Partial<MaterialParams> & { textureIndex?: number } {
  if (!mat) return { ...fallback };
  const out: Partial<MaterialParams> & { textureIndex?: number } = {
    baseColor: mat.baseColorFactor ?? [1, 1, 1, 1],
    metallic: mat.metallicFactor ?? 1,
    roughness: mat.roughnessFactor ?? 1,
    emissive: mat.emissiveFactor ?? [0, 0, 0],
    hasTexture: mat.baseColorTexture !== undefined,
    ...fallback,
  };
  if (mat.baseColorTexture !== undefined) out.textureIndex = mat.baseColorTexture;
  return out;
}

/** Column-major Mat4 from a GLB node's localMatrix (typed for SceneNode.setLocal). */
export function glbNodeMatrix(m: Float32Array): Float32Array<ArrayBuffer> {
  const out = new Float32Array(16);
  out.set(m.subarray(0, 16));
  return out;
}
