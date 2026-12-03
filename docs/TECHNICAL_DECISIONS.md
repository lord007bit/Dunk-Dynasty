# Technical Decisions — DUNK DYNASTY

Living record of technology decisions, alternatives, rationale, triggers and history.
Status legend: ACTIVE · FALLBACK-OPTION · REVISIT-TRIGGERED · SUPERSEDED.

## D-01 Language: TypeScript everywhere (ACTIVE — 2026-11-21)
- **Decision:** TypeScript 5 strict, npm-workspaces monorepo (engine / sim / client / server / tools).
- **Alternatives:** Rust→WASM sim core; C++/Emscripten; plain JS.
- **Rationale:** single language across client/server/tools; types enforce the dependency law;
  fastest iteration for a solo-scale team. Determinism is guarded by discipline + tests, not the language.
- **Consequences:** GC pressure → pooling, SoA arrays, allocation-free hot loops.
- **Revisit trigger:** if the P3/P5 golden suites ever show cross-environment float drift unmanageable
  by quantization/reconciliation, promote only the ball-flight core to a Rust/WASM module
  (interface already isolated in packages/sim). Fixed-point scalar path is the cheaper pre-designed option.

## D-02 Runtime shape: browser client + Node server (ACTIVE)
- **Alternatives:** native desktop (no GPU in sandbox → unverifiable here), mobile-first.
- **Rationale:** the development sandbox has no GPU/browsers (audited); rendering must happen in the
  user's browser; Node gives a real authoritative server. Deployment targets: web (primary), described for any host.
- **Consequences:** preview iframe constraints apply (same-origin, no CDN, audio unlock).

## D-03 Graphics: WebGPU primary, WebGL2 fallback phase-gated (ACTIVE, with verification gate)
- **Alternatives:** WebGL2-first; three.js/Babylon wrappers (REJECTED — brief C1).
- **Rationale:** explicit resource model, baked pipelines, compute (skinning/particles), WGSL.
  Support 2026-11: Chrome/Edge ≥113, Safari ≥26, Firefox ≥141(Win)/147(macOS-AS); Linux/Android partial.
- **HARD GATE:** Phase 1 must verify WebGPU actually works inside the Arena preview iframe and on the
  user's browser before any later phase depends on it. If the preview blocks it, execute the
  documented fallback: minimal WebGL2 backend (forward pass + shadow only) — bounded 2–3 week insertion,
  not a redesign. Until that verification, ALL renderer plans are provisional.
- **Status:** VERIFIED in headless automation (2026-11-21, Phase 1 G1): full GPU pipeline renders
  under SwiftShader with the G1 flags; offscreen readback returns structured pixels
  (mean 132.3 / sd 89.3 on the Phase-1 scene). Canvas *presentation* cannot be verified headless
  (known Chromium headless limitation) — final presentation evidence comes from the live preview /
  user browsers. WebGL2 fallback NOT triggered.
- **Headless flags (recorded for CI):** see .skills/webgpu-rendering guardrails.

## D-04 Physics: custom basketball core; Rapier = documented fallback (ACTIVE)
- **Alternatives:** Rapier3D (Apache-2.0, capable), cannon-es (unmaintained), Havok-WASM (license opaque).
- **Rationale:** the game needs ~6 dynamic bodies vs analytic primitives (floor, OBB, torus, cylinder,
  verlet net) — general solvers add fight, not leverage; determinism and game-feel tuning are ours.
- **REVISIT TRIGGER (specific):** if the P3 golden suite shows rim-contact instability we cannot fix
  within 2 tuning iterations (measured: ball jitter > 2 cm at rest on rim, or tunneling despite CCD),
  integrate Rapier for ball-vs-hoop only, keeping possession/rules in packages/sim.
- **RESOLVED (2026-11-21, Phase 3 — trigger NOT fired):** rim-contact instability was fixed by
  restitution tuning alone (D-20); no Rapier integration. Evidence: `tests/unit/p3-experiments.test.ts`
  (rattle grid: real rattle, post-hit max speed < 8 m/s in every cell, ring cleared ≤ 0.49 s) +
  golden suite 220 scenarios with no-tunneling property (substep cap 0.04 m).

## D-05 Assets: GLB + meshopt + WebP; KTX2 deferred (ACTIVE)
- **Rationale:** glTF interoperability with skins/anims; meshopt decoder tiny (MIT); KTX2/Basis adds
  toolchain cost — revisit in P7 only if VRAM/texture budget measurements demand it.

## D-06 Transport: `ws` over the game's own Node HTTP server (ACTIVE)
- **Alternatives:** uWebSockets (perf), Socket.IO (abstraction overhead), raw TCP.
- **Rationale:** one origin (preview-compatible), binary frames, Autobahn-tested. Re-evaluate uWS
  only if P5 server-tick CPU budget fails at the measured room counts.

## D-07 Persistence: better-sqlite3 (ACTIVE)
- **Rationale:** Node 20.20.2 lacks `node:sqlite` (verified 2026-11-21); sync SQLite is zero-admin;
  WAL mode; single file, trivial reset. Postgres only if multi-process hosting is ever deployed.

## D-08 Gameplay constants (BASELINE — adjustable by playtesting)
- First to 11 (2/3 pts), 3:00 cap, 15 s shot clock, steal=swap, OOB=shot-clock=turnover-swap,
  sudden-death tie; Shooting Race 60 s, streak ×1→×3. These are a starting configuration in
  packages/sim tuning tables; SPEC_GAMEPLAY.md is updated by playtest evidence, not by memory.

## D-09 Art direction: premium streetball (ACTIVE)
- "Dusk courts, warm key light, neon accents, broadcast cameras." Original identity; no Miniclip assets.
- Quality bar: no primitive placeholder characters in gameplay (R2 mitigation: P2 bake-off).

## D-10 Licensing policy (ACTIVE)
- CC0-first; CC-BY with attribution; NC/ND excluded; Mixamo content embedded-in-project only,
  never redistributed standalone. Verification protocol in `.skills/asset-sourcing-licensing`.

## D-11 Phase 1 scope bounds (ACTIVE — Stage 0 correction)
- P1 = foundations + interfaces: core/math/RHI forward pass/GLB v1/input/audio-min/capability/dev-server/
  E2E smoke/diagnostics. Explicitly NOT in P1: production animation runtime, advanced physics,
  basketball sim, production networking, full post chain, particles. Later systems get typed facade
  stubs in P1 so their implementation never forces a redesign.

## D-12 Provisional performance discipline (ACTIVE — Stage 0 correction)
- Every numeric target (60 FPS, ≤8 ms CPU, ≤150 draws, ≤10 ms server tick) is a PROVISIONAL design
  budget. Nothing is claimed until measured on an identified device/browser and recorded in a phase
  report. No fabricated benchmarks, ever.

## D-13 Experimental validation before lock-in (ACTIVE — Stage 0 correction)
- Determinism strategy, netcode rates (30 Hz snapshots, 120 Hz sim), and physics constants are
  hypotheses to be validated by golden tests / net-sim / playtests in P3–P5. If evidence contradicts
  a constraint, the constraint changes (documented here) — not the evidence.

## D-14 Risk posture (ACTIVE)
- Top risks: character quality (R2), basketball animation sourcing (R3), WebGPU-in-preview (R1).
  All three have week-1-of-phase gates: bake-off, procedural-layer strategy, preview spike.

## D-15 Specialist libraries where sensible (ACTIVE — Stage 0 correction)
- Bounded infrastructure is NOT reinvented: esbuild (bundler), ws (transport), better-sqlite3,
  gltf-transform/meshopt (asset tooling), Vitest/Playwright (QA). The engine stays project-owned;
  "custom" applies to the runtime (render/ECS/anim/physics/net-layer/audio/UI), which contains no
  game-engine framework.

## D-16 Rules of evidence (ACTIVE)
- Every phase report embeds raw tool output (test runner, profiler, measurements). Phase acceptance =
  verified implementation + evidence, never "it builds". VERIFIED / PARTIAL / NOT-VERIFIED labels mandatory.

## D-17 GLB decode runs on the main thread (ACTIVE — Phase 2, evidence-resolved)
- Q(evidence): does meshopt GLB decode need a worker at Phase-2 asset sizes?
- Measurement (2026-11-21, headless Chromium/SwiftShader, parseGlbAsync, 3 runs each after
  decoder init): source `ual-mannequin.glb` 7,618,436 B → 41.3 / 28.3 / 19.6 ms; meshopt-optimized
  `artifacts/ual-mannequin-opt.glb` 1,939,172 B (−74.5%) → 54.4 / 26.1 / 18.7 ms. Steady-state
  ≈ 20-28 ms for a 13k-tri / 65-joint / 43-clip character — a one-time load cost, not a frame cost.
- Decision: decode on main thread (`parseGlbAsync`), no worker for Phase 2. Worker decode remains
  a documented option (engine API already async-shaped for it).
- Revisit triggers: any single runtime GLB > ~25 MB, decode > 100 ms on target hardware,
  or mid-gameplay asset streaming (then move parse+decode to a worker with transferable buffers).

## D-18 KHR_mesh_quantization denormalization NOT implemented (ACTIVE — Phase 2 limitation)
- gltf-transform `optimize --compress meshopt` emits EXT_meshopt_compression + KHR_mesh_quantization
  (positions normalized int16, scale baked into node transform). The engine decodes meshopt buffers
  correctly (roundtrip test green) but does NOT denormalize quantized vertex data; parsed positions
  are raw int values. Static meshes render size-correct via the node transform, but skinned assets
  are NOT render-correct quantized (joint-matrix path bypasses node scale per glTF skin spec).
- Rule: runtime character/world assets ship UNCOMPRESSED (bench uses source `ual-mannequin.glb`);
  meshopt output is accepted for storage/transfer size evidence only (QC-gated, decode-timed).
- Revisit triggers: production delivery size pressure (P6/P7), or any optimized skinned asset
  becoming a runtime input → implement accessor denormalization (GPU-safe: pre-expand at decode).

## D-19 Simulation rate fixed at 120 Hz (ACTIVE — Phase 3, evidence-resolved)
- Q(evidence): 120 Hz vs 60 Hz vs 240 Hz reference — where does discrete stepping stop mattering?
- Measurement (`tests/unit/p3-experiments.test.ts`, 12-shot battery with backspin, landing-point
  divergence vs the 240 Hz integrator): **120 Hz mean 0.0374 m, 0 outcome flips**; **60 Hz mean
  0.3006 m, 8 outcome flips** (> ball radius) across 12 shots. 60 Hz changes shot OUTCOMES; 120 Hz
  stays inside a third of a ball radius on the worst battery.
- Decision: packages/sim runs a fixed 120 Hz accumulator (`TICK.dt = 1/120`, ≤5 steps/frame,
  backlog clamp); the client interpolates render state between the last two snapshots.
- Revisit triggers: P5 server CPU budget failing at target room counts (would revisit 30 Hz
  snapshots, NOT the sim rate), or P4 feel playtest demanding finer input granularity.

## D-20 Rim restitution = 0.45 (ACTIVE — Phase 3, evidence-resolved; discharges the D-4 trigger)
- Q(evidence): rim tube restitution grid {0.35, 0.45, 0.55} — which gives a believable rattle
  without perpetual jitter?
- Measurement (scripted shot into the near rim tube edge, `tests/unit/p3-experiments.test.ts`):
  0.35 → 10 rim hits, ring clear 0.42 s; **0.45 → 10 rim hits, ring clear 0.45 s, 0 velocity
  flips**; 0.55 → 12 rim hits, ring clear 0.49 s, 1 velocity flip (>0.4 m/s reversal inside the
  0.8 s post-hit window — early jitter signature). All cells bounded (post-hit max speed 7.5 m/s).
- Decision: `BALL.restitutionRim = 0.45` (real rattle, no jitter, ring cleared promptly);
  board 0.62, pole 0.30 unchanged (feel-tuned, provisional per D-08 discipline).

## D-21 Shot outcomes are physics-emergent; the solve targets a validated make band (ACTIVE — Phase 4, evidence-resolved)
- Principle: no dice-roll outcomes anywhere (extends the basketball-physics-sim skill to the
  game layer). The launch solver (solveLaunch) bisects against the REAL integrator
  (stepBall), then samples the make interval and returns the center of the longest
  probe-validated make run — the make set is NOT always contiguous (rim-contact rattle zones
  re-enter non-monotonically; a naive band midpoint stranded launches in miss gaps).
- `SHOOT.makeRadial 0.1986` is a SINGLE SOURCE shared by the match scorer and the probe —
  margins that diverge make the solver target trajectories the scorer rejects (measured:
  a 3.3 mm mismatch dropped 4 m ideal-timing makes to 1/4; unified → 4/4).
- P4 recalibrations (all D-08-adjustable, evidence in `docs/phase-reports/Phase4.md`):
  `errPerSec 5.2 → 0.9` (at 65° descent the depth tolerance is ~0.09 m — the authored ±0.06 s
  window needs ±0.06 m/s, so the meter had to be gentler for the ladder to live in timing),
  release pocket `1.06 → 1.94 m` (the hip pocket made range shots unsolvable), scan grid
  14 → 30 samples, block reach anchor chest-1.0 → jump-rise apex +0.77 m (pre-jump timing
  skill; late jumps legitimately miss), shot-clock violation also fires on FREE (rebound
  deadlock guard), AI walk-in approach (~2.3 m/s) during the meter (sprint charges overran
  the rim and collapsed driveDot into jump-style lobs).

## D-22 Contest is a launch perturbation, never an outcome probability (ACTIVE — Phase 4)
- Defender proximity × front-alignment (within `CONTEST.radius`) adds a bounded launch-speed
  error (`maxSpeedErr 0.55 m/s`) — contested shots still fly real physics. No code path
  converts contest into a make/miss probability.
- The AI config audit (`AI_AUDIT_KEYS` = reactionS, noise, aggression, stealRange, shotRange,
  shadowLerp) is test-enforced: difficulty shapes WHEN and HOW PRECISELY the AI acts, never
  shot accuracy directly. AI releases go through the same meter error model as humans.
- Contest tuning history: maxSpeedErr 2.6 → 1.9 → 1.2 → 0.55 (the early values made the
  ideal window ±0.31 m/s irrelevant — every marked shot was unmakeable; 0.55 makes contest
  a real-but-beatable nudge, measured against the 0.397 m depth window).

## D-23 Snapshot state is bit-exact DDSN; the server hash rides every frame (ACTIVE — Phase 5)
- Match state serializes to a DDSN blob (magic 0x4e534444, v1) with float64 state paths — restore
  is bit-exact by construction and MUST reproduce `game.hash()`. Enforced by: unit roundtrip on a
  300-tick live match; the server-hash piggyback on every snapshot (client + net-sim assert
  `applyMatchSnapshot(...) → hash() === serverHash` per frame); e2e asserts hashMiss === 0 over a
  full match through the real browser client.
- Snapshots are chunk-delta encoded (64 B chunks, ≤16): a delta names its BASE TICK so a client
  under jitter reordering patches against the right base or DROPS the frame (never corrupts).
  Rationale: measured corruption under ±20 ms jitter when deltas patched onto the wrong base
  (hashMiss ~2–4% → 0% after the baseTick fix; regression-tested).
- Consequence: prediction divergence is structurally minimized — client and server run the same
  sim; reconciliation is restore + replay of unacked inputs; Q3's float64 contract carries over.

## D-24 Race/rules outcomes are server-authoritative; clients send intent only (ACTIVE — Phase 5)
- The room owns the only authoritative Game; the protocol has NO op that can mutate score/winner/
  possession (negative-test: every op value sent as a client frame leaves score unchanged; unknown
  ops are counted violations). Clients send INPUT (intent) and FORFEIT (concession) only.
- Shooting Race scoring (racks/streaks/points) runs in the server room layer above the sim; race
  state piggybacks on snapshots in an 8 B ext blob; the client renders it read-only.
- Server hardening step 1: origin allowlist (preview/localhost/DD_NET_ALLOW_ORIGIN), frame-size +
  frame-rate caps, INPUT rate 300/s, action-edge cap 3/s (beyond cap the flag is STRIPPED),
  violations → kick at 8/5 s.

## D-25 Auto-pilot is the testing contract for gameplay-bearing tests (ACTIVE — Phase 5)
- Every gameplay-bearing test drives intent through the SAME path a human device would:
  keyboard events for local/practice (buildInput reads the keys every frame), NetClient INPUT
  frames for net modes. Tests never inject sim state and never fabricate outcomes.
- NetClient.reconnect sends ONLY the RECONNECT frame (a HELLO there would re-queue into
  matchmaking) — fixed during P5 after the harness observed a stale-queue reattach.
- The harness must gate reconnect probes on a MATCH-RELATIVE snapshot base (reused clients
  accumulate stats across soak matches; a cumulative cut hit a closed room's dead token).

## D-26 All audio is procedurally synthesized at unlock; zero external audio assets (ACTIVE — Phase 6)
- **Decision:** the entire sound set (10 gameplay sfx, 5 UI sounds, crowd ambience loop, menu/match
  music loops) is synthesized with WebAudio DSP at unlock time (seeded-LCG deterministic, loop-safe
  crossfades), routed through engine buses (music/sfx/amb/ui→master) with automatic ducking
  (.55, 120/700/900 ms) and world-x stereo panning.
- **Alternatives:** CC0 asset packs (require vetting + bandwidth), commissioned audio (out of budget).
- **Rationale:** PHASE_PLAN §6 risk ("music licensing — CC0-only pre-vetted list") is satisfied
  trivially when every sound is generated in-engine; deterministic seeds make the set reproducible
  and unit-testable; the mix architecture (buses/ducking/spatial) is the deliverable, not the samples.
- **Consequences:** musical quality is placeholder-grade until the P7 art pass; the SfxController
  registry (`EVENT_SOUNDS`) and buffer names are the swap-in contract for licensed assets.
- **Revisit trigger:** P7 visual/audio polish pass may replace placeholders with CC0-licensed
  assets — the mixer contract stays, the buffers change.

## D-27 Server persistence is name-keyed; XP/ELO are server-derived, clients mirror (ACTIVE — Phase 6)
- **Decision:** SQLite (better-sqlite3, D7) stores profiles (xp, elo_1v1, elo_race, W/L, matches)
  and match rows; the HELLO name is the identity (the only client-controlled identity the wire
  carries — D-24 forbids client-reported outcomes, so XP/ELO are derived server-side from the
  authoritative sim stats at `onMatchEnd`). Clients keep an offline mirror (`dd-profile-v1`) for
  local/practice XP and merge server snapshots (`pid = name:<name>`) on net results.
- **Alternatives:** token/device-bound ids (no such identity exists on the wire), full accounts (P8+).
- **Rationale:** ELO only means something if neither client can fabricate it; the name is already
  authenticated-adjacent (it travels inside the validated HELLO and is bound to the room seat).
- **Consequences:** renaming creates a new server identity (UI communicates this); ELO is ranked-only
  (both seats human) so vs-AI farming cannot move it.
- **Revisit trigger:** accounts/OAuth — the `name:<name>` pid format confines the migration to
  `ProfileStore` (clients never persist anything but the opaque pid).

## D-28 Court rendering = cached static layer + dynamic overlay, op-budget gated (ACTIVE — Phase 7)
- **Decision:** everything that does not move (wall, crowd rows, floor texture, paint, lines, arc,
  center circle, wordmark, backboard) renders ONCE into an offscreen canvas and is blitted with a
  single `drawImage` per frame; dynamic content (players, ball, net, particles, HUD) draws on top.
  The cache invalidates only on resize/theme/quality change. A perf harness
  (`tests/e2e/p7-perf.spec.ts`, `P7_PERF=1`) instruments BOTH contexts and gates:
  shipping ops/frame < 60 % of the bypassed baseline, and frame time < 75 % of baseline,
  on the recorded SwiftShader/2-core baseline device (D-12).
- **Alternatives:** per-frame full redraw (P6 behavior — 2479 ops/frame measured); layer-per-element.
- **Rationale:** the E.1 "≤150 draw calls" GPU budget has no literal meaning on the 2D canvas
  surface; its honest analogue is canvas ops/frame. Measured: 2479 → 211 ops/frame (−91.5 %),
  frame CPU 301 → 104 ms (−65 %) on the recorded baseline; GC-free hot loop (heap Δ ≤ 1 MB over
  4000 sim steps; particle pools pre-allocated).
- **Consequences:** theme/quality changes trigger a one-frame layer rebuild (~2.3 k ops, imperceptible);
  `?p7off=1` keeps the uncached path alive as the perf-harness "before".
- **Revisit trigger:** 3D renderer upgrade replaces this with the E.1 RHI pipeline (budget carries over).

## Open questions (tracked, resolved by evidence)
| # | Question | Resolved by |
|---|----------|-------------|
| Q1 | Does WebGPU work in the Arena preview iframe + user browsers? | P1 spike — headless pipeline VERIFIED; preview/user-browser presentation evidence pending user verification |
| Q2 | Is 120 Hz sim + 30 Hz snapshots the right tradeoff for 1v1 feel? | **ANSWERED (P5): YES** — server avgTickMs 0.04–0.09 (budget ≤10 ms/8 rooms), 30 Hz snapshots sustain ~29/s under 150 ms + 5% loss with bit-exact convergence; 80 ms-RTT feel verified by the e2e auto-pilot matches (feel playtest note: user review pending) |
| Q3 | Fixed-point scalar path needed for determinism? | **RESOLVED (P3): NO** — float64 state + quantized int16 input contract is bit-stable: golden suite 220 scenarios 0 mismatches across runs, 1k-run determinism hash-stable, replay roundtrip hash-identical. Fixed-point path deferred (revisit only if P5 cross-platform replay ever diverges) |
| Q4 | Which character pipeline wins the bake-off? | P2 bake-off executed — shots captured (`docs/phase-reports/evidence/g2-ual-*.png`, `g2-cesium-walk.png`); user pick pending at phase review |
| Q5 | KTX2 needed? | **ANSWERED (P7): NO** — the render surface is the 2D canvas (P4 slice scope): zero GPU texture assets exist; all court/texture imagery is procedural and cached in ONE offscreen layer (one W×H RGBA buffer ≈ 3.7 MB at 1280×720, reused every frame; measured draw ops/frame 211 vs 2479 uncached). KTX2/Basis compressed textures only become relevant when a 3D textured pipeline exists — revisit at any renderer upgrade |
| Q6 | Can the net be made gameplay-relevant cheaply? | **ANSWERED (P3): stays visual-only** — VerletNet (engine/phys) with one-way ball push; ball never feels the net (sim purity + determinism preserved). Gameplay net interaction remains a P6+ content question |

## Decision history
- 2026-11-21: v1.0 plan approved in principle (planning stage).
- 2026-11-21 (Stage 0): D-11..D-16 added per authorization corrections; D-03 gated on preview
  verification; D-04 revisit trigger sharpened; D-08 marked adjustable. No decisions superseded.
- 2026-11-22 (Phase 7): D-28 (cached static court layer + op-budget perf gate) added;
  Q5 ANSWERED (KTX2 not needed — no GPU texture pipeline on the 2D surface). Sim constants
  untouched (balance regression-checked, distributions re-measured). No decisions superseded.
- 2026-11-22 (Phase 6): D-26 (procedural audio at unlock, zero external assets) and D-27
  (name-keyed server persistence, server-derived XP/ELO, offline mirror) added. No decisions
  superseded; D-24 extended with the persistence corollary (clients mirror, never report).
- 2026-11-22 (Phase 5): D-23 (bit-exact DDSN + server-hash piggyback + baseTick deltas),
  D-24 (server-authoritative outcomes, intent-only clients, hardening step 1), D-25 (auto-pilot
  testing contract) added. Q2 answered. No decisions superseded; D-13 rates confirmed (measured).
- 2026-11-21 (Phase 4): D-21 (physics-emergent outcomes + validated solve band, measured)
  and D-22 (contest = perturbation only, config-audit enforced) added. Difficulty ladder
  evidence: Legend 10/10 vs Rookie seeded. No decisions superseded; D-08 constants
  recalibrated per experiments (logged in Phase4.md).
- 2026-11-21 (Phase 3): D-19 (120 Hz sim rate, measured), D-20 (rim restitution grid, measured),
  D-04 revisit trigger discharged (Rapier NOT needed), Q3 answered (no fixed-point), Q6 answered
  (net stays visual-only). No decisions superseded.
- 2026-11-21 (Phase 2): D-17 (main-thread decode, measured) and D-18 (quantization limitation,
  uncompressed-runtime rule) added. Q4 bake-off executed; user pick pending review.
