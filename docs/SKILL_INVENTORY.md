# Skill & Repository Inventory — Stage 0

Installed 2026-11-21 into the project root: `.skills/` (12 authored project skills) and
`.github-resources/` (9 pinned clones). Provenance (URL/SHA/license/clone-type/size): 
`.github-resources/PROVENANCE.md`. Skills follow the Agent Skills format (YAML frontmatter
name/description + body), verified against `.github-resources/agent-skills-reference/spec`.

## 1. Installed skills (all authored project-specific; every SKILL.md was written from its
   verified sources, read and mapped — acquisition ≠ understanding, so each was reviewed)

| Skill | Project area | Key sources | Phases |
|---|---|---|---|
| `webgpu-rendering` | Rendering/RHI/WGSL | webgpu-samples (SHA e040ec1a, BSD-3), spec/MDN | P1, P2, P7 |
| `gltf-asset-pipeline` | Assets/import/QC | glTF-Transform (8e2a94a2, MIT), meshoptimizer (f0a684f1, MIT), sample-assets (e124e8d8) | P1, P2, P7 |
| `ecs-game-loop-determinism` | Engine core | bitECS (1585cdb4, MPL-2.0), Gaffer "Fix Your Timestep", GPP (Nystrom) | P1, P3, P5 |
| `basketball-physics-sim` | Physics/sim | box2d (2b14ae3f, MIT) solver reading; Rapier as documented fallback; FIBA/NBA geometry | P3, P4, P7, P8 |
| `animation-runtime-ik` | Animation | ozz-animation (744eb9d9, MIT) math oracle; glTF skin spec | P2, P3, P7 |
| `netcode-authoritative` | Multiplayer | ws (0cc91857, MIT), Gaffer networked-physics, Fiedler model selection | P1 spike, P5, P8 |
| `webaudio-mixing` | Audio | Web Audio spec/MDN; howler patterns (rejected as dep) | P1, P6, P7 |
| `qa-testing-evidence` | QA/tooling | Vitest, Playwright, sample-assets fixtures; sandbox constraints | P1 → P8 |
| `game-ui-design` | UI/UX | Game UI Database refs, motion guidelines, WCAG AA basics | P1, P4, P6, P7 |
| `asset-sourcing-licensing` | Assets/licensing | Mixamo terms, Quaternius CC0, Sketchfab, ambientCG/PolyHaven, Kenney, FreePD | Stage 0, P2, P6 |
| `perf-profiling` | Performance | DevTools docs, User Timing API | P1, P3, P7, P8 |
| `release-readiness-security` | Production | OWASP WS checklist, esbuild release flags | P5, P8 |

## 1b. Phase 4 application notes (2026-11-21)

## 1c. Phase 5 application notes (2026-11-22)
- `netcode-authoritative`: ws + Gaffer model applied as the client-prediction/server-authority
  split (room owns the authoritative Game; clients predict + reconcile; remote seat interpolated
  100 ms). Lag compensation implemented per the "rewind to the shooter/defender view" pattern
  (40-tick history ring, RTT/2 bounded). Fiedler-style protocol discipline: ≤1400 B frames, seq'd
  inputs, ackSeq echo, never-throws decoders (fuzz-tested).
- `qa-testing-evidence`: net-sim harness (latency/jitter/loss matrix over the REAL server +
  REAL client stack, server-hash piggyback as per-frame convergence oracle), protocol fuzz
  (1000 frames, never-throw contract), cheat-rejection negatives, two-independent-browser-clients
  e2e (G.4), 30-minute soak. Playwright lessons: drive REAL keyboard events through the real-time
  frame loop (hook-stepping bypasses edge detection); assert the layer under test (protocol
  violations live in /net/stats, rules violations in sim stats).
- `release-readiness-security`: hardening step 1 shipped — origin allowlist (preview domain
  aware), frame-size/rate caps, input rate + action-edge caps with violation kicks; capacity
  limits (40 rooms / 100 sockets) and tick telemetry exposed at /net/stats + /health.
- `ecs-game-loop-determinism`: fixed 120 Hz accumulator on BOTH sides (room + client frame loop);
  Game.step single-input routing bug (P5 regression: pair-array branch swallowed single inputs →
  human input dead in local/practice) caught by the e2e contract, fixed, unit-covered.

## 1b. Phase 4 application notes (2026-11-21)

- `basketball-physics-sim` (P4): the full attacker–defender loop is sim-only and
  physics-emergent (D-21): meter launch error + contest perturbation (D-22), emergent
  scoring through a shared make window, contextual 65°/78° arcs + rim-slam dunks, steal /
  block windows with a jump-rise reach anchor, shot clock that also resolves rebound
  deadlocks. Balance evidence: 500-match bot-vs-bot run (`logs/p4-balance-500.json`), all
  bands green (100% games to target, 0 shutouts, 0 illegal FSM transitions).
- `ecs-game-loop-determinism` (P4): DDG1 game replays wrap the DDRL match blob; roundtrip
  hash-identical (unit-tested) after fixing the frame-alignment contract (record every tick →
  replay every frame). Bot-vs-bot determinism verified by seeded head-to-head (Legend 10/10
  vs Rookie, `tests/unit/p4-game.test.ts`).
- `game-ui-design` (P4): HUD v1 + menu shell per the slice scope — top-down canvas render,
  score/clocks/beat banner/meter with sweet-band color state, difficulty select, watch-AI
  mode, rematch. Playable at `/game.html`; e2e `tests/e2e/game.spec.ts` (4 specs).

## 1d. Phase 6 application notes (2026-11-22)
- `game-ui-design`: design-token-first (CSS vars + WCAG-contrast unit contract on every palette)
  kept the screen stack consistent; ScreenManager (stack/replace/focus/landmarks) over raw DOM
  meant zero dead controls was testable by sweep rather than by hand; body-level overlay flag
  solved HUD bleed-through. Lesson: rebuild guards — never re-render a settings panel while a
  control inside it is mid-gesture (slider drag/keybind capture).
- `webaudio-mixing`: bus architecture (music/sfx/amb/ui→master) + ducking envelope shipped BEFORE
  content; 18 procedurally synthesized buffers (seeded LCG) made the whole set deterministic and
  headless-testable — the e2e probes the LIVE music-bus gain to assert a real duck. Lesson:
  `AudioContext.state` vocabulary ('locked'/'suspended') must be pinned in tests, not guessed.
- `qa-testing-evidence`: persistence restart survival belongs at THREE layers (unit: new store
  over same file; smoke: real server + real protocol client; e2e: browser reload) — each caught a
  different bug (row-write param, forfeit-path end report, fetch gate). Zero-dead-controls is a
  scripted sweep, not a manual checklist; quality presets must be asserted through their EFFECT
  (canvas backing-store width), never through the store alone.

## 2. Cloned repositories — see `.github-resources/PROVENANCE.md` (9 entries with SHAs, licenses,
   clone types, sizes, purposes, phase mapping). Read/evaluated at Stage 0: READMEs + license files
   of all nine; format spec + template of agent-skills-reference; source listings verified sparse.
   Phase 1 correction: webgpu-samples restructured upstream — sparse checkout corrected to
   `sample/` + `meshes/` (see PROVENANCE.md note).

## 3. Evaluated, not cloned (with reasons — see PROVENANCE.md table)
Rapier (fallback option, trigger defined), uWebSockets (perf alternative), esbuild/vitest/playwright/
gl-matrix/howler/stats.js (npm-consumed or idea-level), and principle-exclusions (three/Babylon/
Unity/Unreal/Godot as engines, cannon-es/ammo, Socket.IO).

## 4. Coverage vs disciplines required by the brief

| Discipline | Covered by | Status |
|---|---|---|
| Engine architecture/runtime | ecs-game-loop-determinism + Architecture doc | ✅ |
| WebGPU/shaders | webgpu-rendering (+ samples clone) | ✅ |
| Asset pipeline/glTF | gltf-asset-pipeline (+ 3 clones) | ✅ |
| Physics/basketball sim | basketball-physics-sim (+ box2d clone) | ✅ |
| Animation/IK | animation-runtime-ik (+ ozz clone) | ✅ |
| Gameplay/AI/feel | basketball-physics-sim + game-ui-design + SPEC (no external repo is authoritative here — covered by our spec + playtest protocol; explicitly NOT repo-covered, by design) | ✅ (documented gap) |
| Multiplayer | netcode-authoritative (+ ws clone) | ✅ |
| UI/UX | game-ui-design | ✅ |
| Audio/VFX | webaudio-mixing (+ Kenney/sound sourcing in asset skill) | ✅ |
| QA/testing | qa-testing-evidence | ✅ |
| Performance | perf-profiling | ✅ |
| Security/production | release-readiness-security | ✅ |
| Sports-asset sourcing | asset-sourcing-licensing (+ ASSET_INVENTORY.md) | ✅ |

No uncovered discipline remains; the one explicitly non-repo area (gameplay design) is covered by
the gameplay spec + playtest evidence protocol instead of third-party code.

## 5. Application instructions
- At the start of each phase, read the mapped skills (table above) before implementing their area.
- Skills are binding guardrails: deviations must be recorded in the phase report with reasons.
- Repos are reference-only: never import from `.github-resources/` into production code; npm
  dependencies are installed officially in authorized phases (P1/P2/P5).
- If a skill proves wrong/missing content during a phase, update it and note the change.
