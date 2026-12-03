---
name: qa-testing-evidence
description: Test infrastructure and evidence rules — Vitest suites, Playwright E2E, golden physics/replays, visual baselines, perf harness, honest reporting. Use in tests/ and every phase report.
---

# QA, Testing & Evidence

## Purpose
Continuous verification with honest evidence: every phase report embeds raw test output; no
claims without a recorded run.

## Sources (verified Stage 0)
- Vitest (MIT) + Playwright (Apache-2.0) — npm dev-deps from P1; Playwright downloads its own Chromium
  (Phase 1 authorized install step) because the sandbox has no browsers.
- `.github-resources/gltf-sample-assets` — loader conformance fixtures.
- Environment constraint (audited 2026-11-21): sandbox has NO GPU and NO local browsers → automated
  tests are non-visual; visual acceptance happens via the user's live preview (formal gates in PHASE_PLAN).

## Recipes
- `npm run ci` = lint → typecheck → unit → property → golden → build. Gate for every phase report.
- Property tests: math (vs gl-matrix oracle), trajectories in-bounds, quantization round-trips, FSM transitions.
- Golden: seeded physics trajectories + full-match replay hashes (bit-exact determinism).
- E2E: boot → capability → menu → practice → AI match → results; later 2-client multiplayer flow.
- Visual baselines: Playwright screenshots of bench scenes (rendered on the USER's browser via preview;
  sandbox-headless baseline limited — record what is actually possible, never fabricate).
- Perf: stats overlay (frame ms, draw calls, GC stalls) + User Timing marks; budgets are PROVISIONAL
  until measured on an identified device/browser (recorded in phase reports).
- Net: tools/net-sim matrix (see netcode skill) + 30-min soaks; protocol fuzz (random bytes → no crash).

## Guardrails — honest reporting rules
1. Never report a benchmark, platform support, or test result that was not actually executed.
2. Claims of "multiplayer works" require 2-client evidence; "deployed" requires an actual deployment.
3. Phase reports separate VERIFIED / PARTIAL / NOT-VERIFIED explicitly.
4. Failed tests are never deleted; fixes add new evidence on top.

## Phase mapping
P1 (rig + smoke) → P3 (golden suites) → P5 (net matrix) → P6 (E2E flows) → P8 (full audit).
