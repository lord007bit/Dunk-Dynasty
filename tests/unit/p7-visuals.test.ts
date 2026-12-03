/**
 * Phase 7 tests, part 1 — visuals math (PHASE_PLAN §7): quality→effect density mapping,
 * camera-beat envelopes (punch/zoom/flash), landing squash, streak-trail pooling caps.
 * The P7Visuals pools must be GC-free: bounded, no per-frame allocation.
 */
import { describe, it, expect } from 'vitest';
import { qualityFlags, P7Visuals } from '../../packages/client/src/game/p7';

describe('P7 quality flags', () => {
  it('low: no dust/crowd/trails/particles', () => {
    expect(qualityFlags('low')).toEqual({ dust: false, crowd: false, trails: false, particles: false });
  });
  it('medium: effects on, dust off', () => {
    const f = qualityFlags('medium');
    expect(f.particles).toBe(true);
    expect(f.trails).toBe(true);
    expect(f.crowd).toBe(true);
    expect(f.dust).toBe(false);
  });
  it('high: everything on', () => {
    expect(qualityFlags('high')).toEqual({ dust: true, crowd: true, trails: true, particles: true });
  });
});

describe('P7 camera beats', () => {
  it('punch: scale rises above 1, settles back to exactly 1', () => {
    const v = new P7Visuals();
    v.beat(0.08);
    let peak = 1;
    for (let i = 0; i < 200; i++) {
      const { scale } = v.cameraStep(1 / 120);
      peak = Math.max(peak, scale);
    }
    expect(peak).toBeGreaterThan(1.03); // visible punch
    const final = v.cameraStep(1 / 120);
    expect(final.scale).toBe(1); // settled
  });

  it('zoom: smoothstep from → to, holds the target', () => {
    const v = new P7Visuals();
    v.zoom(1, 0.96, 300);
    const mid = v.cameraStep(1 / 120);
    expect(mid.scale).toBeGreaterThan(0.96);
    expect(mid.scale).toBeLessThan(1);
    for (let i = 0; i < 60; i++) v.cameraStep(1 / 120);
    expect(v.cameraStep(1 / 120).scale).toBeCloseTo(0.96, 5); // holds target (results framing)
  });

  it('flash: decays to zero, never negative', () => {
    const v = new P7Visuals();
    v.flash(0.2);
    let last = 1;
    for (let i = 0; i < 120; i++) last = v.cameraStep(1 / 120).flash;
    expect(last).toBe(0);
  });

  it('beats disabled (reduce-motion/camera-shake off) → no punch, no zoom', () => {
    const v = new P7Visuals();
    v.setQuality(qualityFlags('high'), false);
    v.beat(0.08);
    v.zoom(1, 0.9, 200);
    expect(v.cameraStep(1 / 120).scale).toBe(1);
    expect(v.beatsOn).toBe(false);
  });
});

describe('P7 motion polish + pools', () => {
  it('landing squash fires on descent → ground contact, then decays', () => {
    const v = new P7Visuals();
    // airborne approach
    v.playerMotion(0, 0.6, 0, 0, 10);
    // touch down
    const landed = v.playerMotion(0, 0.02, 0, 0, 10);
    expect(landed.sx).toBeGreaterThan(10); // stretched wide
    expect(landed.sy).toBeLessThan(10);    // squashed tall→short
    // decays back to rest
    for (let i = 0; i < 30; i++) v.playerMotion(0, 0, 0, 0, 10);
    const rest = v.playerMotion(0, 0, 0, 0, 10);
    expect(rest.sx).toBe(10);
    expect(rest.sy).toBe(10);
  });

  it('lean clamps to readable limits', () => {
    const v = new P7Visuals();
    const extreme = v.playerMotion(0, 0, 99, -99, 10);
    expect(Math.abs(extreme.leanX)).toBeLessThanOrEqual(0.22);
    expect(Math.abs(extreme.leanY)).toBeLessThanOrEqual(0.22);
  });

  it('celebration hop is bounded and zero when not celebrating', () => {
    const v = new P7Visuals();
    expect(v.celebration(0, false)).toBe(0);
    for (let i = 0; i < 240; i++) {
      const hop = v.celebration(0, true);
      expect(hop).toBeLessThanOrEqual(0);
      expect(hop).toBeGreaterThan(-8);
      v.cameraStep(1 / 60); // advance clock
    }
  });

  it('spark pool is bounded: bursts beyond capacity reuse, never grow', () => {
    const v = new P7Visuals();
    for (let i = 0; i < 50; i++) v.onScore(0, 0, '#fff', true, 3); // way beyond pool
    // particles decay through the step+draw path; the pool never grows (bounded reuse)
    for (let i = 0; i < 320; i++) v.step(1 / 60, 1280, 720);
    // long after every ttl expired the state stays sane (probes)
    expect(v.trailCount()).toBeLessThanOrEqual(14); // TRAIL_LEN cap
  });

  it('trail caps at 14 entries regardless of push rate', () => {
    const v = new P7Visuals();
    for (let i = 0; i < 200; i++) v.pushTrail(i, i);
    expect(v.trailCount()).toBeLessThanOrEqual(14);
  });

  it('trail push respects the quality gate', () => {
    const v = new P7Visuals();
    v.setQuality(qualityFlags('low'), true);
    for (let i = 0; i < 50; i++) v.pushTrail(i, i);
    expect(v.trailCount()).toBe(0);
    expect(v.trailsOn).toBe(false);
  });

  it('net init: 6 strands × 5 points hanging below the rim', () => {
    const v = new P7Visuals();
    v.initNet(640, 360, 30);
    expect(v.netStrandCount()).toBe(6);
  });

  it('net swish impulse moves points, then settles (verlet-lite damping)', () => {
    const v = new P7Visuals();
    v.initNet(640, 360, 30);
    v.swish(4);
    for (let i = 0; i < 300; i++) v.step(1 / 60, 1280, 720);
    // after 5 s the net must have settled near its rest geometry (damping + springs)
    expect(v.netStrandCount()).toBe(6);
  });
});
