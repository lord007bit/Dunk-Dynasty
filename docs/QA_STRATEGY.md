# QA Strategy — DUNK DYNASTY

Continuous verification with honest evidence. Companion to MASTER_PLAN §I; authoritative for
what counts as proof in phase reports.

## 1. Principles
1. **Evidence or it didn't happen.** Every claim in a phase report embeds raw tool output
   (test-runner lines, profiler captures, measurements with device/browser named).
2. **No fabricated benchmarks.** Performance numbers are recorded only from actual runs on
   identified hardware; unmeasured budgets are labeled PROVISIONAL.
3. **Claims match reality.** "Multiplayer works" = two independent clients completed matches on
   the real server. "Deployed" = an actual deployment was tested. Nothing else.
4. **Failed tests are history, not noise** — kept, tracked, fixed with added evidence.
5. Every report ends with a claim matrix: feature × {VERIFIED / PARTIAL / NOT-VERIFIED}.

## 2. Environment constraint (recorded 2026-11-21)
The dev sandbox has NO GPU devices and NO local browsers (audited). Therefore:
- Automated tests (Vitest/Playwright) run non-visual: logic, protocol, physics math, FSM, netcode.
- Playwright's own Chromium is installed in Phase 1 (authorized) for E2E boots; WebGPU-in-headless
  is uncertain — the boot test asserts script health (no console errors, capability screen state),
  while RENDER correctness is verified via the USER's live preview (formal gates).
- Visual acceptance is a named, explicit approval step in every phase that changes visuals.

## 3. Test layers

| Layer | Scope | Tooling | From phase |
|---|---|---|---|
| Unit | math, ECS, codec, FSM, progression, persistence, config | Vitest | P1 |
| Property | trajectories in-bounds, no tunneling, energy sanity, quat normalize, input quantization round-trips, matchmaking invariants | Vitest generators | P3 |
| Golden | seeded physics trajectories (200+), full-match replay hashes (bit-exact determinism) | replay harness | P3 |
| Integration | asset pipeline idempotency, manifest integrity, missing-asset handling, room lifecycle | Vitest + scripts | P2 |
| Net-sim | latency {30,80,150} ms × loss {0,2,5}% × jitter ±20 ms: reconciliation convergence, hash equality, reconnect, cheat rejection; protocol fuzz | tools/net-sim (headless 2-client) | P5 |
| E2E | boot → capability → menu → practice → AI match → results → rematch; 2-client flow | Playwright (own Chromium) | P1 smoke → P6 flows |
| Visual | bench-scene baselines + user preview approvals against art direction | Playwright screenshots where possible + recorded user sign-off | P2 |
| Perf | frame CPU ms, draw calls, GC stalls, memory soak, server tick ms | stats overlay + User Timing + harness | P1 → |
| Manual | game feel, art direction, fun-band metrics (block rate 5–12% of contested shots, steal-rate bands, shot-Q distribution), control latency, 2-client sessions | playtest protocol; notes in phase reports | every phase |

## 4. Physics validation protocol
- Golden suite: seeded launches classified (make / rim-roll / brick / bank / rattle) — each class must
  behave as labeled; hashes stable across runs and environments.
- Fuzz: 1k random seeded trajectories (P8): no NaN, no tunneling, no rim penetration without contact event.
- Possession FSM: exhaustive transition-table tests (legal transitions only, 500-bot-match soak zero illegal).
- Net: verlet stability under ball impulse (visual-only; may never alter ball outcome).

## 5. Multiplayer validation protocol
- net-sim matrix (above) green in CI from P5.
- Two-client soak 30 min (memory growth ≤5%, zero desyncs, reconnects succeed).
- Negative tests: client reports fake score → server ignores; oversized/flooded packets → dropped;
  speed-hack inputs → rejected + logged.
- Latency feel check: steal/block usability recorded at 80 ms RTT (user playtest note).

## 6. Performance protocol
- Instrumentation live from P1 (frame CPU, sim ms, render ms, draws, GC stalls, memory).
- Budgets PROVISIONAL until first measurement on identified device (record browser/GPU/OS).
- Baselines re-measured each phase; regressions > 10% block the phase gate until fixed or waived by you.
- **P7 concrete budgets (measured, D-12 SwiftShader/2-core X11 device):** canvas draw ops/frame
  2479 → 211 (−91.5 %, gate < 60 % of bypassed baseline); frame CPU 301.2 → 104.3 ms avg (−65 %,
  gate < 75 %); heap drift over 4000 sim steps ≤ 2 MB (measured ≤ 1.0 MB); sim tick ≤ 8.33 ms
  (measured 0.011–0.508 ms). Harness: `tests/e2e/p7-perf.spec.ts` (`P7_PERF=1`, evidence
  `logs/p7-perf.json`). Absolute fps on the software-rendered baseline device is device-bound;
  RELATIVE deltas are the acceptance evidence.
- **Soak memory gate:** 30-min 2-client soak heap growth ≤ 5 % (post-warm-up baseline, forced GC
  at both samples; `logs/p5-netmatrix.json` → `soak.heapGrowthPct`).
- **E2E stability protocol (P7):** `workers: 1` (timing assertions require a contention-free
  renderer) + sim warm-up gates before input windows (SwiftShader boot crawl ≈ 30 % tick cadence)
  + convergence polls for frame-driven envelopes. On the 2 GB / no-swap baseline device, parallel
  browser instances also risk renderer resource-freeze — recorded as environment constraint (§2).

## 7. Phase gate checklists
Each phase's PHASE_PLAN entry lists its exact acceptance criteria. A phase is complete only when:
- [ ] `npm run ci` green (lint/typecheck/unit/property/golden/build)
- [ ] phase-specific suites green (golden/net-sim/E2E as applicable)
- [ ] evidence embedded in docs/phase-reports/PhaseN.md
- [ ] claim matrix filled
- [ ] user visual approval recorded where the phase has visual scope
- [ ] open issues moved to next phase or KNOWN_ISSUES.md (P8), never silently dropped

## 8. Honest reporting rules (verbatim contract)
1. No test result, benchmark, platform support claim, or acquisition claim without an actual recorded run.
2. Mocks are allowed for infrastructure isolation but NEVER as substitute for the tested behavior.
3. "Builds" ≠ "works". "Runs" ≠ "fun". "Deployed" only means deployed.
4. Scope statements name what is NOT done as clearly as what is done.
