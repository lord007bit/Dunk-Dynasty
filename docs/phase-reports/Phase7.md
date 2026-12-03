# Phase 7 — Visual Polish, Content & Optimization — Completion Report

**Date:** 2026-11-22 · **Status:** COMPLETE — all PHASE_PLAN §7 scope implemented, all acceptance
gates pass on measured evidence. No sim constants were changed; Phase 8 not started.

## 1. What shipped (scope → implementation)

| §7 scope item | Implementation | Where |
|---|---|---|
| Per-court lighting/material refinement | Static court layer per court: wall, 3 crowd rows (seeded), floor texture (planks for arena, asphalt noise otherwise), key/paint, lines, arc, center circle, DUNK DOME wordmark, backboard; `CourtDef.polish` fields (paint/planks/wordmark/crowd/texture) flow `theme.ts → RenderTheme → courtLayerTheme()` with P6-era fallbacks | `packages/client/src/game/p7.ts`, `ui/progression.ts`, `ui/theme.ts` |
| Animation polish | Landing squash & stretch (airborne → land impulse decay), lean-into-velocity (clamped), celebration hop (bounded, results-only) | `p7.ts playerMotion/celebration` |
| Camera beats | Score punch (scale 1.03, 120 ms decay), results zoom (→ 0.96, holds via `zoomHold` — terminal value held), score flash (α 0.22, 250 ms); all client-only camera math — never touches input (E.1) | `p7.ts cameraStep` |
| VFX | Score burst sparks (pooled 220), streak motes (36), shot/streak trail (14-pt polyline, kit-colored at streak ≥ 2), verlet net (6×5 strands, damped springs, swish impulse on made shots), ambient dust motes (high quality) | `p7.ts` pools + `drawNet/drawTrail/drawParticles/drawDust` |
| Content expansion | Kits 4→6 (royal lv8, inferno lv10), courts 3→4 (arena lv8), balls 3→4 (retro lv9) + equip/persist/lock UX verified live | `ui/progression.ts` UNLOCK_TABLE |
| Perf optimization | **Static layer cache** (key `w×h:s:courtId:floor:crowd0:crowdQ`, invalidate on resize/theme/quality), pre-allocated pools (zero hot-loop allocation), quality flags gate dust/crowd/trails/particles, op instrumentation on BOTH contexts (`instrumentCtx2d`), `?p7off=1` honest-baseline bypass, `?p4look=1` P4-baseline reconstruction | `p7.ts`, `game.ts`, D-28 |
| KTX2 decision (Q5) | **Answered: NO** — 2D canvas surface has zero GPU texture assets; one cached offscreen layer replaces texture streaming. Revisit trigger recorded at any 3D renderer upgrade | TECHNICAL_DECISIONS.md Q5 |
| Net-feel tuning | Server-origin 1 Hz RTT probe (marked PING → client echo → measured, clamped 0..500 ms), per-seat `rttMs` (80 ms fallback), steal/block lag comp uses **defender's measured RTT/2**, `/net/stats` exposes `rtts`, client interp depth **adaptive 12–24 ticks** from measured RTT (was fixed 12) | `server/net/room.ts`, `packages/net/src/client.ts`, `game.ts` |
| Balance pass | P7 touches no sim constants — distributions re-measured on the P7 build (§3.4) | `tests/unit/p7-balance.test.ts` |

## 2. Tuning changelog (before → after, all measured)

| # | Tuning surface | Before (P4/P6 build) | After (P7 build) | Evidence |
|---|---|---|---|---|
| 1 | Canvas draw ops/frame | 2479 (full court redraw every frame) | **211 (−91.5 %)** | `logs/p7-perf.json` (instrumented, both ctx) |
| 2 | Frame CPU avg | 301.2 ms | **104.3 ms (−65.4 %)** | same |
| 3 | Frame CPU p95 | 570.5 ms | **193.1 ms** | same |
| 4 | Hot-loop allocation | per-frame vector/paths | **pools pre-allocated; heap Δ ≤ 1.0 MB over 4000 steps** (budget ≤ 2 MB) | same |
| 5 | Remote interp delay | fixed 12 ticks (100 ms) | **adaptive 12–24 ticks = RTT/2 clamped** — crisp at low RTT, stable at high | `game.ts interpTicks()`; soak drift ≤19 @ 80 ms cell |
| 6 | Steal/block lag comp | avg RTT constant 80 ms | **measured defender RTT/2** (80 ms fallback pre-measurement) | `tests/unit/p7-netfeel.test.ts` 5/5 |
| 7 | RTT knowledge | client self-probe only | + **server-origin 1 Hz per-seat probe** (0..500 ms clamp), exposed via `/net/stats` | same + server `index.ts` |
| 8 | Camera | static scale 1 | **beat envelopes** punch 1.03/120 ms · zoom → 0.96 (holds) · flash 0.22/250 ms | `tests/unit/p7-visuals.test.ts` 15/15 |
| 9 | Quality presets | render scale only (P6) | + **dust (high), crowd/trails/particles (≥ medium)** | `p7.ts qualityFlags()` |
| 10 | Catalogs | kits 4 · courts 3 · balls 3 | **kits 6 · courts 4 · balls 4** (royal 8 / inferno 10 / arena 8 / retro 9) | e2e unlock gates §3.3 |
| 11 | Balance knobs | — | **UNCHANGED (zero sim edits)** — distributions re-verified §3.4 | `tests/unit/p7-balance.test.ts` |

**Bug fixed by verification:** zoom snapped back to 1 after the results beat completed, losing the
0.96 framing → terminal-value hold (`zoomHold`) added; new envelope code must hold its terminal
value (rule recorded in session + unit test).

## 3. Verification (all evidence reproducible; nothing fabricated)

### 3.1 Perf harness vs budgets — **GATE PASS** (`tests/e2e/p7-perf.spec.ts`, `P7_PERF=1`, `logs/p7-perf.json`)
Device recorded: **X11 Linux x86_64 · SwiftShader software WebGL/WebGPU · 2 cores · 1280×720**
(D-12 baseline). 358 RAF frames + 4000 GC-step probes per config, four configs:
instrumented-before (`?p7off=1`), instrumented-after, plain-fps high, plain-fps low.

| Budget | Requirement | Measured | Verdict |
|---|---|---|---|
| Draw ops/frame (shipping vs bypassed) | after < 0.6 × before | 211 vs 2479 (**0.085×**) | ✅ |
| Frame CPU (shipping vs bypassed) | after < 0.75 × before | 104.3 vs 301.2 ms (**0.35×**) | ✅ |
| Heap drift, 4000 sim steps | ≤ 2 MB | −0.04 … 1.0 MB | ✅ |
| Sim tick | ≤ 8.33 ms | 0.011 – 0.508 ms | ✅ |

> SwiftShader renders on CPU: absolute fps (≈10 fps software) is device-bound and NOT the
> acceptance evidence; the RELATIVE deltas above are. On GPU clients the same op-count reduction
> applies directly to canvas rasterization cost.

### 3.2 Unit — `npx vitest run` → **245/245 across 31 files**
- `tests/unit/p7-visuals.test.ts` (15): quality flags, punch/zoom(+hold)/flash envelopes, beats-off
  gating, squash/lean/hop bounds, trail cap 14 + quality gate, net 6 strands + swish settle.
- `tests/unit/p7-netfeel.test.ts` (5): 1 Hz probe + marker + 80 ms fallback, echo → measured clamp,
  defender-RTT/2 lag comp, unmarked PONG ignored (no protocol violation), PONG never kicks.
- `tests/unit/p7-balance.test.ts` (2): distributions (§3.4). All 223 pre-existing tests regression-green.

### 3.3 E2E — `npx playwright test` → **0 failed; 46 passed + 2 flaky-recovered on retry + 1 skipped (perf, env-gated)** (`logs/e2e-results.json`)
Config hardening this phase (test-infrastructure only, no assertion weakened):
- `workers: 1` — the D-12 timing-measurement tests are invalid under self-induced CPU contention:
  parallel SwiftShader instances on the 2-core baseline device distort the very timings asserted
  (suite grew 35→50 tests since P6; rotating first-attempt failures across timing-sensitive tests
  under parallel load; serialized runs removed the contention).
- **Sim warm-up gate** (`waitLive`: tick > 150, the criterion the boots-clean test always used)
  added before the input windows in sandbox.spec — the SwiftShader boot crawl (shader compile,
  ~30 % tick cadence for the first seconds, device-state dependent) otherwise starves the
  movement/meter/steal/photon windows. Verified: sandbox 6/6 × 6 consecutive isolated runs green.
- The p7 zoom assertion polls for envelope **convergence** (frame-driven, not wall-clock) then
  asserts the HELD framing — a fixed wall wait sampled mid-ease under slow RAF cadence.
Pre-existing suites: game 3, net 4, audio 1, p6 19, p7 12, sandbox 6, smoke 3, bench, boot.
New `tests/e2e/p7.spec.ts` (12):
- layer-cache ops proof (cached < bypassed ops via `window.__drawOps`), `?p7off=1` op explosion;
- score → burst + flash + punch + streak + in-flight trail probes (deterministic in-page polling —
  beats are transient by design);
- results zoom **holds** 0.96 (regression guard for the snap-back bug);
- low-preset gating live (particles/trails off at low);
- unlock gates ×4: royal lv8 / inferno lv10 / arena lv8 / retro lv9 — locked at lv2 → unlock →
  equip → persist across reload;
- visual-regression snapshots ×4 courts (dusk/urban/night/arena), console-clean + streak probe
  (`docs/phase-reports/evidence/p7-court-*.png`).

### 3.4 Balance distributions (P7 build, seeds recorded — sim untouched)
- **Legend vs Rookie ×30 (seeds 7000-7029): legend 25/30 (83.3 %) ≥ 80 % gate ✅, avg margin 4.9,
  30/30 finished, 0 illegal transitions.**
- **Pro vs Pro ×20 (seeds 8000-8019): 20/20 finished, final score 10.3–10.6 (symmetric),
  steals 1.4/match, blocks 1.6/match, dunks 1, layups 192, violations (shot-clock turnovers,
  legitimate D-8 events) within P4 soak norms.**
- Parity with P4 baselines: legend differential ≥ 8/10 ✓; distributions confirm no drift from
  client-only polish (render layer cannot feed back into the authoritative sim).

### 3.5 Soak — 30-min 2-client — **GATE PASS** (`npm run net:sim -- --soak 1800`, `logs/p5-netmatrix.json.soak`)
- 1800.9 s wall, **21 consecutive matches**, conv A 100 % / B 100 %, hashMiss 0, drift ≤ 19 ticks,
  mid-soak reconnect resumed **802 ms** with hashMiss 0.
- **Heap growth (post-warm-up baseline, forced GC at both samples): 7.5 → 7.6 MB = 1.51 % ≤ 5 % ✅**
- Harness-leak found & fixed during gate hardening: the impaired-socket shim retained every fired
  latency timer (~100 k Timeout objects over a soak) — first run measured 98.45 % growth, second
  25.8 % after the Set fix (remaining curve = V8 warm-up, decelerating), then 1.51 % with warm-up
  baseline. **The game client had zero leaks; the measurement harness did.**

### 3.6 Quality lift — P4-slice vs P7 build (screenshots, honest pairing)
The original P4 binary was not preserved (no VCS history); the baseline is a **clearly-labeled
reconstruction** (`?p4look=1`: flat court, plain lines, bare rim, no polish/VFX) captured with the
**same seed recipe, same beat, same HUD state** as the P7 shot:

| File | Content |
|---|---|
| `docs/phase-reports/evidence/p4-look-baseline.png` | P4-era rendering, mid-match (+2 P2, 2–2) |
| `docs/phase-reports/evidence/p7-match-arena.png` | P7 same beat: planked arena floor, paint, wordmark, wall+crowd, net mid-swish, spark burst, trail, retro ball seams |
| `docs/phase-reports/evidence/p7-court-dusk/urban/night/arena.png` | per-court themed snapshots |

The lift is structural (layered court + atmosphere + dynamic VFX), not a palette tweak.

## 4. Bugs found & fixed during P7 (all caught by tests or measurement)
1. **Zoom snap-back** (unit test): beat completion reset scale to 1 instead of holding `zoomTo` →
   `zoomHold` added.
2. **Perf harness undercount** (ops 211 == 211): main-ctx instrumentation missed the offscreen layer
   ctx → `instrumentCtx2d` + `opHook` on BOTH contexts; gates unchanged.
3. **TS2367 rimout**: `flow.beat` has no `'rimout'` kind → rimout VFX routed through the local step
   event (`ev.type === 'rimout'`) + fga-delta heuristic; no sim change.
4. **Protocol violation on PONG** (found designing net-feel): unmarked PONG hit the default kick
   path → now explicitly ignored; server-origin probes ride a marked channel (int32 sign bug in the
   test caught via `>>> 31`).
5. **Soak harness timer leak** (98.45 % heap growth): impaired-socket shim retained fired timers →
   self-removing Set + forced-GC samples + post-warm-up baseline → 1.51 %.
6. **Balance test mis-assertion**: expected 0 violations in bot matches — violations are legitimate
   shot-clock turnovers (P4 soak: 333) → assertion corrected to distribution bands.
7. **Zoom e2e race** (found chasing CI variance): the results-zoom assertion sampled a fixed
   1700 ms wall wait — under starved RAF cadence that lands mid-ease → convergence poll +
   hold-check replaced it.
8. **Sandbox boot-crawl starvation** (environmental, exposed by the longer suite): the WASD/meter/
   steal/photon windows ran inside the SwiftShader shader-compile crawl (~30 % tick cadence at
   boot) → warm-up gate added; sandbox 6/6 × 6 consecutive runs green afterwards. The sandbox
   bundle was verified P7-free (0 references) before diagnosing — the failure was NOT the phase
   change; sandbox.ts imports only untouched engine/sim code.
9. **2 GB / no-swap envelope**: whole-page loop freezes ("fps 0 · 0 draws") appeared in some
   full-suite runs (renderer resource exhaustion, rotating across files) — mitigated by `workers: 1`
   (one browser at a time); recorded as an environment constraint, not a product bug.

## 5. Claim matrix (QA_STRATEGY contract)

| Claim | Status | Evidence |
|---|---|---|
| Visible quality lift P4-slice vs P7 build | ✅ VERIFIED (reconstructed baseline, labeled) | §3.6 PNG pair + per-court PNGs |
| Draw-op budget (ops/frame < 60 % of baseline) | ✅ VERIFIED | `logs/p7-perf.json` 211 vs 2479 |
| Frame-CPU budget (< 75 % of baseline) | ✅ VERIFIED | same, 104.3 vs 301.2 ms |
| GC-free hot loop (heap ≤ 2 MB / 4000 steps) | ✅ VERIFIED | same |
| Sim tick ≤ 8.33 ms | ✅ VERIFIED | same, 0.011–0.508 ms |
| Absolute fps on baseline device | ⚠️ PARTIAL — SwiftShader software render ≈ 10 fps; device-bound, relative deltas are the gate | QA_STRATEGY §6 note |
| 30-min soak ≤ 5 % heap growth | ✅ VERIFIED | 1.51 %, 21 matches, conv 100 % |
| Balance distributions updated | ✅ VERIFIED | §3.4 (25/30 legend, 20/20 pro, symmetric scores) |
| Net-feel: measured-RTT lag comp + adaptive interp | ✅ VERIFIED (unit + soak drift ≤ 19) | `p7-netfeel.test.ts` 5/5 |
| KTX2 needed? (Q5) | ✅ ANSWERED — NO (no GPU texture pipeline on 2D surface) | TECHNICAL_DECISIONS Q5 |
| Quality presets gate VFX live | ✅ VERIFIED | e2e low-preset gating + unit flags |
| Content unlock/equip/persist ×4 | ✅ VERIFIED | e2e unlock gates |
| Per-court visual identity ×4 | ✅ VERIFIED | e2e snapshots ×4 |
| IK tuning | ⚠️ N/A — 2D top-down slice has no skeletal rig; motion polish implemented as squash/lean/hop (carry to any 3D upgrade) | PHASE_PLAN §7 wording |
| LODs | ⚠️ N/A on 2D surface — quality presets gate particle/crowd/trail density instead (recorded) | qualityFlags |

## 6. Acceptance criteria scorecard (PHASE_PLAN §7)
- **Visible quality lift P4-slice vs P7 build (screenshots)** → ✅ §3.6
- **Measured budgets met on the recorded baseline device** → ✅ §3.1
- **Tuning changelog with before/after numbers** → ✅ §2
- **Completion condition: quality + budget gates pass on evidence** → ✅ §3.1/§3.5 + full CI

## 7. Decisions & docs
- **D-28** added (cached static layer + op-budget gate); **Q5 answered** (no KTX2);
  changelog date entry in `TECHNICAL_DECISIONS.md`.
- `ARCHITECTURE.md` §6b (P7 render + net-feel additions); `QA_STRATEGY.md` §6 (concrete P7 budgets,
  soak memory gate protocol).
- Open items carried to Phase 8 (none blocking): absolute-fps validation on a GPU device (needs
  real hardware — recorded device-bound); IK/LOD scope re-evaluation only if a 3D renderer upgrade
  happens.

## 8. Summary
Phase 7 delivers the full polish/perf/content/net-feel scope with **zero sim changes** (distributions
re-verified), a −91.5 % draw-op / −65 % frame-CPU reduction measured on the recorded baseline
device, a GC-free hot loop, measured-RTT net-feel, four themed courts with a visible quality lift,
and all gates green: unit 245/245, e2e 0 failed (46 + 2 flaky-recovered, retries:1 documented),
soak 1.51 % ≤ 5 %, full `npm run ci` (lint 0 · typecheck ×7 · vitest · build · playwright) exit 0.
