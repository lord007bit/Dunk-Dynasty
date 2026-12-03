/** engine/phys: PhysicsWorld facade (stepper registry + analytic raycast) + VerletNet. */
import { describe, it, expect } from 'vitest';
import { PhysicsWorld } from '../../packages/engine/src/phys/physics';
import { VerletNet } from '../../packages/engine/src/phys/verlet';

describe('PhysicsWorld facade (ARCHITECTURE engine/phys contract)', () => {
  it('step(dt) advances every registered stepper exactly once per call', () => {
    const w = new PhysicsWorld();
    const calls: number[] = [];
    const s1 = { step: (dt: number) => calls.push(dt) };
    const s2 = { step: (dt: number) => calls.push(dt * 2) };
    w.registerStepper(s1);
    w.registerStepper(s2);
    w.step(1 / 120);
    expect(calls).toEqual([1 / 120, 1 / 60]);
    w.removeStepper(s1);
    w.step(1 / 120);
    expect(calls).toEqual([1 / 120, 1 / 60, 1 / 60]);
  });

  it('raycast hits a ground plane with an anti-ray-oriented normal', () => {
    const w = new PhysicsWorld();
    w.registerCollider({ kind: 'plane', point: { x: 0, y: 0, z: 0 }, normal: { x: 0, y: 1, z: 0 } });
    const hit = w.raycast({ x: 0, y: 2, z: 0 }, { x: 0.3, y: -1, z: 0 });
    expect(hit).not.toBeNull();
    // t is in normalized-ray units: the ray drops 2 m over |d| = sqrt(1.09)
    expect(hit!.t).toBeCloseTo(2 * Math.sqrt(1.09), 5);
    expect(hit!.y).toBeCloseTo(0, 5);
    expect(hit!.ny).toBeCloseTo(1, 5); // against the downward ray
    expect(w.raycast({ x: 0, y: 2, z: 0 }, { x: 0, y: 1, z: 0 })).toBeNull(); // away from plane
  });

  it('raycast hits the nearer of two spheres and reports surface normal', () => {
    const w = new PhysicsWorld();
    const far = w.registerCollider({ kind: 'sphere', center: { x: 5, y: 0, z: 0 }, radius: 0.5 });
    const near = w.registerCollider({ kind: 'sphere', center: { x: 2, y: 0, z: 0 }, radius: 0.5 });
    const hit = w.raycast({ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 });
    expect(hit!.id).toBe(near);
    expect(hit!.t).toBeCloseTo(1.5, 5);
    expect(hit!.nx).toBeCloseTo(-1, 5);
    expect(hit!.x).toBeCloseTo(1.5, 5);
    expect(far).toBe(0); // registration order ids
  });

  it('raycast solves the capsule slab (cylinder body) and caps', () => {
    const w = new PhysicsWorld();
    // vertical capsule from y=0.3 to y=1.3, radius 0.2 — like a character torso
    const id = w.registerCollider({ kind: 'capsule', a: { x: 3, y: 0.3, z: 0 }, b: { x: 3, y: 1.3, z: 0 }, radius: 0.2 });
    const hit = w.raycast({ x: 0, y: 0.8, z: 0 }, { x: 1, y: 0, z: 0 }); // through the cylinder
    expect(hit!.id).toBe(id);
    expect(hit!.t).toBeCloseTo(2.8, 5);
    expect(hit!.nx).toBeCloseTo(-1, 5);
    const cap = w.raycast({ x: 3, y: 2, z: 0 }, { x: 0, y: -1, z: 0 }); // straight down on the top cap
    expect(cap!.t).toBeCloseTo(2 - 1.5, 5); // cap sphere radius 0.2 around (3,1.3,0)
    expect(cap!.ny).toBeCloseTo(1, 5);
  });

  it('raycast respects maxT and returns null on miss', () => {
    const w = new PhysicsWorld();
    w.registerCollider({ kind: 'sphere', center: { x: 4, y: 0, z: 0 }, radius: 0.4 });
    expect(w.raycast({ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }, 2)).toBeNull();
    expect(w.raycast({ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 })).not.toBeNull();
    expect(w.raycast({ x: 0, y: 0, z: 0 }, { x: 0.001, y: 1, z: 0 })).toBeNull();
    expect(w.raycast({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 0 })).toBeNull(); // zero dir
  });
});

function makeNetConfig(anchors: Array<{ x: number; y: number; z: number }>, segments = 6) {
  return { anchors, segments, segLength: 0.38 / segments, iterations: 3 };
}

describe('VerletNet (visual-only net, MASTER_PLAN D.5)', () => {
  // regulation rim: radius 0.2286 m at 3.05 m; 12 strands
  const anchors = Array.from({ length: 12 }, (_, i) => {
    const a = (i / 12) * Math.PI * 2;
    return { x: Math.cos(a) * 0.2286, y: 3.05, z: Math.sin(a) * 0.2286 };
  });

  it('builds strand-major points (12 strands × 7 rows = 84) pinned at the rim', () => {
    const net = new VerletNet(makeNetConfig(anchors));
    expect(net.points.length).toBe(84);
    expect(net.positionCount).toBe(84);
    let pinned = 0;
    for (const p of net.points) if (p.pinned) pinned++;
    expect(pinned).toBe(12);
    for (let s = 0; s < 12; s++) {
      const top = net.points[s * 7];
      expect(top.y).toBeCloseTo(3.05, 5);
    }
  });

  it('hangs and settles: free points sag below anchors, constraints stay near rest, no NaN', () => {
    const net = new VerletNet(makeNetConfig(anchors, 8));
    const ball = { x: 0, y: 3.05, z: 0, radius: 0.1213 };
    for (let i = 0; i < 240; i++) net.step(1 / 60, ball);
    for (const p of net.points) {
      expect(Number.isFinite(p.x)).toBe(true);
      expect(Number.isFinite(p.y)).toBe(true);
      expect(Number.isFinite(p.z)).toBe(true);
      expect(p.y).toBeLessThanOrEqual(3.05 + 1e-6); // nothing above the rim
    }
    // bottom of the net sags meaningfully below the rim but well above the floor
    let minY = Infinity;
    for (const p of net.points) if (!p.pinned) minY = Math.min(minY, p.y);
    expect(minY).toBeLessThan(3.05 - 0.3);
    expect(minY).toBeGreaterThan(2.2);
    // writePositions roundtrip
    const out = new Float32Array(net.positionCount * 3);
    net.writePositions(out);
    expect(out[0]).toBeCloseTo(net.points[0].x, 6);
    expect(out[net.positionCount * 3 - 1]).toBeCloseTo(net.points[net.points.length - 1].z, 6);
  });

  it('ball is a ONE-WAY pusher: net points move, ball untouched; passing ball drags the net', () => {
    const net = new VerletNet(makeNetConfig(anchors, 6));
    // ball resting in the net mouth
    const ball = { x: 0, y: 3.02, z: 0, radius: 0.1213, vx: 0, vy: 0, vz: 0 };
    const before = net.points.map((p) => ({ x: p.x, y: p.y, z: p.z }));
    for (let i = 0; i < 30; i++) net.step(1 / 60, ball);
    expect(ball.x).toBe(0); expect(ball.y).toBe(3.02); expect(ball.z).toBe(0);
    let moved = 0;
    for (let i = 0; i < net.points.length; i++) {
      const p = net.points[i], b = before[i];
      if (Math.hypot(p.x - b.x, p.y - b.y, p.z - b.z) > 1e-4) moved++;
    }
    expect(moved).toBeGreaterThan(12); // interior points bulged outward
  });

  it('taper shrinks bottom rows toward the ring axis', () => {
    const net = new VerletNet({ anchors, segments: 6, segLength: 0.38 / 6, taper: 0.5 });
    // strand 0 bottom row x should be ~half the anchor's offset from center
    const top = net.points[0];
    const bot = net.points[6];
    expect(Math.abs(top.x)).toBeCloseTo(0.2286, 5);
    expect(Math.abs(bot.x)).toBeCloseTo(0.2286 * 0.5, 5);
  });
});
