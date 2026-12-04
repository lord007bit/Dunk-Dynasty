/** engine/anim: two-bone IK + PoseRuntime (1D blend, derived footfalls, foot locking). */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { parseGlb } from '../../packages/engine/src/assets/glb';
import type { GlbDocument } from '../../packages/engine/src/assets/glb';
import { computeGlobalMatrices } from '../../packages/engine/src/anim/skin';
import { solveTwoBone, type TwoBoneChain } from '../../packages/engine/src/anim/ik';
import { PoseRuntime, paramFromSpeed } from '../../packages/engine/src/anim/pose';
import { v3, v3Len, v3Sub } from '../../packages/engine/src/math';

const UAL = path.resolve(__dirname, '../../assets-src/animations/quaternius-ual/Universal Animation Library[Standard]/Unreal-Godot/UAL1_Standard.glb');

function load(): GlbDocument {
  const b = fs.readFileSync(UAL);
  return parseGlb(new Uint8Array(b.buffer, b.byteOffset, b.byteLength));
}

function jointIndex(doc: GlbDocument, name: string): number {
  const i = doc.nodes.findIndex((nd) => nd.name === name);
  if (i < 0) throw new Error(`joint ${name} not found`);
  return i;
}

describe('solveTwoBone (analytic law-of-cosines IK)', () => {
  const doc = load();
  const chain: TwoBoneChain = {
    root: jointIndex(doc, 'thigh_r'),
    mid: jointIndex(doc, 'calf_r'),
    leaf: jointIndex(doc, 'foot_r'),
  };
  const parents = new Int32Array(doc.nodes.length).fill(-1);
  for (let i = 0; i < doc.nodes.length; i++) for (const c of doc.nodes[i].children) parents[c] = i;

  const worldOf = (globals: Float32Array, j: number) => {
    const m = globals.subarray(j * 16, j * 16 + 16);
    return v3(m[12], m[13], m[14]);
  };

  it('bends the chain so the leaf lands on a reachable target (within l1+l2)', () => {
    const globals = new Float32Array(doc.nodes.length * 16);
    computeGlobalMatrices(doc, globals);
    const a = worldOf(globals, chain.root);
    const b = worldOf(globals, chain.mid);
    const l1 = v3Len(v3Sub(v3(), b, a));
    const c = worldOf(globals, chain.leaf);
    const l2 = v3Len(v3Sub(v3(), c, b));
    expect(l1).toBeGreaterThan(0.3);
    expect(l2).toBeGreaterThan(0.3);
    // target: 0.85·(l1+l2) from the hip, straight down-forward — comfortably reachable
    const total = l1 + l2;
    const target = v3(a[0] + 0.3, Math.max(0.06, a[1] - total * 0.85), a[2] + 0.25);
    const pole = v3(a[0] + 0.6, a[1], a[2]); // knee pushes forward (+X facing)
    solveTwoBone(doc, parents, globals, chain, target, pole, l1, l2);
    const leaf2 = worldOf(globals, chain.leaf);
    const err = v3Len(v3Sub(v3(), leaf2, target));
    expect(err).toBeLessThan(1e-3);
  });

  it('preserves bone lengths (rigidity) and moves only the two corrected joints', () => {
    const globals = new Float32Array(doc.nodes.length * 16);
    computeGlobalMatrices(doc, globals);
    const a = worldOf(globals, chain.root);
    const b = worldOf(globals, chain.mid);
    const c = worldOf(globals, chain.leaf);
    const l1 = v3Len(v3Sub(v3(), b, a)), l2 = v3Len(v3Sub(v3(), c, b));
    const beforePelvis = worldOf(globals, jointIndex(doc, 'pelvis')).slice();
    const target = v3(a[0] - 0.2, a[1] - (l1 + l2) * 0.9, a[2] - 0.1);
    const pole = v3(a[0], a[1], a[2] + 0.5);
    solveTwoBone(doc, parents, globals, chain, target, pole, l1, l2);
    const b2 = worldOf(globals, chain.mid), c2 = worldOf(globals, chain.leaf);
    expect(v3Len(v3Sub(v3(), b2, a))).toBeCloseTo(l1, 4);
    expect(v3Len(v3Sub(v3(), c2, b2))).toBeCloseTo(l2, 4);
    const pelvis2 = worldOf(globals, jointIndex(doc, 'pelvis'));
    expect(pelvis2[0]).toBeCloseTo(beforePelvis[0], 5);
    expect(pelvis2[1]).toBeCloseTo(beforePelvis[1], 5);
    expect(pelvis2[2]).toBeCloseTo(beforePelvis[2], 5);
  });

  it('clamps gracefully to an unreachable target (leaf points at it, fully extended)', () => {
    const globals = new Float32Array(doc.nodes.length * 16);
    computeGlobalMatrices(doc, globals);
    const a = worldOf(globals, chain.root);
    const b = worldOf(globals, chain.mid);
    const l1 = v3Len(v3Sub(v3(), b, a));
    const c = worldOf(globals, chain.leaf);
    const l2 = v3Len(v3Sub(v3(), c, b));
    const target = v3(a[0], a[1] + 3.0, a[2]); // 3 m above the hip — far beyond reach
    const pole = v3(a[0] + 0.5, a[1], a[2]);
    solveTwoBone(doc, parents, globals, chain, target, pole, l1, l2);
    const leaf2 = worldOf(globals, chain.leaf);
    // fully extended ON THE A→TARGET RAY: leaf-to-target = |target−A| − (l1+l2) ± float error
    const toward = v3Len(v3Sub(v3(), target, leaf2));
    expect(toward).toBeCloseTo(3.0 - (l1 + l2), 1);
    expect(v3Len(v3Sub(v3(), leaf2, a))).toBeCloseTo(l1 + l2, 3);
    // and pointing at it: leaf is on the segment A→target
    const aToLeaf = v3Sub(v3(), leaf2, a), aToTarget = v3Sub(v3(), target, a);
    const dot = (aToLeaf[0] * aToTarget[0] + aToLeaf[1] * aToTarget[1] + aToLeaf[2] * aToTarget[2])
      / (v3Len(aToLeaf) * v3Len(aToTarget));
    expect(dot).toBeGreaterThan(0.999);
  });
});

describe('paramFromSpeed (1D locomotion blend mapping over SPEED_ANCHORS [0,1.4,3.2,5.6])', () => {
  it('maps anchors to {0, 1/3, 2/3, 1}', () => {
    expect(paramFromSpeed(0)).toBeCloseTo(0, 6);
    expect(paramFromSpeed(1.4)).toBeCloseTo(1 / 3, 6);
    expect(paramFromSpeed(3.2)).toBeCloseTo(2 / 3, 6);
    expect(paramFromSpeed(5.6)).toBeCloseTo(1, 6);
  });
  it('interpolates linearly inside each band and clamps outside', () => {
    expect(paramFromSpeed(0.7)).toBeCloseTo(0.5 / 3, 6); // halfway idle→walk
    expect(paramFromSpeed(2.3)).toBeCloseTo((1 + 0.5) / 3, 6); // halfway walk→jog
    expect(paramFromSpeed(4.4)).toBeCloseTo((2 + 0.5) / 3, 6); // halfway jog→sprint
    expect(paramFromSpeed(9.9)).toBe(1);
    expect(paramFromSpeed(-1)).toBeCloseTo(0, 6);
  });
});

describe('PoseRuntime (UAL rig, lower-body clip layer + procedural upper body)', () => {
  const doc = load();

  it('constructs on the UAL doc: 65 joints, 4 locomotion clips, finite matrices at idle', () => {
    const rt = new PoseRuntime(doc);
    expect(rt.jointCount).toBe(65);
    const dt = 1 / 60;
    for (let i = 0; i < 10; i++) rt.update(dt, { speed: 0, ballWorld: null, aiming: false, shootFollow: null, lookAt: null });
    expect(rt.jointMatrices).not.toBeNull();
    for (let j = 0; j < rt.jointCount; j++) {
      const m = rt.jointMatrices!.subarray(j * 16, j * 16 + 16);
      for (let c = 0; c < 16; c++) expect(Number.isFinite(m[c])).toBe(true);
    }
  });

  it('derives footfall phases from the jog clip and emits footfall events while jogging', () => {
    const rt = new PoseRuntime(doc);
    const dt = 1 / 120;
    let footfalls = 0;
    for (let i = 0; i < 480; i++) { // 4 s of jogging
      rt.update(dt, { speed: 3.2, ballWorld: null, aiming: false, shootFollow: null, lookAt: null });
      footfalls += rt.events.length;
      rt.events.length = 0;
    }
    // cadence = 0.9 + 3.2·0.28 ≈ 1.796 cycles/s, 2 footfalls per cycle → ≈14.4 over 4 s
    expect(footfalls).toBeGreaterThanOrEqual(12);
    expect(footfalls).toBeLessThanOrEqual(17);
  });

  it('locks stance feet: while stance window is active the foot XZ stays put (no foot sliding)', () => {
    const rt = new PoseRuntime(doc);
    const dt = 1 / 120;
    let locked = 0, maxSlide = 0, prevX = 0, prevZ = 0;
    for (let i = 0; i < 360; i++) { // 3 s jogging in place
      rt.update(dt, { speed: 3.2, ballWorld: null, aiming: false, shootFollow: null, lookAt: null });
      rt.events.length = 0;
      const f = rt.footWorld('r');
      if (rt.isFootLocked('r')) {
        if (locked > 0) {
          const slide = Math.hypot(f[0] - prevX, f[2] - prevZ);
          maxSlide = Math.max(maxSlide, slide);
        }
        prevX = f[0]; prevZ = f[2];
        locked++;
      }
    }
    expect(locked).toBeGreaterThan(30); // foot locking actually engages
    expect(maxSlide).toBeLessThan(0.02); // ≤ 2 cm per 1/120 s while locked
  });

  it('arm IK reaches the real ball world position while dribbling (hand within tolerance of ball)', () => {
    const rt = new PoseRuntime(doc);
    const ball = { x: 0.1, y: 0.95, z: 0.05 }; // within arm reach of the shoulder
    const dt = 1 / 60;
    for (let i = 0; i < 20; i++) rt.update(dt, { speed: 0, ballWorld: ball, aiming: false, shootFollow: null, lookAt: null });
    const hand = rt.handWorld('r');
    const dist = Math.hypot(hand[0] - ball.x, hand[1] - ball.y, hand[2] - ball.z);
    expect(dist).toBeLessThan(0.12); // IK converges on the ball socket
  });

  it('arm IK stretches toward an out-of-reach ball (fully extended along the aim line)', () => {
    const rt = new PoseRuntime(doc);
    const ball = { x: 0.9, y: 0.3, z: 0.3 }; // far beyond the 0.55 m arm reach
    const dt = 1 / 60;
    for (let i = 0; i < 10; i++) rt.update(dt, { speed: 0, ballWorld: ball, aiming: false, shootFollow: null, lookAt: null });
    const hand = rt.handWorld('r');
    const dist = Math.hypot(hand[0] - ball.x, hand[1] - ball.y, hand[2] - ball.z);
    // clamped: shoulder→ball ≈ 1.62 m, arm reach ≈ 0.55 m → fully-extended gap ≈ 1.07 m
    expect(dist).toBeGreaterThan(0.9);  // genuinely stretched, not bent
    expect(dist).toBeLessThan(1.15);    // fully extended toward the ball
    expect(Number.isFinite(hand[0])).toBe(true);
  });

  it('aiming pose lifts the right hand to the shot pocket ahead of the chest', () => {
    const rt = new PoseRuntime(doc);
    const dt = 1 / 60;
    for (let i = 0; i < 20; i++) rt.update(dt, { speed: 0, ballWorld: null, aiming: true, shootFollow: null, lookAt: null });
    const hand = rt.handWorld('r');
    expect(hand[1]).toBeGreaterThan(1.2); // chest/face height, not dangling
  });
});
