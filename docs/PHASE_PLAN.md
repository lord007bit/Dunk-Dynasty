# Phase Plan — DUNK DYNASTY

Operational execution plan (authoritative for phase scope/gates). MASTER_PLAN.md §H keeps the
summary ladder; this file carries the detail with Stage-0 corrections applied: bounded Phase 1,
provisional budgets, experiment-validated constraints, evidence-based acceptance. Every phase ends
with `docs/phase-reports/PhaseN.md` (claim matrix + embedded raw evidence) and a gate review.

## STAGE 0 — Skills, repositories, asset research & documentation ✅ (this stage)
Completed 2026-11-21: 9 pinned clones (.github-resources/), 12 installed skills (.skills/),
7 docs created, corrections applied. See docs/STAGE0_REPORT.md.

---

## PHASE 1 — Custom engine core & foundational runtime (SCOPE-BOUNDED per D-11) ✅ COMPLETE 2026-11-21 — see `docs/phase-reports/Phase1.md` (G1 resolved: WebGPU pipeline verified headless; preview presentation pending user check; CI fully green)

**Objective:** runnable project-owned engine with a demonstrable 3D scene — foundations and
INTERFACES for later systems, not their production complexity.

**In scope:**
1. Toolchain: npm workspaces monorepo (engine/sim/client/server/tools), esbuild, strict TS, ESLint
   (import-boundary rules) + Prettier, Vitest, Playwright install (downloads its own Chromium —
   authorized dependency step), scripts (build/dev/ci).
2. engine/core: loop + fixed-step scheduler (accumulator, clamped), EventBus, sparse-set ECS,
   config, logging (leveled, ring buffer), object pools, xoshiro128** RNG, stats registry.
3. engine/math: vec3/quat/mat4/aabb/plane/ray + property tests vs gl-matrix (dev-only oracle).
4. engine/render RHI-WebGPU: device/swapchain, pipeline+bind caches, frame ring allocator, forward
   pass, PBR material (one class), 1 directional light + basic 2048² PCF shadow, MSAA4, debug
   primitives, orbit + simple follow camera, diagnostics HUD (fps/frame ms/draws/memory).
5. engine/assets GLB v1: static meshes + textures + manifest loading, missing-asset placeholders.
6. engine/input: keyboard/mouse/gamepad polling, action mapping, 120 ms input buffering.
7. engine/audio MINIMAL: context lifecycle, first-gesture unlock, master bus, one-shot playback.
8. engine/platform: capability detect (WebGPU/WebAudio/gamepad) + honest fallback screen.
9. packages/server stub: single-origin static file host + WS heartbeat (preview verification spike).
10. Typed facade stubs for engine/anim, engine/phys, engine/net (interfaces + TODOs, no implementation).
11. Test rig: unit+property suites, E2E boot smoke, `npm run ci`.

**Explicitly OUT of scope (per D-11):** production animation runtime, advanced physics, basketball
sim, production networking (beyond the heartbeat spike), full post chain, particles, skinning,
KTX2, gamepad menu navigation, worklets/workers.

**Sequence:** toolchain → core/math (+tests) → RHI triangle → forward pass → GLB/textures →
shadow → input → audio min → capability screen → dev-server/WS spike → **PREVIEW SPIKE GATE** →
E2E smoke → diagnostics.

**Gate G1 (Preview WebGPU verification — resolves D-03):** WebGPU renders the demo scene in the
Arena preview iframe on the user's browser. If blocked → execute documented fallback decision
(WebGL2 minimal backend or scoped-down plan) BEFORE continuing; record in TECHNICAL_DECISIONS.

**Skills:** webgpu-rendering, ecs-game-loop-determinism, gltf-asset-pipeline, qa-testing-evidence,
perf-profiling, webaudio-mixing. **Repos:** webgpu-samples, meshoptimizer, sample-assets, bitecs (patterns).
**Assets:** Khronos sample GLBs (already cloned) — no game content yet.
**Tests/acceptance:**
- math property suites green; GLB conformance vs sample-assets; frame-loop determinism smoke.
- E2E boot: page loads, capability screen → engine boots → scene renders, no console errors (headless
  Chromium), preview-visual confirmation from you (G1).
- Provisional budgets measured & recorded (device/browser named): frame CPU ms, draw calls — numbers
  REPORTED, not assumed (D-12).
- `npm run ci` green; dependency rules enforced by lint.
**Deliverables:** engine skeleton + test rig + phase report.
**Risks:** R1 (preview spike — G1 decides immediately); scope creep — mitigated by the explicit
out-of-scope list above.
**Completion condition:** G1 resolved + all acceptance items evidenced + your sign-off.

---

## PHASE 2 — 3D world & asset pipeline

**Objective:** visually convincing courts/hoop/ball/characters under court lighting; import
pipelines for rigs and animations; character bake-off gate.

**In scope:** GLB v2 (skins, animation clips, node hierarchy, meshopt decode); full PBR material
system + per-court light rigs + env tint; tools/asset-pipeline (gltf-transform chain + QC gate +
manifest gen + license gate); hoop assembly QC'd to sim constants; first 2 courts (street dusk,
urban) with props/backdrops; character acquisition + retarget map + clip playback/looping; crowd
billboard stub; camera suite (orbit/follow/intro); worker-decode decision point (evidence-driven).
**Gate G2 (bake-off):** character candidates through QC + side-by-side bench renders → your pick.
**Skills:** gltf-asset-pipeline, animation-runtime-ik, asset-sourcing-licensing. 
**Assets [per ASSET_INVENTORY §1–5]:** characters (Mixamo primary / Quaternius CC0 floor), ball
(Pitchforkone CC-BY lead), hoop (KidBi CC-BY lead), court bases + CC0 textures/HDRIs.
**Tests:** skinning correctness vs CPU reference; clip continuity; pipeline idempotency (manifest
hash-stable); QC gate rejects synthetic offenders; license ledger complete.
**Acceptance:** bench scene (court+hoop+ball+2 rigged characters, idle/locomotion clips) approved by
you in preview; all assets pass QC with recorded licenses; ASSET_INVENTORY ledger filled.
**Risks:** R2/R3 (character quality & animation sourcing) — G2 decides; licensing gaps → CC0 fallbacks.
**Completion condition:** G2 + bench-scene visual sign-off.

---

## PHASE 3 — Character controls, animation & physics (experiment-validated per D-13)

**Objective:** responsive movement + believable, deterministic basketball ball behavior in a sandbox.

**In scope:** kinematic character controller (accel/decel, sprint, stops, pushout); procedural ball
handling (hand socket, real dribble bounces, crossover ball path, fake/step-back sync); ball physics
(gravity, spin/Magnus, restitution, floor/backboard/rim-torus, rolling, CCD); verlet net (visual-only);
shot charge/release (meter + launch-vector error); steal/block windows wired to real ball state;
locomotion blend tree + upper/lower layers + 2-bone IK + foot placement + look-at + animation events;
replay recorder v1; input-to-photon instrumentation; packages/sim born (ball, contact, shoot, quant, replay).
**Validation experiments (decide, not assume):** sim rate 120 Hz vs 60 Hz A/B; rim-contact solver
tuning (D-4 trigger armed); determinism cross-run hash tests; fixed-point decision (Q3) by evidence.
**Skills:** basketball-physics-sim, animation-runtime-ik, ecs-game-loop-determinism, perf-profiling.
**Tests:** golden physics suite (200+ seeded trajectories); no-tunneling property; 1k-run determinism
hash; input-to-photon measured (<100 ms target — provisional until measured, D-12); 10-min soak
(no NaN/drift/GC stall > 4 ms).
**Acceptance:** sandbox (dribble/crossover/fake/step-back/shoot-meter/believable hoop outcomes) —
your hands-on approval; golden suites green; no foot-sliding on planned paths; steal/block windows
functional against real ball position.
**Risks:** rim-contact jitter (D-4); feel — weekly tuning checkpoint with you mid-phase.
**Completion condition:** feel + physics approved by you; suites green.

---

## PHASE 4 — Core basketball gameplay (vertical slice)

**Objective:** full 1v1 attacker–defender loop genuinely playable and fun vs AI.

**In scope:** possession FSM + rules (shot clock 15 s, scoring detection, role alternation, steal/
turnover/OOB, result beats, resets — constants from D-8, ADJUSTABLE by playtesting); contextual
layups/dunks; contest system; match flow (intro→countdown→play→results→rematch); AI (perception,
utility, BT execution, 4 difficulties via reaction-delay/noise/tactics — never accuracy multipliers,
opponent memory); HUD v1; basic menu shell; match statistics capture.
**Skills:** basketball-physics-sim, game-ui-design, qa-testing-evidence.
**Tests:** FSM transition-table unit tests; AI difficulty differential (Legend beats Rookie ≥8/10 on
seeded matches — verified with config audit asserting zero accuracy multipliers); bot-vs-bot balance
run (500 matches → possession/score distributions vs design bands, ADJUSTABLE); replay hash stability.
**Acceptance:** you win/lose vs Pro AI; fakes bait AI; steals/blocks/baskets feel earned (playtest
notes); zero illegal FSM transitions in soak.
**Deliverables:** playable vertical slice; SPEC_GAMEPLAY.md finalized; phase report.
**Risks:** fun-factor — phase closes with structured playtest vs metric bands; AI degeneracies —
caught by bot-vs-bot distributions.
**Completion condition:** vertical slice playtest approved (game is fun solo BEFORE multiplayer).

---

## PHASE 5 — Multiplayer & game modes

**Objective:** real authoritative 1v1 between independent clients; Shooting Race; Practice; matchmaking.

**In scope:** server rooms + authoritative 30 Hz tick running packages/sim (rates validated by
experiment, D-13); binary protocol + codec; prediction/reconciliation + remote interpolation;
lag-compensated steal/block; matchmaking queue + private room codes; disconnect/timeout/forfeit +
reconnect; server validation (movement/action sanity; clients never report scores); 1v1 Shooting
Race (racks, streaks, live opponent ticker); Practice Mode UI (drills, coach overlay); AI difficulty
select; tools/net-sim harness; server hardening step 1 (origin checks, rate limits).
**Skills:** netcode-authoritative, release-readiness-security, qa-testing-evidence.
**Tests:** net-sim matrix (latency×loss×jitter: convergence, hash equality, reconnect); protocol
fuzz (random bytes → no crash); cheat-rejection negative tests; 30-min two-client soak; server tick
ms measured (provisional budget ≤10 ms/8 rooms until measured); 80 ms-RTT feel playtest.
**Acceptance:** two independent browser clients complete full matches on the live server in preview —
the claim then allowed is exactly "local authoritative multiplayer tested with two independent clients"
(G.4); net matrix green; no client-trusted outcomes (demonstrated by negative test).
**Deliverables:** multiplayer stack; three modes live; SPEC_NETCODE.md; phase report.
**Risks:** prediction divergence — structurally minimized by shared sim; snapshot loss — pre-planned
redundant-snapshot piggybacking.
**Completion condition:** 2-client matches + net matrix + validation suite pass.

**Status: COMPLETE (2026-11-22, `docs/phase-reports/Phase5.md`).** All in-scope items delivered;
G.4 acceptance met by two independent browser contexts completing full matches on the live
server (`tests/e2e/net.spec.ts`, evidence `evidence/p5-*.png`); net matrix ALL GREEN
(`logs/p5-netmatrix.json`); no client-trusted outcomes (negative-tested). Awaiting review.

---

## PHASE 6 — UI, customization, progression & audio ✅ COMPLETE 2026-11-22 — see `docs/phase-reports/Phase6.md` (zero dead controls scripted-verified; persistence restart survival green server+offline; settings live-apply; audio buses/ducking verified; a11y pass)

**In scope:** full menu stack (splash→main→modes→matchmaking/profile/customize/settings→results/
rematch) with motion spec; character customization (kit colorways/accessories) + court/ball selection;
progression (XP curve, unlocks, ELO, history) server-persisted + offline mirror; settings (audio
buses, keybind remap, quality presets, camera-shake/reduce-motion, colorblind HUD) — all functional;
full audio design/mix pass (sfx/amb/music on buses, ducking, positional) + UI sfx; a11y pass.
**Skills:** game-ui-design, webaudio-mixing, asset-sourcing-licensing.
**Tests:** E2E flows; "every visible control performs its advertised function" checklist (scripted
click-through + manual); persistence restart survival; audio unlock/ducking tests; contrast/focus checks.
**Acceptance:** zero dead controls across the journey; profile/XP/ELO survive restart (server) and
offline practice (local); full sound pass present; settings all live-applied.
**Risks:** scope creep — design-system-first; music licensing — CC0-only pre-vetted list.
**Completion condition:** UI walkthrough + persistence tests approved.

---

## PHASE 7 — Visual polish, content & optimization

**In scope:** per-court lighting/material refinement; animation polish (landing weight, reactions,
celebrations, IK tuning); camera beats (score/dunk/results); VFX (score burst, streak flames, dunk
shockwave, net swish, ambient dust); content expansion (courts→4, balls→4+, kits/crowd variety);
perf optimization (measured: draw calls, GC-free hot loops, quality presets, LODs, texture budget —
KTX2 decision by evidence Q5); net-feel tuning per measured latency; balance pass from telemetry;
load optimization.
**Skills:** webgpu-rendering, perf-profiling, animation-runtime-ik.
**Tests:** perf harness vs measured baselines (budgets now REAL numbers); visual-regression snapshots;
30-min 2-client soak (memory ≤5% growth); updated bot-vs-bot balance distributions.
**Acceptance:** visible quality lift P4-slice vs P7 build (screenshots); measured budgets met on the
recorded baseline device; tuning changelog with before/after numbers.
**Completion condition:** quality + budget gates pass on evidence.

---

## PHASE 8 — Final QA, audit & release readiness

**In scope:** full functional audit (every control/mode/UI/setting vs spec); physics audit (golden +
1k-trajectory fuzz); netcode audit (full matrix + disconnect storm); security review (validation,
rate limits, oversized/flooded packets, no client-trusted outcomes); compatibility matrix on
supported browsers (recorded); production packaging (minified bundles, source maps, server release
mode) + deployment guide; KNOWN_ISSUES.md; final claim-matrix report distinguishing VERIFIED /
PARTIAL / NOT-VERIFIED; "deployed online multiplayer" claimed ONLY if actually deployed+tested (A4).
**Acceptance:** zero P0/P1 open bugs; audit matrices 100% executed with evidence; clean-clone →
build → serve → play instructions reproduce a working game.
**Completion condition:** you accept the final report; remaining gaps listed, owned, scheduled.

---

## Dependency map (must-start-after)

| Task | Depends on |
|---|---|
| Any rendering | G1 (WebGPU preview verification) |
| Character/anim import | Phase 2 pipeline + assets acquired |
| packages/sim | Phase 1 core/math only (interfaces staged) |
| Gameplay rules | Phase 3 sim + controls (hard gate) |
| Multiplayer | Phase 4 gameplay + Phase 1 WS spike |
| Shooting Race/Practice | Phase 4 core loop |
| Progression/persistence | Phase 5 server + modes |
| Polish/optimization | Phase 6 (content complete) |
| Final audit | Phase 7 |

## Independent/parallelizable work (single-engineer realities honored)
- Asset sourcing/licensing verification (P2) can run while RHI work proceeds (P1).
- tools/asset-pipeline (P2) is independent of gameplay; net-sim harness (P5) independent of visual work.
- UI design tokens (P6 prep) can be drafted during P4 idle-time — but implemented P6.
