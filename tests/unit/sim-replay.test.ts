/** packages/sim replay v1: record → serialize → load → re-sim → identical hash. */
import { describe, it, expect } from 'vitest';
import { createMatch, ReplayRecorder, loadReplay, NEUTRAL_INPUT } from '@dd/sim';
import type { PlayerInput } from '@dd/sim';

const SPAWNS: Array<[number, number, [number, number]]> = [[2, 0, [-1, 0]], [-1, 1.5, [1, 0]]];

/** inputs quantized to the wire format BEFORE driving the sim (determinism contract:
 *  client quantizes intents; live stream and replayed stream must be identical data) */
function scripted(ticks: number): Array<[PlayerInput, PlayerInput]> {
  const q1k = (x: number) => Math.round(x * 1000) / 1000;
  const out: Array<[PlayerInput, PlayerInput]> = [];
  for (let i = 0; i < ticks; i++) {
    out.push([
      { ...NEUTRAL_INPUT, mx: q1k(Math.sin(i * 0.02)), mz: q1k(Math.cos(i * 0.03)), sprint: i % 100 < 60, shootHeld: i >= 120 && i < 186, shootRelease: i === 186, crossover: i === 80, fake: i === 100, stepBack: i === 150 },
      { ...NEUTRAL_INPUT, mx: q1k(-Math.sin(i * 0.015)), mz: q1k(Math.cos(i * 0.02)), sprint: i % 90 < 50, steal: i === 210, block: i === 190, crossover: i === 60 },
    ]);
  }
  return out;
}

describe('sim replay recorder v1', () => {
  it('record → serialize → load → re-simulate → identical final state hash', () => {
    const config = { spawns: SPAWNS, ballSpawn: [1.8, 0.5, 0.2] as [number, number, number] };
    const stream = scripted(300);

    // record phase
    const rec = new ReplayRecorder();
    rec.begin(config);
    const m = createMatch(config);
    for (const [a, b] of stream) {
      m.step([a, b]);
      rec.record([a, b]);
    }
    const liveHash = m.hash();
    const bytes = rec.serialize(liveHash);
    expect(rec.frameCount).toBe(300);
    expect(bytes.length).toBeGreaterThan(1000);

    // replay phase
    const { match: m2, recordedHash, frames } = loadReplay(bytes);
    expect(frames.length).toBe(300);
    expect(m2.state.tick).toBe(300);
    expect(m2.hash()).toBe(recordedHash);
    expect(m2.hash()).toBe(liveHash);
  });

  it('replay of an edited input stream diverges (replay actually drives the sim)', () => {
    const config = { spawns: SPAWNS, ballSpawn: [1.8, 0.5, 0.2] as [number, number, number] };
    const rec = new ReplayRecorder();
    rec.begin(config);
    const m = createMatch(config);
    for (const [a, b] of scripted(120)) { m.step([a, b]); rec.record([a, b]); }
    const bytes = rec.serialize(m.hash());
    const { match: m2 } = loadReplay(bytes);
    const h1 = m2.hash();
    // diverge: feed different inputs for the next 60 ticks
    for (let i = 0; i < 60; i++) m2.step([{ ...NEUTRAL_INPUT, mx: 1, sprint: true }, NEUTRAL_INPUT]);
    const m3 = createMatch(config);
    for (let i = 0; i < 60; i++) m3.step([NEUTRAL_INPUT, NEUTRAL_INPUT]);
    expect(m2.hash()).not.toBe(h1);
    expect(m2.hash()).not.toBe(m3.hash());
  });

  it('rejects a corrupted magic', () => {
    const rec = new ReplayRecorder();
    rec.begin({ spawns: SPAWNS, ballSpawn: [0, 0.5, 0] });
    rec.record([NEUTRAL_INPUT, NEUTRAL_INPUT]);
    const bytes = rec.serialize('deadbeef');
    bytes[0] = 0;
    expect(() => loadReplay(bytes)).toThrow(/not a DD replay/);
  });
});
