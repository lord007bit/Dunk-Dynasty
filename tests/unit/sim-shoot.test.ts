/** packages/sim ShootModel: ideal-speed solve makes baskets, meter error misses, deterministic. */
import { describe, it, expect } from 'vitest';
import { SHOOT, createMatch, NEUTRAL_INPUT } from '@dd/sim';
import type { PlayerInput } from '@dd/sim';

const TICKS_PER_SEC = 120;

/** scripted shooting scenario: place P1 at (x,z), hold meter for holdTicks, release */
function shootScenario(distX: number, distZ: number, holdTicks: number, simulateTicks = 3 * TICKS_PER_SEC) {
  const m = createMatch({
    spawns: [[distX, distZ, [-1, 0]], [distX + 3, distZ + 2, [-1, 0]]],
    ballSpawn: [distX + 0.4, 0.5, distZ],
  });
  const hold = (): PlayerInput => ({ ...NEUTRAL_INPUT, shootHeld: true });
  const neutral = (): PlayerInput => NEUTRAL_INPUT;
  const events: string[] = [];
  for (let i = 0; i < simulateTicks; i++) {
    const ev = m.step(i < holdTicks ? [hold(), neutral()] : [neutral(), neutral()]);
    if (ev.type !== 'none') events.push(ev.type);
  }
  return { m, events };
}

describe('sim shoot: solve + outcome', () => {
  it('perfect-timing release (mid-meter) scores a basket from mid-range', () => {
    const idealTicks = Math.round((SHOOT.meterMaxCharge / 2) * TICKS_PER_SEC);
    const { m, events } = shootScenario(4.0, 0.0, idealTicks);
    expect(events).toContain('score');
    expect(m.state.score[0]).toBe(2);
  });

  it('scores from three-point range as 3 points', () => {
    const idealTicks = Math.round((SHOOT.meterMaxCharge / 2) * TICKS_PER_SEC);
    const { m, events } = shootScenario(7.4, 0.4, idealTicks);
    expect(events).toContain('score');
    expect(m.state.score[0]).toBe(3);
  });

  it('early release (meter low) misses — launch error model produces a brick/rimout', () => {
    const earlyTicks = Math.round((SHOOT.meterMaxCharge / 2) * TICKS_PER_SEC * 0.55);
    const { m, events } = shootScenario(4.0, 0.0, earlyTicks);
    expect(events).not.toContain('score');
    expect(m.state.score[0]).toBe(0);
    // shot happened: ball left the hand (possession resolved through FREE)
    expect(['rimout', 'bounce'].some((e) => events.includes(e))).toBe(true);
  });

  it('late release (overcharge) misses', () => {
    const lateTicks = Math.round((SHOOT.meterMaxCharge / 2) * TICKS_PER_SEC * 1.6);
    const { events } = shootScenario(4.0, 0.0, lateTicks);
    expect(events).not.toContain('score');
  });

  it('shot release is deterministic (same scenario → same trajectory hash)', () => {
    const idealTicks = Math.round((SHOOT.meterMaxCharge / 2) * TICKS_PER_SEC);
    const run = () => {
      const { m } = shootScenario(4.2, 0.3, idealTicks, 2 * TICKS_PER_SEC);
      return m.hash();
    };
    expect(run()).toBe(run());
  });
});
