---
name: perf-profiling
description: Performance measurement discipline — budgets, GC hunting, frame instrumentation, device baselines. Use from P3 onward in tuning and every perf claim.
---

# Performance Profiling

## Purpose
Meet playable performance with MEASURED evidence; budgets stay provisional until measured on an
identified device (sandbox has no GPU — measurements happen in the user's browser/preview or an
identified test machine, recorded in the phase report).

## Sources (verified Stage 0)
- Chrome DevTools docs (Performance panel, memory, rendering) — workflow authority.
- User Timing API (performance.mark/measure) — engine instrumentation.

## Recipes
- Instrument once: frame CPU ms, sim ms, render submit ms, draw calls, triangles, GC stalls (>
  4 ms logged), memory (performance.memory where available) — all visible in diagnostics HUD.
- Budgets (PROVISIONAL, to be validated): frame CPU ≤ 8 ms @60fps, ≤150 draw calls, ≤40 pipelines,
  server tick ≤ 10 ms with 8 rooms. Validate in P1 smoke; revise with recorded numbers.
- GC hunting: allocation-free hot paths (sim/render), pooled everything, heap snapshots before/after 10-min soak.
- Perf gate in CI: synthetic headless run catches gross regressions (loop costs, allocation counts via counters).

## Guardrails
- Never claim fps/benchmarks without the recorded device/browser/run output.
- Optimize after profiling, not speculatively; record before/after numbers in changelog.

## Phase mapping
P1 (instrumentation + smoke baseline) → P3 (GC-free verification) → P7 (optimization pass) → P8 (final perf audit).
