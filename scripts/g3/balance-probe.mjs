/** scratch balance probe (superseded by tests/unit/bot-balance.test.ts) */
import { createGame } from '/tmp/sim2.mjs';
const N = parseInt(process.argv[2] ?? '30', 10);
const diff = process.argv[3] ?? 'pro';
let term = 0, totTicks = 0, scores = [], shutouts = 0, evs = { score: 0, steal: 0, block: 0 }, illegal = 0, layups = 0, dunks = 0, viol = 0, fga = 0;
const t0 = Date.now();
const styleT = { jump: 0, layup: 0, dunk: 0 }, styleM = { jump: 0, layup: 0, dunk: 0 };
for (let i = 0; i < N; i++) {
  const game = createGame({ difficulty: diff, seed: 1000 + i, humanSlot: null });
  game.start();
  const styleCounts = { jump: 0, layup: 0, dunk: 0 }, styleMakes = { jump: 0, layup: 0, dunk: 0 };
  let lastStyle = 'jump';
  for (let t = 0; t < 120 * 220 && game.flowState.phase !== 'results'; t++) {
    const before = game.match.state.tick;
    const ev = game.step();
    if (game.match.state.possession.kind === 'SHOT' && game.match.shotReleaseTick === before) { lastStyle = game.match.shotStyle; styleCounts[lastStyle]++; }
    if (ev.type === 'score') { evs.score++; styleMakes[lastStyle]++; }
    else if (ev.type === 'steal') evs.steal++;
    else if (ev.type === 'block') evs.block++;
  }
  game.__styles = { styleCounts, styleMakes };
  illegal += game.flowState.illegalTransitions;
  if (game.flowState.phase === 'results') term++;
  totTicks += game.match.state.tick;
  scores.push([...game.match.state.score]);
  if (game.match.state.score.includes(0)) shutouts++;
  layups += game.stats[0].layups + game.stats[1].layups;
  dunks += game.stats[0].dunks + game.stats[1].dunks;
  viol += game.stats[0].violations + game.stats[1].violations;
  fga += game.stats[0].fga + game.stats[1].fga;
  styleT.jump += game.__styles.styleCounts.jump; styleT.layup += game.__styles.styleCounts.layup; styleT.dunk += game.__styles.styleCounts.dunk;
  styleM.jump += game.__styles.styleMakes.jump; styleM.layup += game.__styles.styleMakes.layup; styleM.dunk += game.__styles.styleMakes.dunk;
}
const avg = (a) => a.reduce((x, y) => x + y, 0) / a.length;
console.log('styleAttempts', JSON.stringify(styleT), 'styleMakes', JSON.stringify(styleM));
console.log(JSON.stringify({
  N, diff, terminated: term, avgSimSeconds: +(totTicks / N / 120).toFixed(1),
  avgScore: scores.map((s, i) => +avg(scores.map((x) => x[i])).toFixed(1)),
  shutouts, events: evs, layups, dunks, violations: viol, fga,
  stealPerMatch: +(evs.steal / N).toFixed(1), blockPerMatch: +(evs.block / N).toFixed(1),
  scorePerMatch: +(evs.score / N).toFixed(1), illegal,
  wallMsPerMatch: +((Date.now() - t0) / N).toFixed(1),
}));
