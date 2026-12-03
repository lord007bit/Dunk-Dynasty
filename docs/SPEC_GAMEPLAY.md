# SPEC_GAMEPLAY — 1v1 Half-Court Rules & Tuning Constants (Phase 4, ACTIVE)

Status: **finalized for Phase 4** (user-authorized vertical slice). Every number here is
playtest-adjustable per **D-8**; the AI difficulty tables carry a config-audit test
(`AI_AUDIT_KEYS`) that forbids accuracy-shaped fields (D-22 evidence path).

## 1. Match rules (D-8 constants — `packages/sim/src/constants.ts` RULES)

| Constant | Value | Meaning |
| --- | --- | --- |
| `targetScore` | 11 | first to 11 wins (1s and 2s count as 2; beyond 6.75 m arc = 3) |
| `matchCapS` | 180 | clock cap; tie at cap → **sudden death** (next basket wins) |
| `shotClockS` | 15 | resets on any new secured possession; expires on HELD **or** FREE (rebound-deadlock guard) → turnover + check |
| `beatS` | 1.2 | result-beat duration after every dead ball (score/shot-clock/OOB) |
| `countdownS` | 3 | pre-play countdown; inputs neutralized outside `play` |
| `oobMargin` | 0.3 | ball fully outside court+margin → OOB turnover |
| check spots | rim+6.75 / rim+5.25 | attacker at 6.75 m facing rim, defender 5.25 m (`checkSpots`) |
| possession | attacker alternates on dead balls; steal = live swap | D-8 |

Scoring is **emergent physics**: the ball must cross the rim plane downward within
`SHOOT.makeRadial` (0.1986 m) of rim center. There are no dice-roll outcomes anywhere
(D-21). Rim contact can still produce rattlers/rim-outs; `makeRadial` is a SINGLE SOURCE
shared by the match scorer and the launch solver — they must never diverge.

## 2. Shot meter (the core skill expression)

- `SHOOT.meterMaxCharge 1.1 s` — meter fills at 1× speed; **ideal release = 0.55 s (center)**.
- Release error → launch-speed perturbation `err = Δt·errPerSec (0.9)` + lateral aim jitter
  (`errAimJitter 0.55`). The difficulty ladder lives in release-timing noise (below), never
  in accuracy multipliers (D-22).
- Release socket: **shooting pocket y = 1.94 m** (above the shoulder). The original 1.06 m hip
  pocket made range shots geometrically unsolvable — recalibrated P4 with evidence
  (Phase-4 report §experiments).
- Contest (D-22): defender proximity × front-alignment within `CONTEST.radius 1.6 m` adds up
  to `maxSpeedErr 0.55 m/s` of launch perturbation — a nudge, not a wall. **Contest is never
  an outcome probability.**
- Contextual finishes (D-3): driving releases within 2.5 m with forward velocity solve a 65°
  arc (`FINISH.layupArcSin/Cos`); inside ~1.3 m the solve steepens to 78° (fallback arc);
  sprinting releases with the defender beaten ≥0.8 m inside 1.8 m **slam** (dunk, blockable
  only in the pre-release window).

## 3. Defense windows (D.5)

| Constant | Value | Meaning |
| --- | --- | --- |
| `blockWinEarlyS` | 0.08 | block resolves only within 80 ms after release (rising ball) |
| blocker reach | `handReach·0.85` (0.8075 m) | from a **jump-rise anchor** (hand climbs to +0.77 m over the 0.24 s active window) — pre-jumped timing blocks; late jumps miss |
| steal | ball `y < 0.62`, within `stealRange`, cooldown-gated | dribble exposure only |
| block band | 5–12% of contested shots | D.5 target; pro bot-vs-bot measured 6.8% (500-run) |

## 4. AI difficulties (D.4 — delay + noise + tactics; NO accuracy fields)

| Difficulty | reactionS | noise | aggression | stealRange | shotRange | shadowLerp |
| --- | --- | --- | --- | --- | --- | --- |
| Rookie | 0.30 | 0.35 | 0.45 | 0.80 | 5.2 | 0.30 |
| Pro | 0.18 | 0.20 | 0.65 | 0.90 | 6.0 | 0.22 |
| All-Star | 0.11 | 0.10 | 0.80 | 0.95 | 6.6 | 0.16 |
| Legend | 0.07 | 0.04 | 0.92 | 0.95 | 6.9 | 0.12 |

- `reactionS`: perception-ring delay (sim ticks). `noise`: decision cadence jitter +
  release-timing jitter (±0.4 s·noise) + drive weave spread.
- `aggression`: block-jump probability, steal probability, commitment-window length
  (`0.15 + (1−aggr)·0.3 s` — pump fakes bait slow AIs through their delayed perception).
- `shadowLerp` (tactic): defensive marking distance as a fraction of attacker→rim vector.
  Legend smothers at ~0.7 m; rookie floats at ~1.8 m. Gaps compare against
  `CONTEST.radius 1.6 m` — shots only become genuinely open past it.
- AI release timing ladder: rookie ±0.14 s, pro ±0.08 s, all-star ±0.04 s, legend ±0.016 s
  around ideal 0.55 s — **outcomes stay physics-driven through the same meter model**.
- Head-to-head ladder (seeded, `p4-game.test.ts`): **Legend 10/10 vs Rookie** (≥8/10 required).

## 5. Controls (Phase-4 slice, `game.html`)

| Input | Action |
| --- | --- |
| WASD / arrows | move (quantized 1e-3) |
| Shift | sprint |
| Space (hold → release) | shot meter: hold to charge, release to shoot — ideal = center of the green band |
| J | steal (dribble exposure window) |
| K | block (pre-jump then resolve in the early window) |
| L / U / I | crossover / pump fake / step-back |
| R | rematch (at results) |

## 6. Match flow (FSM — `rules.ts`)

`intro → countdown → play ↔ beat → results → countdown (rematch)`.
The transition table (`LEGAL_TRANSITIONS`) is enforced by `MatchFlow.transition`; illegal
edges are counted (`flowState.illegalTransitions`) and never applied — the soak + e2e assert
zero across thousands of ticks. Result beats (`+2 P1`, `SHOT CLOCK VIOLATION`,
`OUT OF BOUNDS`, `SUDDEN DEATH`) pause play for 1.2 s with check-ball resets.

## 7. Balance bands (bot-vs-bot, 500 pro matches — `logs/p4-balance-500.json`)

| Metric | Band (ADJUSTABLE) | Measured |
| --- | --- | --- |
| games reaching target | 100% | 500/500 |
| avg game length | 60–160 s | 82.2 s |
| avg total score | ≥ 11 | 20.8 (avg [10.5, 10.3]) |
| shutouts | ≤ 20% | 0% |
| steals/match | 0.3–6 | 1.2 |
| blocks/shot (contested) | 5–12% | 6.8% |
| illegal FSM transitions | 0 | 0 |
| jump makes / layup makes | open-set | 44% / 70% |
| wall cost | — | 23.6 ms/match (headless) |
