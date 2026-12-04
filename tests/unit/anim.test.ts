/** GLB v2 skinned/animated fixtures: Quaternius UAL (CC0) + CesiumMan (CC-BY). Real rigs, real clips. */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { parseGlb } from '../../packages/engine/src/assets/glb';
import { Animator } from '../../packages/engine/src/anim/animator';
import { computeGlobalMatrices, computeJointMatrices, skinPrimitive } from '../../packages/engine/src/anim/skin';
import { sampleSampler, wrapTime } from '../../packages/engine/src/anim/clip';
import { glbPrimitiveGeometry } from '../../packages/engine/src/assets/glbGeometry';

const UAL = path.resolve(__dirname, '../../assets-src/animations/quaternius-ual/Universal Animation Library[Standard]/Unreal-Godot/UAL1_Standard.glb');
const CESIUM = path.resolve(__dirname, '../../assets/models/cesium-man.glb');

function load(p: string) {
  const b = fs.readFileSync(p);
  return parseGlb(new Uint8Array(b.buffer, b.byteOffset, b.byteLength));
}

describe('skinned fixture: Quaternius UAL (CC0, 65 joints, 43 clips)', () => {
  const doc = load(UAL);

  it('parses with skin, joints, weights and all 43 clips', () => {
    expect(doc.clips.length).toBe(43);
    expect(doc.skins.length).toBe(1);
    expect(doc.skins[0].joints.length).toBe(65);
    const prim = doc.meshes[0].primitives[0];
    expect(prim.joints).toBeDefined();
    expect(prim.weights).toBeDefined();
    expect(prim.positions.length / 3).toBeGreaterThan(1000);
    expect(doc.clips.map((c) => c.name)).toContain('Idle_Loop');
    expect(doc.clips.map((c) => c.name)).toContain('Walk_Loop');
    expect(doc.clips.map((c) => c.name)).toContain('Jog_Fwd_Loop');
    expect(doc.clips.map((c) => c.name)).toContain('Sprint_Loop');
    expect(doc.clips.map((c) => c.name)).toContain('Jump_Land');
  });

  it('T-pose clip at t=0 → joint matrices ≈ identity → CPU-skinned ≈ bind vertices', () => {
    const skin = doc.skins[0];
    // build animator on T-pose clip and evaluate at t=0
    const anim = new Animator(doc);
    expect(anim.play('A_TPose')).toBe(true);
    anim.evaluate(0);
    expect(anim.jointMatrices).not.toBeNull();
    // jointMatrix ≈ identity for all joints (bind pose)
    for (let j = 0; j < skin.joints.length; j++) {
      const m = anim.jointMatrices!.subarray(j * 16, j * 16 + 16);
      expect(Math.abs(m[0] - 1)).toBeLessThan(0.02);
      expect(Math.abs(m[5] - 1)).toBeLessThan(0.02);
      expect(Math.abs(m[10] - 1)).toBeLessThan(0.02);
      expect(Math.abs(m[12])).toBeLessThan(0.02);
      expect(Math.abs(m[13])).toBeLessThan(0.02);
      expect(Math.abs(m[14])).toBeLessThan(0.02);
    }
    // CPU skinning at this pose ≈ original vertex positions
    const prim = doc.meshes[0].primitives[0];
    const out = new Float32Array(prim.positions.length);
    skinPrimitive(prim, anim.jointMatrices!, out);
    let maxDiff = 0;
    for (let i = 0; i < prim.positions.length; i++) maxDiff = Math.max(maxDiff, Math.abs(out[i] - prim.positions[i]));
    expect(maxDiff).toBeLessThan(0.02); // < 2 cm deviation from bind pose
  });

  it('idle clip animates: sampled pose differs from bind, is continuous and loops', () => {
    const anim = new Animator(doc);
    expect(anim.play('Idle_Loop', true)).toBe(true);
    const skin = doc.skins[0];
    const snapshotAt = (t: number) => {
      anim.evaluate(t);
      return Float32Array.from(anim.jointMatrices!);
    };
    const bind = snapshotAt(0);
    const mid = snapshotAt(anim.duration / 2);
    // animation moves the pose (some joints moved > 1 cm)
    let moved = 0;
    for (let i = 0; i < bind.length; i++) moved = Math.max(moved, Math.abs(bind[i] - mid[i]));
    expect(moved).toBeGreaterThan(0.01);
    // continuity: dt=1/120 apart → tiny change
    const a = snapshotAt(1.0);
    const b = snapshotAt(1.0 + 1 / 120);
    let jump = 0;
    for (let i = 0; i < a.length; i++) jump = Math.max(jump, Math.abs(a[i] - b[i]));
    expect(jump).toBeLessThan(0.1);
    // loop wrap: t=duration → equals t=0
    const end = snapshotAt(anim.duration);
    let wrapDiff = 0;
    for (let i = 0; i < end.length; i++) wrapDiff = Math.max(wrapDiff, Math.abs(end[i] - bind[i]));
    expect(wrapDiff).toBeLessThan(0.05);
    void skin;
  });

  it('animator update() advances time and loops deterministically', () => {
    const anim = new Animator(doc);
    expect(anim.play('Walk_Loop', true)).toBe(true);
    expect(anim.duration).toBeGreaterThan(0.3);
    for (let i = 0; i < 600; i++) anim.update(1 / 120); // 5 s at 120 Hz
    expect(anim.time).toBeLessThan(anim.duration + 1e-6);
    // deterministic replay: same timeline → same joint matrices
    const a = new Animator(doc);
    a.play('Walk_Loop', true);
    const b = new Animator(doc);
    b.play('Walk_Loop', true);
    for (let i = 0; i < 240; i++) { a.update(1 / 120); b.update(1 / 120); }
    expect(Float32Array.from(a.jointMatrices!)).toEqual(Float32Array.from(b.jointMatrices!));
  });
});

describe('skinned fixture: CesiumMan (CC-BY, textured, walk animation)', () => {
  const doc = load(CESIUM);

  it('parses with 19 joints + textured mesh + walk clip', () => {
    expect(doc.skins[0].joints.length).toBe(19);
    expect(doc.images.length).toBeGreaterThan(0);
    expect(doc.clips.length).toBe(1);
    expect(doc.clips[0].duration).toBeGreaterThan(0.5);
    const prim = doc.meshes[0].primitives[0];
    expect(prim.joints).toBeDefined();
    // textured
    expect(doc.materials[0].baseColorTexture).toBeDefined();
  });

  it('walk clip samples finite joint matrices across the whole timeline', () => {
    const anim = new Animator(doc);
    anim.play(doc.clips[0].name, true);
    for (let i = 0; i <= 100; i++) {
      anim.evaluate((i / 100) * anim.duration);
      for (const v of anim.jointMatrices!) expect(Number.isFinite(v)).toBe(true);
    }
  });
});

describe('sampler math', () => {
  const makeSampler = (interpolation: 'LINEAR' | 'STEP' | 'CUBICSPLINE') => ({
    interpolation,
    times: Float32Array.from([0, 1, 2]),
    values: interpolation === 'CUBICSPLINE'
      // per key: [in-tangent(2), value(2), out-tangent(2)] → key0: flat-in/val/out at x=0,
      // key1: in(0,0) val(4,0) out(4,0), key2: in(0,0) val(4,0) out(4,0)
      ? Float32Array.from([0,0, 0,0, 0,0,   0,0, 4,0, 4,0,   0,0, 4,0, 4,0])
      : Float32Array.from([0, 0, 4, 0, 4, 0]),
    dim: 2,
  });

  it('LINEAR lerps between keys', () => {
    const s = makeSampler('LINEAR');
    const out = new Float32Array(2);
    sampleSampler(s, 0.5, out, false);
    expect(out[0]).toBeCloseTo(2, 5);
    sampleSampler(s, 0, out, false);
    expect(out[0]).toBeCloseTo(0, 5);
    sampleSampler(s, 2, out, false);
    expect(out[0]).toBeCloseTo(4, 5);
  });

  it('STEP holds previous key', () => {
    const s = makeSampler('STEP');
    const out = new Float32Array(2);
    sampleSampler(s, 0.99, out, false);
    expect(out[0]).toBeCloseTo(0, 5);
    sampleSampler(s, 1.0, out, false);
    expect(out[0]).toBeCloseTo(4, 5);
  });

  it('CUBICSPLINE hermite: flat tangents → same as linear endpoints, mid ≈ midpoint', () => {
    const s = makeSampler('CUBICSPLINE');
    const out = new Float32Array(2);
    sampleSampler(s, 0.5, out, false);
    expect(out[0]).toBeCloseTo(2, 1);
  });

  it('wrapTime maps into [0,duration)', () => {
    expect(wrapTime(-0.5, 2)).toBeCloseTo(1.5, 6);
    expect(wrapTime(2.5, 2)).toBeCloseTo(0.5, 6);
    expect(wrapTime(2, 2)).toBeCloseTo(0, 6);
  });
});

describe('global matrix hierarchy (UAL node graph)', () => {
  it('globals: child world = parent world × local (spot check via walk to head joint)', () => {
    const doc = load(UAL);
    const globals = new Float32Array(doc.nodes.length * 16);
    computeGlobalMatrices(doc, globals);
    // find a non-root node with a parent and verify manually
    const parentOf = new Map<number, number>();
    doc.nodes.forEach((n, i) => n.children.forEach((c) => parentOf.set(c, i)));
    let checked = 0;
    for (const [child, parent] of parentOf) {
      if (checked >= 10) break;
      const cg = globals.subarray(child * 16, child * 16 + 16);
      // recompute manually
      const pg = globals.subarray(parent * 16, parent * 16 + 16);
      const lm = doc.nodes[child].localMatrix;
      const expectX = pg[0]*lm[0] + pg[4]*lm[1] + pg[8]*lm[2];
      expect(Math.abs(cg[0] - expectX)).toBeLessThan(1e-4);
      checked++;
    }
    expect(checked).toBeGreaterThan(0);
    // joint matrices compose without error
    const jm = new Float32Array(doc.skins[0].joints.length * 16);
    computeJointMatrices(doc, doc.skins[0], globals, jm);
    for (const v of jm) expect(Number.isFinite(v)).toBe(true);
  });
});

describe('skin packing layout (GPU vertex fetch contract)', () => {
  it('glbPrimitiveGeometry packs joints+weights per-vertex interleaved (8 words/vertex)', () => {
    const doc = load(UAL);
    const prim = doc.meshes[0].primitives[0];
    const { skinPacked } = glbPrimitiveGeometry(prim);
    expect(skinPacked).toBeDefined();
    expect(prim.weights).toBeDefined();
    const sp = skinPacked!;
    const wp = prim.weights!;
    const n = prim.positions.length / 3;
    expect(sp.length).toBe(n * 8);
    const wbits = new Uint32Array(wp.buffer, wp.byteOffset, wp.length);
    let jointErr = 0; let weightErr = 0;
    for (let v = 0; v < n; v++) {
      for (let c = 0; c < 4; c++) {
        if (sp[v * 8 + c] !== prim.joints![v * 4 + c]) jointErr++;
        if (sp[v * 8 + 4 + c] !== wbits[v * 4 + c]) weightErr++;
      }
      // every joint index must be in range [0, joints)
      for (let c = 0; c < 4; c++) {
        const j = sp[v * 8 + c];
        expect(j).toBeLessThan(doc.skins[0].joints.length);
      }
    }
    expect(jointErr).toBe(0);
    expect(weightErr).toBe(0);
  });
});

describe('clip continuity (Phase-2 plan: playback across full timeline + loop wrap)', () => {
  const CASES: Array<[string, string, string]> = [
    ['UAL Idle_Loop', UAL, 'Idle_Loop'],
    ['UAL Jog_Fwd_Loop', UAL, 'Jog_Fwd_Loop'],
    ['CesiumMan clip-0', CESIUM, 'clip-0'],
  ];

  for (const [label, path, clipName] of CASES) {
    it(`${label}: 241 samples all finite, quats normalized, loop wrap ≤ 50 mm`, () => {
      const doc = load(path);
      const anim = new Animator(doc);
      expect(anim.play(clipName)).toBe(true);
      const dur = anim.duration;
      expect(dur).toBeGreaterThan(0);
      let nonFinite = 0;
      let maxQErr = 0;
      for (let i = 0; i <= 240; i++) {
        anim.evaluate((i / 240) * dur);
        const jm = anim.jointMatrices!;
        for (let k = 0; k < jm.length; k++) if (!Number.isFinite(jm[k])) nonFinite++;
        for (const n of doc.nodes) {
          if (n.trs?.rotation) {
            const q = n.trs.rotation;
            maxQErr = Math.max(maxQErr, Math.abs(Math.hypot(q[0], q[1], q[2], q[3]) - 1));
          }
        }
      }
      expect(nonFinite).toBe(0);
      expect(maxQErr).toBeLessThan(1e-4);
      // loop wrap continuity on the root translation channel
      const ch = anim.clip!.channels.find((c) => c.property === 'translation')!;
      anim.evaluate(dur - 1e-4);
      const end = Array.from(doc.nodes[ch.node].trs!.translation);
      anim.evaluate(0);
      const start = Array.from(doc.nodes[ch.node].trs!.translation);
      const wrapDelta = Math.max(...end.map((v, i) => Math.abs(v - start[i])));
      expect(wrapDelta).toBeLessThan(0.05); // measured: UAL 0.0, CesiumMan 0.004
    });
  }
});
