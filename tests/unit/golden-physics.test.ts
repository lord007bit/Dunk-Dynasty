/**
 * Golden physics suite (PHASE_PLAN P3: "200+ seeded trajectories" hash-stable in CI).
 * Scenarios regenerate deterministically from seeds (Rng); trajectory + final-state hashes
 * are compared against tests/fixtures/golden-physics.json.
 * Regenerate to a reviewable disposable file: GOLDEN_REGEN=1 DD_GOLDEN_OUTPUT=/tmp/dd-golden.json npx vitest run tests/unit/golden-physics.test.ts
 * ANY solver change reruns the full suite (skill guardrail) — hashes change → review + regen.
 */
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { Rng } from '@dd/engine';
import { createMatch, NEUTRAL_INPUT, DEFAULT_HOOP, COURT, StateHash } from '@dd/sim';
import type { PlayerInput } from '@dd/sim';

interface GoldenScenario {
  kind: 'shot' | 'ballistic' | 'handling' | 'defense';
  seed: number;
  ticks: number;
  holdTicks: number | null;
  spawn: [number, number];
  ballSpawn: [number, number, number];
  ballVel: [number, number, number];
  spin: boolean;
  moveSeed: number;
}
interface GoldenExpected { trajHash: string; finalHash: string; scored: number; rimouts: number; steals: number; blocks: number }

interface GoldenFile { version: number; count: number; scenarios: Array<{ s: GoldenScenario; e: GoldenExpected }> }

const FIXTURE = path.resolve(__dirname, 'fixtures', 'golden-physics.json');
const SAMPLE_EVERY = 6;

/** deterministic scenario battery: 220 seeded cases across the three families */
function buildScenarios(): GoldenScenario[] {
  const rng = new Rng(0xc0ffee);
  const out: GoldenScenario[] = [];
  // 140 shots: 60% near-ideal timing (makes/rattles/banks), 40% early-late spread (bricks)
  for (let i = 0; i < 140; i++) {
    const x = 2.2 + rng.next() * 5.6;
    const z = -2.2 + rng.next() * 4.4;
    const ideal = 0.55;
    const hold = i % 5 < 3 ? ideal * (0.95 + rng.next() * 0.12) : ideal * (0.7 + rng.next() * 0.62);
    out.push({
      kind: 'shot', seed: rng.int(0, 0xffffffff),
      ticks: 300, holdTicks: Math.round(hold * 120),
      spawn: [x, z], ballSpawn: [x + 0.4, 0.5, z], ballVel: [0, 0, 0],
      spin: true, moveSeed: 0,
    });
  }
  // 40 ballistic: bounces off floor/board/rim/pole with spin variety
  for (let i = 0; i < 40; i++) {
    out.push({
      kind: 'ballistic', seed: rng.int(0, 0xffffffff), ticks: 360, holdTicks: null,
      spawn: [0, 0],
      ballSpawn: [DEFAULT_HOOP.rimCenter[0] + 1.5 + rng.next() * 2.5, 1.5 + rng.next() * 2.6, -1.4 + rng.next() * 2.8],
      ballVel: [-3 - rng.next() * 9, -1 + rng.next() * 7, -2 + rng.next() * 4],
      spin: rng.chance(0.5), moveSeed: 0,
    });
  }
  // 20 handling: movement + dribble moves + chase defense
  for (let i = 0; i < 20; i++) {
    out.push({
      kind: 'handling', seed: rng.int(0, 0xffffffff), ticks: 240, holdTicks: null,
      spawn: [0, 0], ballSpawn: [0.5, 0.5, 0], ballVel: [0, 0, 0], spin: false,
      moveSeed: rng.int(0, 0xffffffff),
    });
  }
  // 20 constructed defense: defender spawned IN REACH — steal connects, cooldown blocks the
  // immediate retry, shot release is then blocked by the waiting defender
  for (let i = 0; i < 20; i++) {
    out.push({
      kind: 'defense', seed: rng.int(0, 0xffffffff), ticks: 200, holdTicks: 66,
      spawn: [0, 0], ballSpawn: [0.5, 0.5, 0], ballVel: [0, 0, 0], spin: true,
      moveSeed: rng.int(0, 0xffffffff),
    });
  }
  return out;
}

/** scripted inputs from a scenario seed (no Math.random — Rng only).
 *  handling: P1 moves + dribble moves + one shot; P2 CHASES the real ball and defends. */
function inputsFor(s: GoldenScenario, tick: number, holderPos?: { x: number; z: number }, ballPos?: { x: number; y: number; z: number }): [PlayerInput, PlayerInput] {
  if (s.kind === 'shot') {
    const hold = s.holdTicks!;
    return [
      { ...NEUTRAL_INPUT, shootHeld: tick < hold, shootRelease: tick === hold },
      NEUTRAL_INPUT,
    ];
  }
  if (s.kind === 'ballistic') return [NEUTRAL_INPUT, NEUTRAL_INPUT];
  if (s.kind === 'defense') {
    // defender starts within reach; scripted: P2 steals at 30 (connects), immediate retry 31
    // (cooldown-blocked), P1 steals BACK at 45, P1 shoots 100-166, P2 PRE-JUMPS 158-165 so
    // the hand apex rises through the release window (blocking strictly after the release
    // is a late jump — the 1.94 m release pocket is unreachable inside 0.08 s)
    const a: PlayerInput = { ...NEUTRAL_INPUT, steal: tick === 45, shootHeld: tick >= 100 && tick < 166, shootRelease: tick === 166 };
    const b: PlayerInput = { ...NEUTRAL_INPUT, steal: tick === 30 || tick === 31, block: tick >= 150 && tick <= 165 };
    return [a, b];
  }
  const r = new Rng(s.moveSeed);
  const a: PlayerInput = { ...NEUTRAL_INPUT, mx: Math.round((r.next() * 2 - 1) * 1000) / 1000, mz: Math.round((r.next() * 2 - 1) * 1000) / 1000, sprint: r.chance(0.5) };
  // P1 dribble moves + a mid-scenario shot
  a.crossover = tick === 60; a.fake = tick === 120; a.stepBack = tick === 90;
  const holdStart = 100, holdTicks = 66;
  a.shootHeld = tick >= holdStart && tick < holdStart + holdTicks;
  a.shootRelease = tick === holdStart + holdTicks;
  // P2: chases the ball; if it ever steals, it shoots too (P1 then blocks)
  const holdStart2 = 210, holdTicks2 = 66;
  const bShoot = tick >= holdStart2 && tick < holdStart2 + holdTicks2;
  const bRelease = tick === holdStart2 + holdTicks2;
  // mutual chase: whoever does NOT hold the ball chases the real ball position
  const iHold = (s as { _holder?: number })._holder ?? 0;
  const chase = (me: number): PlayerInput | null => {
    if (iHold === me) return null;
    if (!holderPos || !ballPos) return null;
    void me;
    const dx = ballPos.x - holderPos.x, dz = ballPos.z - holderPos.z;
    const l = Math.sqrt(dx * dx + dz * dz) || 1;
    return {
      ...NEUTRAL_INPUT,
      mx: Math.round((dx / l) * 1000) / 1000,
      mz: Math.round((dz / l) * 1000) / 1000,
      sprint: true,
    };
  };
  const bChase = chase(1);
  const b: PlayerInput = bChase
    ? { ...bChase, steal: tick % 45 === 30, block: (tick >= holdStart + holdTicks - 16 && tick <= holdStart + holdTicks - 1) || (tick >= holdStart2 + holdTicks2 - 16 && tick <= holdStart2 + holdTicks2 - 1), shootHeld: bShoot, shootRelease: bRelease }
    : { ...NEUTRAL_INPUT, steal: tick % 45 === 30, shootHeld: bShoot, shootRelease: bRelease };
  const aChase = chase(0);
  const aFinal: PlayerInput = aChase ? { ...aChase, crossover: a.crossover, fake: a.fake, stepBack: a.stepBack, shootHeld: a.shootHeld || bShoot, shootRelease: a.shootRelease || bRelease, block: tick >= holdStart2 + holdTicks2 - 16 && tick <= holdStart2 + holdTicks2 - 1 } : a;
  void iHold;
  return [aFinal, b];
}

function runScenario(s: GoldenScenario): GoldenExpected {
  const spawnB: [number, number] = s.kind === 'defense' ? [s.spawn[0] + 0.75, s.spawn[1] + 0.3] : [s.spawn[0] + 2.5, s.spawn[1] + 1.5];
  const m = createMatch({ spawns: [[s.spawn[0], s.spawn[1], [-1, 0]], [spawnB[0], spawnB[1], [-1, 0]]], ballSpawn: s.ballSpawn });
  if (s.kind === 'ballistic') {
    m.state.possession = { kind: 'FREE' };
    m.state.ball.vx = s.ballVel[0]; m.state.ball.vy = s.ballVel[1]; m.state.ball.vz = s.ballVel[2];
    if (s.spin) { m.state.ball.wz = 5.5; }
  }
  const h = new StateHash();
  let scored = 0, rimouts = 0, steals = 0, blocks = 0;
  for (let t = 0; t < s.ticks; t++) {
    const holder = m.state.possession.kind === 'HELD' ? m.state.players[m.state.possession.player] : m.state.players[0];
    (s as { _holder?: number })._holder = m.state.possession.kind === 'HELD' ? m.state.possession.player : -1;
    const ev = m.step(inputsFor(s, t, { x: holder.x, z: holder.z }, { x: m.state.ball.x, y: m.state.ball.y, z: m.state.ball.z }));
    if (ev.type === 'score') scored++;
    if (ev.type === 'rimout') rimouts++;
    if (ev.type === 'steal') steals++;
    if (ev.type === 'block') blocks++;
    if (t % SAMPLE_EVERY === 0) {
      h.f(m.state.ball.x).f(m.state.ball.y).f(m.state.ball.z).f(m.state.ball.vx).f(m.state.ball.vy).f(m.state.ball.vz);
    }
  }
  return { trajHash: h.hex(), finalHash: m.hash(), scored, rimouts, steals, blocks };
}

describe('golden physics suite (220 seeded scenarios)', () => {
  const scenarios = buildScenarios();
  it('battery has 220+ scenarios across makes/misses/bounces/handling', () => {
    expect(scenarios.length).toBeGreaterThanOrEqual(220);
    const regen = process.env.GOLDEN_REGEN === '1';
    const generated = process.env.DD_GOLDEN_OUTPUT;
    if (regen && (!generated || path.resolve(generated) === FIXTURE)) {
      throw new Error('GOLDEN_REGEN=1 requires DD_GOLDEN_OUTPUT outside the checked-in fixture');
    }
    const fixture = regen ? path.resolve(generated!) : FIXTURE;
    if (regen) {
      const file: GoldenFile = {
        version: 8,
        count: scenarios.length,
        scenarios: scenarios.map((s) => ({ s, e: runScenario(s) })),
      };
      fs.mkdirSync(path.dirname(fixture), { recursive: true });
      fs.writeFileSync(fixture, JSON.stringify(file, null, 1));
      console.log(`[golden] regenerated ${file.count} scenarios → ${fixture}`);
    }
    expect(fs.existsSync(fixture)).toBe(true);
    const file = JSON.parse(fs.readFileSync(fixture, 'utf8')) as GoldenFile;
    expect(file.count).toBe(scenarios.length);
    let mismatches = 0;
    let makes = 0, bricks = 0, stealsTotal = 0, blocksTotal = 0;
    for (let i = 0; i < scenarios.length; i++) {
      const e = runScenario(scenarios[i]);
      const g = file.scenarios[i].e;
      const ok = e.trajHash === g.trajHash && e.finalHash === g.finalHash && e.scored === g.scored && e.rimouts === g.rimouts && e.steals === g.steals && e.blocks === g.blocks;
      if (!ok) {
        mismatches++;
        if (mismatches <= 3) console.log(`[golden] MISMATCH #${i} (${scenarios[i].kind}): traj ${e.trajHash} vs ${g.trajHash} final ${e.finalHash} vs ${g.finalHash}`);
      }
      makes += e.scored; bricks += e.rimouts; stealsTotal += e.steals; blocksTotal += e.blocks;
    }
    console.log(`[golden] ${scenarios.length} scenarios: makes=${makes} misses/bricks=${bricks} steals=${stealsTotal} blocks=${blocksTotal} mismatches=${mismatches}`);
    // the battery must exercise the interesting outcome space (skill: makes, rim-rolls, bricks, banks, rattlers)
    // bands recalibrated P4 (pocket 1.94 m + healthy solve → makes dominate; evidence Phase-4 §experiments)
    expect(makes).toBeGreaterThan(40);
    expect(bricks).toBeGreaterThan(12);
    expect(stealsTotal).toBeGreaterThan(15);
    expect(blocksTotal).toBeGreaterThan(10);
    expect(mismatches).toBe(0);
  });
});

void COURT; // imported for scenario env completeness
