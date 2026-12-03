/** GLB parser v1 against real Khronos fixtures (copied into assets/models by tools/copy-fixtures.mjs). */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { parseGlb } from '../../packages/engine/src/assets/glb';

const MODELS = path.resolve(__dirname, '..', '..', 'assets', 'models');

describe('glb parser (real fixtures)', () => {
  it('parses DamagedHelmet.glb (embedded textures, materials, hierarchy)', () => {
    const bytes = fs.readFileSync(path.join(MODELS, 'damaged-helmet.glb'));
    const doc = parseGlb(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength));
    expect(doc.meshes.length).toBeGreaterThan(0);
    const prim = doc.meshes[0].primitives[0];
    expect(prim.positions.length).toBeGreaterThan(0);
    expect(prim.positions.length % 3).toBe(0);
    expect(prim.indices.length).toBeGreaterThan(0);
    expect(prim.normals.length).toBe(prim.positions.length);
    expect(prim.uvs.length).toBe((prim.positions.length / 3) * 2);
    expect(doc.materials.length).toBeGreaterThan(0);
    expect(doc.materials[0].baseColorTexture).toBeDefined(); // textured fixture
    expect(doc.images.length).toBeGreaterThan(0);
    const mimeOk = doc.images.every((i) => i.mimeType === 'image/jpeg' || i.mimeType === 'image/png');
    expect(mimeOk).toBe(true);
    // finite bounds
    expect(Number.isFinite(doc.boundsMin[0])).toBe(true);
    expect(Number.isFinite(doc.boundsMax[2])).toBe(true);
  });

  it('parses Box.glb (unit cube, no textures → fallback path)', () => {
    const bytes = fs.readFileSync(path.join(MODELS, 'box.glb'));
    const doc = parseGlb(new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength));
    const prim = doc.meshes[0].primitives[0];
    expect(prim.positions.length).toBe(24 * 3); // 8 corners × 3 faces? Khronos box: 24 verts
    expect(prim.indices.length).toBe(36);
    // unit-ish cube bounds
    for (const axis of [0, 1, 2]) {
      expect(Math.abs(doc.boundsMin[axis])).toBeLessThan(0.51);
      expect(Math.abs(doc.boundsMax[axis])).toBeLessThan(0.51);
    }
    // Box material has a texture (Cesium logo) or none — either parses
    expect(doc.materials.length).toBeGreaterThan(0);
  });

  it('rejects non-GLB data loudly', () => {
    const junk = new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    expect(() => parseGlb(junk)).toThrow(/not a GLB/);
  });

  it('rejects truncated GLB (missing JSON chunk)', () => {
    // valid header, no chunks
    const dv = new DataView(new ArrayBuffer(12));
    dv.setUint32(0, 0x46546c67, true); dv.setUint32(4, 2, true); dv.setUint32(8, 12, true);
    expect(() => parseGlb(new Uint8Array(dv.buffer))).toThrow(/missing JSON/);
  });
});

describe('accessor without bufferView (gltf-transform bounds artifacts)', () => {
  /** minimal GLB container: JSON chunk only (BIN chunk empty) */
  function miniGlb(json: object): Uint8Array {
    const enc = new TextEncoder();
    let jsonBytes = enc.encode(JSON.stringify(json));
    const pad = (4 - (jsonBytes.length % 4)) % 4;
    if (pad) jsonBytes = enc.encode(JSON.stringify(json) + ' '.repeat(pad));
    const bin = new Uint8Array(0);
    const total = 12 + 8 + jsonBytes.length + 8 + bin.length;
    const out = new Uint8Array(total);
    const dv = new DataView(out.buffer);
    dv.setUint32(0, 0x46546c67, true); // 'glTF'
    dv.setUint32(4, 2, true);
    dv.setUint32(8, total, true);
    dv.setUint32(12, jsonBytes.length, true);
    dv.setUint32(16, 0x4e4f534a, true); // 'JSON'
    out.set(jsonBytes, 20);
    dv.setUint32(20 + jsonBytes.length, bin.length, true);
    dv.setUint32(24 + jsonBytes.length, 0x004e4942, true);
    return out;
  }

  it('zero-initialized per glTF 2.0 spec (gltf-transform emits bounds-only accessors on meshopt files)', () => {
    // animation with sampler input/output accessors lacking bufferView → all-zero times/values
    const bytes = miniGlb({
      asset: { version: '2.0' },
      scene: 0,
      scenes: [{ nodes: [0] }],
      nodes: [{ name: 'root' }],
      buffers: [{ byteLength: 0 }],
      animations: [{
        channels: [{ sampler: 0, target: { node: 0, path: 'translation' } }],
        samplers: [{ input: 0, output: 1 }],
      }],
      accessors: [
        { componentType: 5126, type: 'SCALAR', count: 2 },   // times — no bufferView
        { componentType: 5126, type: 'VEC3', count: 2 },     // values — no bufferView
      ],
    });
    const doc = parseGlb(bytes);
    expect(doc.clips.length).toBe(1);
    const s = doc.clips[0].channels[0].sampler;
    expect(Array.from(s.times)).toEqual([0, 0]);
    expect(Array.from(s.values)).toEqual([0, 0, 0, 0, 0, 0]);
    expect(doc.clips[0].duration).toBe(0);
  });

  it('sparse accessor (bufferView-less + sparse) still throws — unsupported', () => {
    const bytes = miniGlb({
      asset: { version: '2.0' },
      scene: 0,
      scenes: [{ nodes: [0] }],
      nodes: [{ name: 'root' }],
      buffers: [{ byteLength: 0 }],
      animations: [{
        channels: [{ sampler: 0, target: { node: 0, path: 'translation' } }],
        samplers: [{ input: 0, output: 1 }],
      }],
      accessors: [
        { componentType: 5126, type: 'SCALAR', count: 2 },
        { componentType: 5126, type: 'VEC3', count: 2, sparse: { count: 1, indices: { bufferView: 0, componentType: 5121 }, values: { bufferView: 0 } } },
      ],
      bufferViews: [{ buffer: 0, byteLength: 8 }],
    });
    expect(() => parseGlb(bytes)).toThrow(/sparse/);
  });
});
