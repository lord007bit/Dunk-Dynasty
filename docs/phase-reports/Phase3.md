# PHASE 3 REPORT — Character Controls, Animation & Physics

**Date:** 2026-11-21 · **Authorization:** user authorized PHASE 3 only (2026-11-21) with G2 pick
**UAL mannequin (CC0)**. Gate discipline observed: no Phase-4 work was started.

**Scope executed (per `PHASE_PLAN.md` §PHASE 3):** kinematic character controller · procedural ball
handling (socket/dribble/crossover/fake/step-back) · ball physics (gravity, drag, Magnus, restitution,
floor/backboard/rim-torus/pole, rolling, CCD substeps) · verlet net (visual-only) · shot charge/release
(meter + launch-vector error) · steal/block windows vs REAL ball state · locomotion blend + arm IK +
foot placement + look-at + animation events · replay recorder v1 · input-to-photon instrumentation ·
**packages/sim born** (ball, contact, shoot, quant, replay — and players/possession/defense/match).

---

## 1. Architecture delivered

### 1.1 packages/sim (isomorphic, deterministic — zero platform imports, ESLint-enforced)

| Module | Contents |
|---|---|
| `constants.ts` | FIBA/NBA geometry (COURT), BALL (restitution floor .78 / board .62 / rim .45 / pole .30, kDrag .0236, kMagnus .045, shotBackspin 5.5, maxSubstepMotion 0.04), PLAYER/HANDLING/SHOOT/DEFENSE (PROVISIONAL feel), TICK 120 Hz ≤5 steps, QUANT_GRID 1e4. `SHOOT.arcSin/arcCos` are offline-computed literals (0.92 rad) — no transcendentals in state paths |
| `quant.ts` | `q()` quantizer, fnv1a, StateHash, len3/norm3 (hypot banned in sim) |
| `state.ts` | `DEFAULT_HOOP`, BallState/PlayerState (fx/fz facing unit vector), Possession union, SimEvent union, makeState |
| `contact.ts` | findContact (floor/board/rim-torus/pole) + resolveContact → impact speed, impact-gated friction |
| `ball.ts` | stepBall with motion-scaled substeps (≤0.04 m/substep = no-tunneling bound), applyShotSpin |
| `player.ts` | kinematic controller: accel/decel bands, sprint, stop, lunge decay, slew facing (unit-vector lerp), boundary pushout; PlayerInput + NEUTRAL_INPUT |
| `possession.ts` | dribbleCurve, handSocket (shared-scratch output), stepPossession (HELD socket attach w/ finite-difference velocity, FREE pickup), beginCharge/advanceCharge, crossover sideFactor blend |
| `shoot.ts` | solveLaunch (12-sample scan + 6-iter bisection against the REAL integrator; strict make = downward rim-plane crossing radial < 0.1986 m), erroredLaunch (meter timing error + aim jitter — perfect timing still can rattle out), chargeErrorSeconds |
| `defense.ts` | trySteal/tryBlock open windows; resolveDefense tests windows against the **current ball position** (reach 0.95 m 3D from chest y=1.0; block only within 0.14 s of release; deflect vx/vz·0.45, vy = max(vy·0.35, 0.8) + facing push) |
| `match.ts` | `createMatch(config)` facade: 7-stage tick (edges → controllers → possession → shot release → ball physics → score/rimout → defense); `hash()` = FNV over full state; OOB → FREE; points = releaseDist > 6.81 m ? 3 : 2 |
| `replay.ts` | DDRL v1 container: header (config, hoop ALWAYS 9×f64 with DEFAULT_HOOP fallback, spawns, ballSpawn) + per-tick per-player 5 B (i16 mx/mz ×1000, u8 flag bits) + ASCII finalHash trailer; `ReplayRecorder` / `loadReplay` |

**Determinism contract (Q3 evidence, see §3):** inputs are QUANTIZED to the 1e-3 grid *before*
entering the sim; both live stream and replay decode feed the identical integer-grid values.
State hash (1e-4 grid, FNV-1a 32) is stable across runs and across record/replay.

### 1.2 Engine additions (game-agnostic — dependency law intact)

| Module | Contents |
|---|---|
| `anim/ik.ts` | analytic two-bone IK: law-of-cosines world solve → LOCAL quaternion corrections (`parentWorld⁻¹ ⊗ qDelta ⊗ parentWorld ⊗ local`), pole-vector knee/elbow hint, 3 refinement passes with global-matrix refresh between passes → sub-float-precision leaf convergence (unit-tested on the real UAL rig); column-major Shepperd mat→quat |
| `anim/pose.ts` | **PoseRuntime**: 1D locomotion blend (idle→walk→jog→sprint over SPEED_ANCHORS [0, 1.4, 3.2, 5.6], phase-normalized samples, speed-scaled cadence); lower body = clip layer; upper body = procedural arm-IK to the REAL ball world position (ballWorld wins, aiming = shot pocket, shootFollow = follow-through); footfall phases DERIVED from jog-clip foot-height minima at load; stance foot locking (XZ pinned in stance window); damped clamped head look-at; emits `footfallL/R` events |
| `phys/physics.ts` | **PhysicsWorld** facade per ARCHITECTURE contract: `registerStepper/step(dt)` deterministic stepper registry + analytic `raycast()` (plane/sphere/capsule, anti-ray-oriented normals, maxT) |
| `phys/verlet.ts` | **VerletNet**: point-mass strands + distance constraints + ring links, taper, one-way ball push (ball NEVER feels the net — MASTER_PLAN D.5, Q6 answered); pure math, renderer-independent |
| `render` | `MeshFactory.updateVertices()` dynamic vertex rewrite (net re-upload each frame; vertex buffers already COPY_DST) |

### 1.3 Client sandbox (`packages/client/src/game/sandbox.ts` + `public/sandbox.html`)

Pipeline per ARCHITECTURE: **INPUT → SIM → ANIM → RENDER**.
- **INPUT:** keyboard/mouse action map (WASD move, Shift sprint, LMB hold/release shoot, Q crossover,
  F fake, C step-back, E steal, R block, drag orbit). Axes + held flags sampled per sim tick;
  press edges queued event-driven and consumed one-per-tick; axes quantized ×1000 per the replay contract.
- **SIM:** fixed 120 Hz accumulator (`TICK.maxStepsPerFrame=5`, backlog clamp) driving `PhysicsWorld.step`
  → `match.step`; per-tick snapshots (preallocated Float64Array) for render interpolation.
- **ANIM:** PoseRuntime on the parsed UAL mannequin (GPU-skinned, joint-matrix storage buffer shared
  across primitives — P2 pipeline reused unchanged); drive = real sim state (speed, ball pos, charging,
  SHOT follow-through, look-at hoop).
- **RENDER:** interpolated ball/character transforms; verlet net stepped at SIM rate inside the fixed
  loop with the true substep ball position, vertex buffer rewritten per frame; hoop assembly built FROM
  `DEFAULT_HOOP` (sim ↔ visual single source of truth); orbit camera follows P1; HUD (score, meter with
  sweet-band, toast events, stats).
- **Instrumentation:** `__sandbox` hooks (`summary/soak/readback/photon/teleport/teleportP2/
  debugBallDrop/queueP2/step/cam`); input→photon sampler (movement keydown → first rendered frame with
  ≥2 cm displacement, D-12).

---

## 2. Validation experiments (decide, not assume)

| Experiment | Result | Decision |
|---|---|---|
| **Sim rate 120 vs 60 vs 240 ref** (`tests/unit/p3-experiments.test.ts`, 12-shot battery, landing divergence + outcome flips) | 120 Hz: mean **0.0374 m**, **0 flips** · 60 Hz: mean **0.3006 m**, **8 flips** | **D-19: 120 Hz** (raw output below) |
| **Rim restitution grid {0.35, 0.45, 0.55}** (scripted near-tube-edge shot; flips = >0.4 m/s velocity reversal within 0.8 s post-hit) | 0.35: 10 hits, clear 0.42 s · **0.45: 10 hits, clear 0.45 s, 0 flips** · 0.55: 12 hits, clear 0.49 s, **1 flip** (early jitter) | **D-20: 0.45** — Rapier fallback **NOT triggered** (D-4 trigger discharged) |
| **Q3 fixed-point?** (golden suite + determinism + replay, below) | float64 + quantized inputs is bit-stable everywhere measured | **No fixed-point path** (revisit only on P5 cross-platform divergence) |
| **Q6 net gameplay?** | VerletNet one-way push verified; sim purity kept | **Net stays visual-only** |

Raw experiment output (vitest console, 2026-11-21):
```
[D-19] MEAN: 120 Hz = 0.0374 m, 60 Hz = 0.3006 m; outcome-flips(>r): 120 Hz = 0, 60 Hz = 8
[D-4] rimRestitution=0.35: rimHits=10 flips=0 ringClear=0.42 s postHitMaxSpeed=7.47 m/s
[D-4] rimRestitution=0.45: rimHits=10 flips=0 ringClear=0.45 s postHitMaxSpeed=7.47 m/s
[D-4] rimRestitution=0.55: rimHits=12 flips=1 ringClear=0.49 s postHitMaxSpeed=7.48 m/s
```

## 3. Verification (all raw outputs reproduced at report-writing time)

- **Unit: 148/148 PASS (24 files, vitest)** — including 45 sim tests, 3 replay tests, the golden
  suite, 15 GLB/anim fixture tests, 11 IK/pose tests, 9 phys tests.
- **Golden physics suite: GREEN — 220 seeded scenarios (Rng(0xc0ffee))**: 140 shots (hold bias
  near-ideal/spread mix) + 40 ballistic + 20 handling + 20 constructed defense → **makes 23,
  bricks 79, steals 41, blocks 20, mismatches 0** vs committed fixture
  `tests/unit/fixtures/golden-physics.json` (110,729 B, version 7). Regen: `GOLDEN_REGEN=1`.
- **Replay v1: 3/3** — record→serialize→load→re-sim is hash-identical on a 300-tick quantized
  scripted stream; edited input stream diverges; corrupted magic rejected.
- **E2E: 15/15 PASS (Playwright, headless WebGPU/SwiftShader)** — 9 prior (smoke/bench/audio) +
  **6 new sandbox tests**: boot clean (sim ticking, skinned player, 0 NaN, non-blank pixels);
  WASD drives position+facing+locomotion through the sim; shot meter charges→SHOT flight; verlet
  net displaced >5 cm by a through-the-net ball (deterministic debug drop); in-reach defender
  steals via real ball state; input→photon measured < 250 ms headless bound.
- **10-minute soak: PASS** — 73,778 ticks (~10.2 min sim, 13.6 min wall under SwiftShader) with
  scripted activity (walks, meter shots, debug drops): **0 NaN frames, 0 GC stalls, monotonic tick,
  finite/bounded ball + players, 0 page errors** (`logs/p3-soak.json`).
- **GC-free tick path: VERIFIED** — 130k-tick mixed-load bench (movement + meter cycles + defense
  edges; `scripts/g3/gc-bench.mjs`): heap growth **9 KB over 120,000 ticks** (≈73 B/1k ticks,
  noise-level), **0.89 µs/tick** (≈0.011% of the 120 Hz frame budget), identical final hash across
  runs (`logs/p3-gc-bench.json`). Hoisted allocations: per-tick `EV_NONE` event, `handSocket`
  shared-scratch output; possession/match tick paths otherwise allocation-free (state objects mutate).
- **Static gates: `npm run lint` (0 warnings — incl. NEW `no-restricted-properties Math.random` ban
  on packages/sim) + `npm run typecheck` (5 tsconfigs: engine/client/server/sim + NEW tests project)
  + `npm run build` — all green.** Tests are now INSIDE the typecheck gate (tsconfig.tests.json) —
  this phase's audit found the previous test-only gap (a test passing a `SimEvent` as a
  `StepContactStats` param compiled unnoticed) and closed it; all 34 pre-existing test type errors fixed.

## 4. Visual evidence (`docs/phase-reports/evidence/`)

| File | Shows |
|---|---|
| `p3-sandbox-boot.png` | Sandbox at rest: dusk court, hoop from DEFAULT_HOOP, skinned mannequin (P1) holding at socket, HUD/meter/stats |
| `p3-sandbox-dribble.png` | W-held dribble: locomotion lean, real ball at dribble socket low point, shadow |
| `p3-sandbox-meter.png` | LMB charge at 0.61 s: meter fill + white sweet-band visible, shot pocket pose |
| `p3-sandbox-flight.png` | Post-release follow-through: arms extended toward hoop, ball at rim plane |

## 5. Docs updated this phase

`TECHNICAL_DECISIONS.md` (D-19, D-20, D-04 trigger discharged, Q3+Q6 answered, changelog),
`MASTER_PLAN.md` §16 status → Phase 3 complete, `package.json` (typecheck gate widened;
build now emits `sandbox.js` + copies `sandbox.html`), `eslint.config.mjs` (Math.random ban),
this report. `ASSET_INVENTORY.md` unchanged — **no new assets** (sandbox reuses the UAL mannequin,
PBR textures, and procedural geometry already inventoried).

## 6. Outstanding limitations (all documented, none silent)

1. **D-12 input→photon: provisional bound only.** Headless SwiftShader renders ~20 fps so the
   e2e asserts < 250 ms; the 100 ms design target must be confirmed on real GPU hardware by you.
2. **Sandbox defender is sim-only.** P2 exists and functions in the sim (steals/blocks verified)
   but has no rendered body — full character instancing + AI arrives with P4 (per plan, AI is P4 scope).
3. **Upper-body basketball motion is procedural.** UAL ships no dribble/shoot clips; arm IK to the
   real ball + shot-pocket/follow-through poses stand in (documented in `pose.ts`). Dedicated mocap
   clips remain a content-phase option.
4. **Feel constants PROVISIONAL** (PLAYER/HANDLING/SHOOT/DEFENSE) — per plan: weekly tuning
   checkpoint with you; all tables centralized in `packages/sim/src/constants.ts`.
5. **Net is visual-only** (Q6 answered); ball-net gameplay coupling deferred to a content phase.
6. **HUD "fps 0" quirk in headless screenshots** — Stats HUD window under SwiftShader frame pacing;
   draw/tri/sim counters correct. Not reproducible evidence of a runtime issue (soak tracked
   gcStalls=0); revisit if it appears on real hardware.
7. **Presentation evidence is headless-only.** Per D-03/Q1 discipline: the live preview / your
   browser confirmation of the sandbox is part of this phase's review, not automatable here.
8. **Meshopt-optimized assets still not runtime inputs** (D-18 unchanged, P6/P7 revisit).

## 7. STOP

Phase 3 is complete per `PHASE_PLAN.md` (acceptance items: sandbox functional — dribble/crossover/
fake/step-back/meter/hoop outcomes/steal/block all verified against the real ball state; golden
suites green; no foot sliding on locked stance — unit-tested; steal/block windows functional;
replay v1; 120 Hz decision + rim tuning decided by experiment). **No Phase-4 work has been started.**

Awaiting your hands-on feel approval (the acceptance condition is *your* approval) and explicit
authorization to begin Phase 4.
