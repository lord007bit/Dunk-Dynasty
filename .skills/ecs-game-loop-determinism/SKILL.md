---
name: ecs-game-loop-determinism
description: Sparse-set ECS design, fixed-timestep loop structure, seeded RNG and determinism discipline for the DD Engine core. Use when touching packages/engine/core, engine/math or packages/sim.
---

# ECS, Game Loop & Determinism

## Purpose
Engine core correctness: entity/component storage, the fixed-step scheduler, event bus, and
the determinism contract that client prediction and server authority both depend on.

## Sources (verified Stage 0)
- `.github-resources/bitecs` (MPL-2.0, SHA 1585cdb4) — sparse-set storage + SoA query patterns; we
  borrow patterns, NOT the dependency (our ECS needs typed SoA + net serialization hooks).
- "Fix Your Timestep" (Gaffer on Games, https://gafferongames.com/post/fix_your_timestep/) —
  accumulator pattern authority.
- Game Programming Patterns (Nystrom) — Game Loop, Event Queue, Object Pool chapters.

## Recipes
- Fixed step 120 Hz sim / decoupled render; accumulator clamped (≤5 steps/frame) to avoid spiral-of-death.
- Entity = u32 id + u16 generation; components = SoA typed arrays; heavy refs pooled per archetype.
- Events: typed pub/sub, no system-to-system calls; handlers must not mutate sim state mid-step.
- RNG: xoshiro128** seeded from match seed; `Math.random()` is ESLint-banned in game code.
- Determinism: quantized inputs (int16 fixed-point axes), doubles-only arithmetic, no platform-varied
  transcendentals inside state-affecting paths; replay = seed + input stream → hash-stable.

## Guardrails
- Sim code (packages/sim) is pure TS: no DOM, no Node APIs, no Date/perf.now in sim logic (frame index only).
- Every component write goes through its owner system; serialization schema declared once.
- Golden test: same seed + inputs → identical state hash across 1k runs (Node + later cross-check).

## Phase mapping
P1 (core+math, property tests) → P3 (sim born, replay recorder) → P5 (server uses same sim; hash checks in CI).
