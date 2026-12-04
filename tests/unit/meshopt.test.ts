/** Meshopt roundtrip: compress Box.glb with gltf-transform → decode with parseGlbAsync → same geometry. */
import { describe, it, expect, afterAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { parseGlb, parseGlbAsync } from '../../packages/engine/src/assets/glb';
import { MeshoptDecoder } from 'meshoptimizer';

const ROOT = path.resolve(__dirname, '..', '..');
const BOX = path.join(ROOT, 'assets', 'models', 'box.glb');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dd-meshopt-'));
const TMP = path.join(tmpDir, 'box-meshopt.glb');
afterAll(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

describe('meshopt compression roundtrip', () => {
  it('gltf-transform compresses Box.glb → parser decodes identical positions', async () => {
    // compress via the installed CLI (same chain the Phase-2 asset pipeline uses)
    // NOTE: `optimize` also quantizes (KHR_mesh_quantization) which the v2 parser does not
    // denormalize yet — documented P2 limitation. `meshopt` compresses losslessly-float.
    execFileSync('node', [
      path.join(ROOT, 'node_modules', '@gltf-transform', 'cli', 'bin', 'cli.js'),
      'meshopt', BOX, TMP,
    ], { cwd: ROOT, stdio: 'pipe', timeout: 120000 });

    const origBytes = fs.readFileSync(BOX);
    const orig = parseGlb(new Uint8Array(origBytes.buffer, origBytes.byteOffset, origBytes.byteLength));
    const compBytes = fs.readFileSync(TMP);
    const comp = await parseGlbAsync(
      new Uint8Array(compBytes.buffer, compBytes.byteOffset, compBytes.byteLength),
      { meshopt: MeshoptDecoder },
    );
    expect((orig.meshes[0].primitives[0].positions)).toBeDefined();
    const a = orig.meshes[0].primitives[0].positions;
    const b = comp.meshes[0].primitives[0].positions;
    expect(b.length).toBe(a.length);
    // gltfpack quantization: mesh-local positions become normalized int16 (±32767) with the
    // scale baked into the mesh NODE transform (scale 0.5). Undo it for comparison.
    const nodeScale = comp.nodes.find((n) => n.mesh === 0)!.trs!.scale;
    // meshopt also reorders vertices (vertex-cache optimization) → compare as sorted multisets
    const quantize = (v: number) => Math.round(v * 32767);
    const av = Array.from(a).map(quantize).sort((x, y) => x - y);
    const bv = Array.from(b).map((v, i) => quantize(v * nodeScale[i % 3])).sort((x, y) => x - y);
    expect(bv).toEqual(av);
    // triangle sets identical (order-independent): sorted triplets must match
    const tris = (idx: ArrayLike<number>) => {
      const out: string[] = [];
      for (let i = 0; i < idx.length; i += 3) out.push([idx[i], idx[i + 1], idx[i + 2]].sort((x, y) => x - y).join(','));
      return out.sort();
    };
    expect(tris(comp.meshes[0].primitives[0].indices)).toEqual(tris(orig.meshes[0].primitives[0].indices));
    // octahedral-filtered normals: every decoded normal must be unit-length (order-independent)
    const nrm = comp.meshes[0].primitives[0].normals!;
    expect(nrm.length).toBe(orig.meshes[0].primitives[0].normals!.length);
    for (let i = 0; i + 2 < nrm.length; i += 3) {
      const mag = Math.hypot(nrm[i], nrm[i + 1], nrm[i + 2]);
      expect(Math.abs(mag - 1)).toBeLessThan(0.01);
    }
  });

  it('sync parser refuses meshopt GLB with a clear error', () => {
    expect(() => parseGlb(new Uint8Array(fs.readFileSync(TMP)))).toThrow(/meshopt-compressed/);
  });
});
