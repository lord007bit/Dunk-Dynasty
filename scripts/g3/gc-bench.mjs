import { createMatch, NEUTRAL_INPUT, TICK } from '/tmp/sim.mjs';

// deterministic mixed input stream (movement + meter + defense edges) — quantized per contract
function inputsFor(t, rng) {
  const ins = [];
  for (let p = 0; p < 2; p++) {
    const phase = (t * 0.31 + p * 0.53) % 4;
    const mx = Math.round((Math.sin(phase) * 1000)) / 1000;
    const mz = Math.round((Math.cos(phase * 1.3) * 1000)) / 1000;
    ins.push({
      mx: p === 0 ? mx : -mx, mz: p === 0 ? mz : -mz,
      sprint: (t % 240) < 120,
      shootHeld: (t % 900) > 300 && (t % 900) < 840 && p === 0,
      shootRelease: (t % 900) === 840 && p === 0,
      crossover: (t % 180) === 60 && p === 0,
      fake: (t % 360) === 200 && p === 0,
      stepBack: (t % 420) === 300 && p === 0,
      steal: (t % 120) === 90 && p === 1,
      block: (t % 60) === 40 && p === 1,
    });
  }
  return ins;
}

const match = createMatch({
  spawns: [[2.2, 0.4, [-1, 0]], [-1.4, 0.9, [1, 0]]],
  ballSpawn: [2.2, 0.1213, 0.4],
});
const WARM = 10000, RUN = 120000;
let evCount = 0;
const stepN = (n, t0) => {
  for (let i = 0; i < n; i++) {
    const ev = match.step(inputsFor(t0 + i, null));
    if (ev.type !== 'none') evCount++;
  }
};
stepN(WARM, 0);
if (globalThis.gc) globalThis.gc();
const h0 = process.memoryUsage().heapUsed;
const t0 = process.hrtime.bigint();
stepN(RUN, WARM);
const t1 = process.hrtime.bigint();
if (globalThis.gc) globalThis.gc();
const h1 = process.memoryUsage().heapUsed;
const ms = Number(t1 - t0) / 1e6;
console.log(JSON.stringify({
  warmTicks: WARM, runTicks: RUN,
  heapBeforeKB: Math.round(h0 / 1024), heapAfterKB: Math.round(h1 / 1024),
  heapGrowthKB: Math.round((h1 - h0) / 1024),
  retainedPer1kTicksB: +(((h1 - h0) / RUN * 1000)).toFixed(2),
  simMsPerTick: +(ms / RUN * 1000).toFixed(2),
  eventsSeen: evCount,
  finalHash: match.hash(), finalTick: match.state.tick,
}));
