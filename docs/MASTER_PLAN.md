# DUNK DYNASTY — Master Implementation & Architecture Plan

| | |
|---|---|
| **Project** | Dunk Dynasty — custom-engine 3D multiplayer arcade basketball |
| **Document** | Master Implementation Plan (brief sections A–K answered) |
| **Version** | 1.1 — Stage-0 corrections applied (2026-11-21) |
| **Date** | 2026-11-21 |
| **Status** | ✅ APPROVED & ACTIVE — Stage 0 (skills/repos/asset research) **completed 2026-11-21** (see `docs/STAGE0_REPORT.md`). Source implementation not started; Phase 1 awaits approval. |
| **Next gate** | Your approval → **Phase 1 — Custom Engine Core (scope-bounded)** per `docs/PHASE_PLAN.md` |

---

## 1. Executive summary

**What we are building.** An original 3D arcade basketball game in the spirit of Miniclip's *Basketball Stars* — fast 1v1 attacker–defender duels, a timed shooting race, practice, and a real gameplay AI — running as a browser game with a real client–server multiplayer stack. It runs on a **purpose-built custom engine** ("DD Engine") written in TypeScript on top of **WebGPU**, with **Web Audio**, a **custom deterministic basketball physics core**, a custom glTF asset pipeline, and a **Node.js authoritative multiplayer server** speaking a binary protocol over WebSockets. Nothing resembling a pre-existing game engine (Unity/Unreal/Godot/three.js/Babylon) is used as the runtime; specialist libraries are used only for well-bounded infrastructure (bundler, test runner, WS transport, SQLite driver, glTF offline optimizer).

**The stack in one line:** TypeScript monorepo · custom WebGPU renderer (WGSL) · custom ECS + fixed-step deterministic simulation (shared client/server) · custom physics (sphere–torus rim, backboard, verlet net) · custom animation runtime (blend trees, IK, upper/lower layers) · custom glTF/meshopt pipeline · Web Audio · Node authoritative server (ws + better-sqlite3) · esbuild/Vitest/Playwright toolchain.

**Honest scope statements** (enforced in Phase 8 reporting):
- "Online multiplayer" will be claimed **only** for what is actually deployed and tested. The plan ships a fully functional **local development server** (two independent browser clients against a real authoritative server); production hosting is a documented deployment task, not a claim.
- The sandbox has **no GPU and no local browsers**; rendering correctness is verified by the user in the live preview plus automated non-visual tests. This constraint is treated as a first-class engineering fact, not hidden.

**Phase ladder:** Stage 0 ✅ *(completed 2026-11-21 — see `docs/STAGE0_REPORT.md`)* → P1 Engine core (scope-bounded) → P2 World & assets → P3 Controls/anim/physics → P4 Core gameplay (playable 1v1 + AI) → P5 Multiplayer & modes → P6 UI/progression/audio → P7 Polish/optimization → P8 Final QA & release readiness. A playable vertical slice exists at the end of P4. Gate-level detail, dependencies and acceptance evidence live in **`docs/PHASE_PLAN.md`**; decisions/triggers in **`docs/TECHNICAL_DECISIONS.md`**; architecture in **`docs/ARCHITECTURE.md`**; proof rules in **`docs/QA_STRATEGY.md`**. This document remains the strategic brief; where wording differs, the companion docs are the operational authority.

---

## 2. Environment audit (conducted 2026-11-21)

Facts measured in the actual development environment (not assumed):

| Finding | Value | Consequence for architecture |
|---|---|---|
| OS / kernel | Debian 13 (trixie), Linux 6.1, x86_64 | Linux toolchain; browser is the deployment target |
| CPU / RAM / disk | 2 vCPU, 1.9 GiB RAM, ~21 GB free | Server must be lightweight; asset processing is Node-scripted, not Blender-based |
| GPU devices | **None** (`/dev/dri` absent) | No native GL/Vulkan anywhere in the loop → **browser WebGPU is the only render path**; headless visual QA is limited |
| Local browsers | None installed | Automated E2E requires Playwright's own Chromium (Phase 1 infra task); WebGPU-in-headless is uncertain → plan dual verification (automated logic tests + user visual checks in preview) |
| Node.js | **v20.20.2** (no `node:sqlite` builtin) | Persistence via `better-sqlite3` (MIT), not the Node builtin |
| npm / registry / GitHub | npm 10.8.2; registry HTTP 200; github HTTP 200 | Normal dependency + Stage-0 cloning workflow works |
| Missing tools | ffmpeg, blender, docker | Asset pipeline must be pure Node (gltf-transform); no video transcoding; audio shipped as-is |
| Preview environment | HTTPS-proxied port, sandboxed iframe (`allow-scripts`), audio needs user gesture, external CDNs blocked | Single-origin architecture (static client + WS upgrade on one Node server); audio unlock on first input; zero external CDN dependencies |

**Verified technology facts (web research, 2026-11-21):**
- WebGPU is stable in Chrome/Edge (since 113), Safari 26 (Sept 2025, macOS + iOS), and Firefox on Windows (141+) / macOS Apple Silicon (147); Linux/Android Firefox remains partial and mid-range mobile is inconsistent — a capability-detect + graceful-fallback strategy is mandatory [1](https://playfox.org/news/webgpu-practice/) [2](https://blog.codercops.com/blog/webgpu-browser-gpu-compute-2026) [3](https://bybowu.com/news/webgpu-in-production-2026-playbook/).
- Mixamo characters/animations are free for commercial use but **must be incorporated into a project and cannot be redistributed as standalone assets**; no attribution required; Adobe account needed; terms can change [4](https://www.licenseorg.com/guide/3d-assets/mixamo) [5](https://community.adobe.com/t5/mixamo-discussions/mixamo-characters-for-commercial-games/td-p/11815020).
- Free CC-licensed Sketchfab basketball content skews either ultra-high-poly (e.g. a 843k-tri CC-BY player needing heavy retopo) or toy rigs (7-bone players on CC-BY courts) — confirming that **character sourcing is the #1 asset risk** and must be spiked early [6](https://sketchfab.com/3d-models/basketball-player-9a1be0ed25f94e9998adee1df3a2d218) [7](https://sketchfab.com/3d-models/low-poly-basketball-court-f6e9a768da61476a8b73af169be5fa85).
- Rapier (dimforge) is Apache-2.0, actively maintained, with JS/WASM bindings — a viable fallback if the custom physics core proves insufficient [8](https://hysenlabs.com/projects/dimforge-rapier) [9](https://www.npmjs.com/package/@dimforge/rapier3d).

---

## A. Technical direction

### A.1 Constraints that drive the decision

1. **C1 — No pre-existing game engine as runtime.** three.js/Babylon.js/PlayCanvas are rendering engines; wrapping them violates the brief. We build on raw platform APIs (WebGPU, Web Audio, DOM, Node `http`/`net`), borrowing only narrow, replaceable specialist libraries.
2. **C2 — The render host is the player's browser.** The sandbox has no GPU; a native C++/Vulkan build could never be executed, verified, or previewed here. C1+C2 converge on: **browser client + Node server, both TypeScript**.
3. **C3 — Multiplayer fairness needs determinism.** The basketball simulation (ball flight, rim contact, possession rules) must be reproducible: one shared, fixed-step simulation module runs identically in client (prediction) and server (authority).
4. **C4 — The preview iframe forbids external CDNs.** All assets, fonts, and shaders are bundled or same-origin. This is also simply good production practice.
5. **C5 — One-engineer throughput.** Architecture must maximize velocity: one language, one build system, no cross-language FFI, no asset tooling requiring local Blender installs, strict phase gates so bugs don't compound.

### A.2 Technology evaluation matrix

| Area | Options evaluated | **Decision** | Rationale / trade-offs |
|---|---|---|---|
| Language | TS strict · Rust→WASM sim core · C++/Emscripten · plain JS | **TypeScript 5 (strict), monorepo** | One language client+server+tools; types enforce the dependency rules; instant iteration. Disadvantage: GC pressure — mitigated with object pooling, SoA typed arrays, zero-allocation hot loops. Rust/WASM kept as a **documented extension point** for the sim core if profiling ever demands it (interface already isolates it). |
| Graphics API | WebGPU/WGSL · WebGL2 · dual backend from day 1 | **WebGPU primary; WebGL2 fallback = phase-gated backlog (not v1)** | WebGPU: explicit resource model, baked pipelines, compute shaders (skinning/particles/culling), WGSL. Status is production-grade in Chrome/Edge/Safari 26/Firefox-Win [1](https://playfox.org/news/webgpu-practice/)[3](https://bybowu.com/news/webgpu-in-production-2026-playbook/). Disadvantage: partial Firefox-Linux/Android support → startup capability check with a clear "browser not supported" screen + quality presets. A thin RHI layer keeps a GL backend *possible later*; dual shader authoring now would cost more than it returns. |
| Math library | gl-matrix · custom | **Custom `engine/math`** (vec3/quat/mat4/aabb/plane, SoA layout, no hidden allocations) with property tests cross-checked against gl-matrix in dev tests only | Determinism control, cache-friendly, zero-dep. Disadvantage: well-trodden code we must get exactly right — mitigated by exhaustive tests against the mature library as oracle. |
| Physics | Rapier3D (Apache-2.0) [8](https://hysenlabs.com/projects/dimforge-rapier) · cannon-es · Havok-WASM · custom | **Custom basketball-focused physics core** (`engine/phys` + `packages/sim`) | The game needs ~6 dynamic bodies (ball, 2 hands, net) against analytic primitives: floor plane, court box, **rim torus**, backboard box, pole cylinder, verlet net. General engines lack torus/net shapes and force us to fight their solver for game-feel; determinism and tuning are ours. Rapier documented as evaluated-and-rejected with an explicit **revisit trigger** (if rim-contact stability fails acceptance). Disadvantage: real engineering effort — mitigated by tiny shape set and golden-trajectory tests. |
| Animation | ozz-animation port · Maya-authored clips only · custom runtime | **Custom animation runtime** (`engine/anim`): clip sampling, 1D blend trees, layer masks, crossfade, additive lean, 2-bone IK, foot IK, look-at, animation events; GPU skinning (4 influences) | Full control of game-feel (dribble-synced ball, crossovers); glTF clips are the data. Disadvantage: blending math must be correct — tested with pose-continuity tests. |
| Asset format | glTF 2.0 (GLB) · USDZ · FBX · OBJ | **GLB canonical + meshopt compression + PNG/WebP textures** (KTX2 deferred) | glTF is the interoperable standard with skins/anims; meshopt decoder is a tiny MIT runtime; FBX only ever touched offline via conversion. Disadvantage: our runtime parser is custom (2–3k LOC) — validated against Khronos sample assets. |
| Offline asset tooling | Blender scripting (absent) · gltf-transform · assimp | **gltf-transform CLI (MIT) driven by Node scripts** | Runs on plain Node; handles prune/weld/join/meshopt/quantize/texture resize. No Blender dependency matches the environment audit. |
| Audio | Web Audio custom · howler.js | **Custom `engine/audio` on Web Audio** (device unlock, buses, panner spatialization, buffer pools) | Buses/mixing and 3D positioning are ~600 LOC and engine-owned; howler rejected (thin wrapper, we need RTPC + buses). Disadvantage: autoplay policy — handled with first-gesture unlock. |
| Networking | ws · uWebSockets · Socket.IO · raw TCP | **`ws` (MIT) over the game's own Node HTTP server** | One origin for client+WS (preview-friendly), binary frames, no socket.io abstraction overhead. uWebSockets documented as evaluated (perf) but unnecessary for ≤ 4 players/room. |
| Persistence | better-sqlite3 · JSON file store · Mongo/Postgres | **better-sqlite3 (MIT)** (Node 20 lacks `node:sqlite` — verified) | Synchronous, zero-admin, single-file DB; WAL mode; trivial to reset in dev. |
| Build / test | Vite · esbuild · tsup; Vitest · Playwright · mocha | **npm workspaces + esbuild + Vitest + Playwright + ESLint/Prettier/tsc** | esbuild gives fast ESM bundling we fully control (no dev-server framework to fight the preview proxy); Vitest for unit/property/golden tests; Playwright for real-browser E2E (its Chromium is downloaded in Phase 1 — that stage installs dependencies by design). |
| UI layer | DOM/CSS overlay · in-world canvas · engine quads | **DOM/CSS overlay + custom design system** | Accessibility, text rendering, and layout are free; HUD binds to engine event bus. Disadvantage: DOM perf — HUD updates are throttled/event-driven, never per-frame style writes. |
| Fonts/icons | Google Fonts CDN (blocked) · bundled OFL fonts · icon fonts | **Bundled OFL fonts + inline SVG icons** | License-clean (OFL), zero network at runtime. |

### A.3 Decisions with compatibility implications

- **WebGPU-only v1** means: Chrome/Edge ≥113, Safari ≥26 (macOS/iOS), Firefox ≥141 Windows / ≥147 macOS-Silicon are supported; Firefox-Linux, Android WebView, and older iPhones are **not**, and the game says so honestly at startup [1](https://playfox.org/news/webgpu-practice/). If the Phase 1 preview-iframe spike fails, the fallback plan (documented now) is WebGL2 backend for a minimal subset (forward pass, shadow map) — a bounded 2–3 week insertion, not a redesign.
- **Determinism strategy:** the sim uses only IEEE-754 double arithmetic with **quantized inputs** (intent packets with 16-bit fixed-point axes) and a seeded xoshiro128** PRNG; transcendental use is confined to trajectory construction where ±1 ulp differences are absorbed by reconciliation. Server is the arbiter; replays hash-match in CI. A fixed-point scalar path for ball flight is pre-designed as a switchable option.
- **Node 20 LTS** is the server floor; no experimental flags; all features used are stable.


---

## B. Complete architecture

### B.1 Layer diagram & dependency rules

```
┌────────────────────────────────────────────────────────────────────────┐
│  packages/client                    packages/server                    │
│  game modes · gameplay actors · AI  rooms · matchmaking · validation   │
│  cameras · VFX · UI binding         persistence (SQLite) · REST/WS     │
│  progression · input mappings       server tick loop (30 Hz)           │
│        │                                   │                           │
│        └────────────► packages/sim ◄───────┘   (SHARED, ISOMORPHIC)     │
│            deterministic basketball sim: ball flight, rim/backboard    │
│            contact, possession FSM, shoot model, rules, quantization   │
├────────────────────────────────────────────────────────────────────────┤
│  packages/engine  (project-owned; never imports game/ or server/)      │
│   core      loop · time · fixed-step scheduler · events · ECS ·        │
│             config · logging · RNG(xoshiro128**) · pools · stats       │
│   math      vec3/quat/mat4/aabb/plane/ray · fixed-point helpers        │
│   render    RHI(WebGPU) · pipelines · scene graph · culling · PBR      │
│             materials · lights · shadow map · post (FXAA/bloom/grade)  │
│             camera rig · debug primitives · particle submission       │
│   assets    GLB parser · meshopt decode · texture cache · shader cache │
│             manifest + async loaders + missing-asset policy            │
│   anim      clip sampler · pose buffers · blend trees · layers · IK    │
│             (2-bone, foot, look-at) · animation events · GPU skinning  │
│   phys      broadphase · analytic narrowphase (sphere/capsule/plane/   │
│             box/torus/cylinder) · impulse solver · kinematic controller │
│             verlet net cloth · raycasts                                │
│   audio     device+unlock · buses (master/music/sfx/amb/UI) ·          │
│             positional panners · buffer pools · RTPC                   │
│   input     keyboard/mouse/gamepad/touch · action mapping · buffering  │
│   net       transport(ws) · binary codec · snapshot store ·            │
│             prediction/reconciliation · interpolation buffer           │
│   platform  DOM glue · storage adapters · capability detect · presets  │
├────────────────────────────────────────────────────────────────────────┤
│  Platform APIs:  WebGPU · WebAudio · DOM · Gamepad   Node: http ·      │
│  ws (upgrade) · better-sqlite3 · fs          Browser-only code is      │
│  quarantined in client/ + platform/ — sim/ and engine core stay pure.  │
└────────────────────────────────────────────────────────────────────────┘
```

**Dependency rules (enforced by ESLint import-boundary rules + CI check):**
1. `sim/` imports only `engine/math` and `engine/core` — it must run identically in browser and Node (pure TS, no DOM, no Node APIs).
2. `engine/*` never imports from `client/`, `server/`, or `sim/`. Engine is game-agnostic.
3. `client/` and `server/` never import each other. They share `sim/` only.
4. No cycles anywhere; each engine subsystem publishes a typed facade in its `index.ts` — internal structure is private.

### B.2 ECS and scene model

- **ECS:** sparse-set storage; entity = 32-bit id + generation; components as SoA typed arrays or pooled class refs for heavy data (renderable, rigid body, animator, light, audio emitter). Systems are plain functions scheduled per phase — no system-to-system calls, only data + events. Chosen over OOP scene graphs because basketball state (possession, meters, cooldowns) is dense, tabular, and net-replicated.
- **Scene hierarchy:** a slim transform graph exists only where needed (character rig, hoop assemblies, hand sockets); world transforms use dirty-flag propagation. Gameplay logic reads ECS state; renderables attach via a `LinkedNode` component.

### B.3 Frame pipeline (client)

```
requestAnimationFrame
 ├─ 1 INPUT     sample devices → action intents → quantize → buffer (also queued to net)
 ├─ 2 SIM       fixed-step accumulator @120 Hz: run sim/ systems for predicted entities
 │              (own player, held/loose ball) using last acked snapshot + pending inputs
 ├─ 3 ANIM      evaluate blend trees/IK at render rate with interpolation α between sim steps
 ├─ 4 RENDER    visibility → build GPU frame → submit → post
 ├─ 5 NET       every tick boundary: send input packets; on snapshot: stash, reconcile
 │              predicted state (resimulate pending inputs), update interp buffers
 └─ 6 AUDIO     event-driven; positional params update
```

- **Fixed-step:** sim at 120 Hz (8.33 ms), render decoupled; server ticks at 30 Hz (3 sim steps per tick snapshot... exact ratios tuned in P3/P5).
- **GC discipline:** per-frame allocations forbidden in sim/render hot paths; pools pre-warmed; stats overlay reports `performance.memory` + frame timings.

### B.4 Inter-system communication

| Path | Mechanism |
|---|---|
| Input → sim | quantized intent structs in a ring buffer (deterministic replay source of truth) |
| Sim → anim/gameplay | typed event bus (`ball.released`, `possession.changed`, `score.made`) |
| Sim/render | interpolation snapshots (prev/curr pose per entity) |
| Engine → UI | event bus → throttled DOM bindings (HUD, menus) |
| Engine → audio | event bus → one-shot/spatial triggers with priority + voice limit |
| Net ↔ sim | snapshot store + reconciliation (client) / tick loop (server) |

### B.5 Determinism & debugging infrastructure

- Seeded PRNG (xoshiro128**) everywhere; no `Math.random()` in game logic (ESLint-banned).
- **Replay system:** every match records seed + all input packets → bit-exact replay; replay hash is the P8 desync test.
- Debug tools: transform gizmos, collider wireframes (rim torus, capsules), trajectory predictor overlay, shot-meter debug, netcode HUD (RTT, jitter, prediction error, snapshot age), fake-latency/loss injection toggle (dev), screenshot capture, perf marks (User Timing API).

---

## C. Detailed project structure (to be created — NOT created now)

```
dunk-dynasty/
├─ package.json                 npm workspaces: engine, sim, client, server, tools
├─ tsconfig.base.json           strict shared compiler options
├─ eslint.config.mjs            incl. import-boundary rules (dependency law above)
├─ docs/                        ← planning doc lives here already
│   ├─ MASTER_PLAN.md           this document (living; decisions logged)
│   ├─ phase-reports/Phase{0..8}.md   completion reports w/ evidence
│   ├─ SPEC_GAMEPLAY.md         rules & tuning constants (P4)
│   ├─ SPEC_NETCODE.md          protocol & replication (P5)
│   ├─ ASSET_INVENTORY.md       every asset: source, license, SHA, QC result
│   ├─ ASSET_LICENSES.md        attribution bundle (bundled into game too)
│   └─ QA/                      test matrices, audit checklists, perf reports
├─ .skills/                     (Stage 0, post-approval) skill folders, each:
│   └─ <name>/SKILL.md          purpose · sources · commands · guardrails · phase map
├─ .github-resources/           (Stage 0) pinned clones (SHA recorded) — dev-only,
│   └─ ...                      never bundled into production build
├─ assets-src/                  raw source art (models, PSD-ish, fonts, audio)
│   ├─ characters/  courts/  ball/  audio/  fonts/  textures/
├─ assets/                      processed runtime assets (GLB+meshopt, WebP, OGG/MP3)
│   └─ manifest.json            hashes + sizes + loader hints (generated)
├─ packages/
│   ├─ engine/
│   │   └─ src/{core,math,render,assets,anim,phys,audio,input,net,platform,debug}/
│   │       each: index.ts (public facade) + internals + *.test.ts co-located
│   ├─ sim/                     deterministic basketball sim (shared client+server)
│   │   └─ src/{ball,contact,possession,shoot,steal,block,rules,quant,replay}/
│   ├─ client/
│   │   └─ src/{main,gameplay,ai,cameras,vfx,ui,progression,modes}/
│   │       ui/{design-system,hud,menus,widgets}/
│   ├─ server/
│   │   └─ src/{http,ws,rooms,matchmaking,validation,persistence,cfg}/
│   └─ tools/
│       └─ src/{asset-pipeline,manifest-gen,replay-viewer,perf-harness,net-sim}/
├─ tests/
│   ├─ unit/  property/  golden-physics/  golden-replays/  net-sim/  e2e/
├─ scripts/
│   ├─ build.mjs  ci.mjs  dev-server.mjs  fetch-assets.mjs (Stage 0+)
│   └─ verify-licenses.mjs
└─ public/                      favicon, PWA bits, capability-screen assets
```

**Directory responsibilities (highlights):** `engine/` is reusable, game-agnostic runtime code with zero basketball knowledge; `sim/` is the game's deterministic heart and the multiplayer correctness contract; `client/` contains everything user-facing; `server/` is authority + matchmaking + storage; `tools/` is the asset/verification pipeline that keeps `assets/` reproducible from `assets-src/`; `.github-resources/` is developer reference material only and is excluded from production bundles.


---

## D. Gameplay specification

### D.1 Modes & rules

**D.1.1 — 1v1 Attacker–Defender ("Court Kings", flagship)**
Half-court possession basketball. First to **11 points** wins (2 pts inside the arc, 3 pts behind it; match timer cap 3:00 — leader at cap wins; tie → sudden-death possession). Roles:
- **Attacker:** dribble/move/crossover/fake/step-back/shoot/layup/dunk within a **15 s shot clock** (clock shown as shrinking ring). Score → roles swap, ball to opponent at the top.
- **Defender:** lateral tracking, steal attempts, contest, block. Outcomes: made basket → attacker scores & roles swap; defensive rebound (missed ball caught) → **turnover, roles swap** (arcade reward for defense); steal → immediate roles swap; shot-clock violation or out-of-bounds → turnover, roles swap.
- After each possession: 1.5 s result beat (slow-mo on made basket / dunk), then reset.

**D.1.2 — 1v1 Shooting Race ("Fire Drill")** — 60 s. 5 fixed racks/spots around the arc (spot value 1/2/3 pts per make); a "heat spot" rotates every 10 s (+1). Streak multiplier ×1→×2→×3 (resets on miss). Ball auto-returns to a rack near the shooter (arcade retrieval — no rebounding). Opponent score updates live (2 Hz ticker + on-make flash). Tie at buzzer → golden-ball sudden death (first make wins).

**D.1.3 — Practice ("The Lab")** — free half-court; toggleable AI sparring partner; shot-timing coach overlay (release-quality graph + made/missed heat map by court zone); dribble/ball-handling drills with guided prompts; block/steal timing trainer against a scripted offense machine.

**D.1.4 — AI Match** — flagship rules vs. AI at Rookie/Pro/All-Star/Legend.

**D.1.5 — Progression & competitive shell** (architecture-supported from P1, built P6): XP (points, wins, steals, blocks) → levels unlock kits/courts/balls; ELO rating per ranked queue; match history; private rooms by 6-char code; rematches; cosmetics equip screen.

### D.2 Controls (keyboard/mouse, gamepad, touch)

| Action | Keyboard/Mouse | Gamepad | Touch |
|---|---|---|---|
| Move | WASD | LS | virtual stick |
| Sprint | Shift | RT | stick edge-push |
| Shoot (hold→release at timing peak) | Hold LMB | X/A (hold) | SHOOT btn (hold) |
| Pump fake | release shoot < 180 ms | same | same |
| Crossover L/R (dribbling) | Q / E | flick LS then tap LT/LB | flick stick L/R |
| Step-back | S-tap during shot charge | LS-back tap | gesture |
| Steal (defender) | LMB tap | X/A tap | STEAL btn |
| Block/Jump (defender) | RMB | B/O | BLOCK btn |
| Turbo burst (2.5 s cooldown) | Space | RT double | TURBO btn |

Input buffering (120 ms) + edge-triggered actions so late inputs still register — responsiveness is a spec, tested in P3 (input-to-photon < 100 ms measured).

### D.3 Core models (no arbitrary success rolls)

**Shooting model.** Hold-to-shoot raises a **release meter** through an ideal window; release quality `q ∈ [0,1]` = proximity to window center. The meter's ideal window width shrinks with distance, movement speed, jump state, and contest. `q` plus context (distance, angle, pressure, fatigue) produces a **launch-vector error**: aim jitter (degrees) and arc/power deviation, biased by the last movement direction. The resulting ball is then **fully physically simulated** — makes, rim-rolls, bricks, backboard bank shots all *emerge* from trajectory vs. rim/backboard contact. A seeded micro-jitter (documented, replayable) prevents pixel-perfect repetition; there is no "dice roll for success".

**Steal model.** Defender steal attempt lands only if: distance to ball ≤ 1.1 m, facing within 60°, and the ball is inside an **exposure window**: dribble high-point (0.12 s), crossover low-point (0.10 s), shot windup (0.15 s), post-layup landing (0.20 s). Success → possession swap. Failure → 0.6 s recovery stumble (attacker blow-by window). Attempt rate-limited (0.8 s cooldown). Quality = timing precision; sloppy spam is mechanically punished.

**Block model.** Defender jump has a reach sphere (hand pos + 0.35 m). A clean block requires hand-sphere ∩ ball within 0.12 s after release while ball is below the defender's apex; otherwise it grades down to **contest** (weakens `q`, widens meter error). Jump has realistic commitment (can't redirect mid-air), so fakes bait blocks.

**Possession FSM.** `LOOSE → HELD(attacker) → SHOT_FLIGHT → (MADE|REBOUND|OUT) → DEAD → HELD(next)` — every transition validated server-side; ball never "sticks": HELD attaches ball to a hand socket with procedural dribble bounce (ball actually leaves/returns to the hand each bounce, so steals interact with a real ball position).

**Contextual dunks/layups.** If attacker is within 2.5 m, moving toward hoop, and defender is not planted in front (no contact block), a shoot input becomes a **layup**; within 1.8 m with sprint + defender beaten by ≥ 1 m → **dunk** (two-hand tomahawk anim, rim shockwave VFX, camera punch). Dunks are blockable only by pre-jump timing.

### D.4 AI architecture

- **Perception** (budgeted, tick-based): ball pos/vel, opponent pos/vel/facing, shot-meter charge state, stamina, cooldowns.
- **Decision layer:** utility scoring over action set — attack: `{drive, stepback, crossover, pullup, layup, dunk, pump-fake}`; defense: `{shadow-track, overplay, steal-attempt, contest-jump, retreat-recover}`. Utility weights use context (openness = defender distance/angle, shot-value by zone, energy, score/time pressure).
- **Execution layer:** behavior-tree sequencing with **reaction delay + execution noise per difficulty** (Rookie 300 ms/±35 %, Pro 180 ms/±20 %, All-Star 110 ms/±10 %, Legend 70 ms/±4 %) applied to *when and how precisely* it acts — never to hit probabilities.
- **Opponent memory:** last 3 attacker actions bias defensive tendencies (e.g., repeated step-backs → tighter closeouts; heavy crossover-left → overplay left).
- Difficulty never multiplies accuracy; it changes perception delay, window timing quality, and tactical choice quality.

### D.5 Key gameplay risks & mitigations

| Risk | Mitigation |
|---|---|
| Steal spam degenerates play | cooldown + recovery-stumble + exposure-window-only design; telemetry counter in playtests |
| Blocks too easy/hard | reach/0.12 s clean-window constants in a tuning table; playtest-gated at P4 with target block-rate bands (5–12 % of contested shots) |
| Crossover unreadable | telegraphed wind-up anim + directional ball trajectory + audio cue; camera keeps both actors framed |
| Latency unfairness on steal/block | server lag-compensation (rewind defender RTT/2 for contest checks) + client-side telegraphs |
| Ball-through-hoop detection edge cases | rim-plane-crossing test with torus containment + velocity sanity checks; golden tests for 200+ seeded trajectories incl. rim-rattlers |
| Net simulation destabilizing gameplay | net is **visual-only** (never affects ball outcome); ball→net impulse one-way |

---

## E. Rendering & asset strategy

### E.1 Renderer design (`engine/render`)

- **RHI:** thin WebGPU layer — device/queue, swapchain (canvas-config sized, HDR off, `bgra8unorm`), bind-group cache, pipeline cache (baked at load, never mid-frame), uniform/vertex/index/storage buffers with a frame ring allocator (no per-frame `createBuffer`).
- **Pipeline:** forward pass, MSAA 4× (with FXAA when MSAA disabled by quality preset) → depth pre-pass only if profiling justifies → post: FXAA, vignette+grain (subtle), bloom (bright-pass downsample), ACES-ish tonemap + color-grade LUT. Target ≤ 150 draw calls, ≤ 40 pipelines.
- **Lighting:** 1 key directional (sun/stadium rig) with 2048² PCF shadow map (single cascade, camera-fit), hemisphere ambient + 4 dynamic point lights (arena courts), emissive materials for neon/scoreboards, cheap SH-9 environment tint per court. Reflections: fake floor gloss (screen-space-free "mirror damp" of emissive/neon via a radial gradient term — honest approximation, no RT).
- **Materials:** PBR metallic-roughness, sRGB base/normal/ORM textures, detail-normal for court micro-surface, clearcoat-style rim-light term on characters (2nd fill light trick), ball uses high-frequency normal + roughness variation for visible spin.
- **Culling:** frustum + simple distance culling; entity counts (hundreds) make clustered culling unnecessary — kept simple by design.
- **Particles:** GPU compute-driven sprite pool (score bursts, streak flames, dunk shockwave, dust) + CPU trail for ball ("fire ball" cosmetics).
- **Cameras:** gameplay = broadcast 3/4 side-on framing (both actors readable), damped follow with look-ahead; shot push-in (subtle, 5 % FOV); dunk/score 1.2 s punch + slow-mo; match-intro orbit + banner; victory cam. All transitions ≤ 0.8 s and never steal input (control retained during camera moves).

### E.2 Asset strategy

**Formats:** GLB (geometry, skins, anims, node hierarchy) compressed with meshopt; textures WebP/PNG ≤ 2048² (metallic-roughness packed ORM); audio OGG (music/amb) + MP3/OGG (sfx); fonts WOFF2 (OFL). KTX2/Basis deferred until VRAM profiling demands it.

**Pipeline (`tools/asset-pipeline`):** import → gltf-transform (weld/join/prune/quantize/meshopt-compress) → texture resize/convert → QC gate (scripted checks below) → write `assets/` + update `manifest.json` (hash, size, deps) → attribution appended to `ASSET_LICENSES.md`. Raw sources stay in `assets-src/`.

**QC gate (automated per asset):** triangle budget (player ≤ 30 k, court ≤ 100 k, ball ≤ 5 k, hoop ≤ 15 k); UV set sanity; texture size ≤ 2048; rig = 50+ bones, Mixamo-compatible naming (retarget map table maintained); anim clips ≤ 60 fps, loop flags correct; bounds normalized (player 1.9–2.1 m tall); material count ≤ 4/mesh; no missing textures; license recorded **before** the file is accepted.

**Asset requirements (what we must source, legit sources to investigate in Stage 0 — nothing downloaded yet):**

| Category | Requirement | Candidate sources (license to verify per item) |
|---|---|---|
| Player characters | 2+ rigged humanoid basketball bodies, believable proportions, faces/hair, kit variants for customization | Sketchfab CC-BY/CC0 (rigged player models, must pass tri/rig QC [6](https://sketchfab.com/3d-models/basketball-player-9a1be0ed25f94e9998adee1df3a2d218)); Mixamo characters (free, in-project use OK, no standalone redistribution [4](https://www.licenseorg.com/guide/3d-assets/mixamo)); Quaternius packs (CC0) as kit-clothed bases |
| Animations | idle/walk/run/sprint/dribble/crossover/fake/stepback/jump/land/layup/dunk/steal/block/celebrate | Mixamo library (locomotion/jump/celebration subset [4](https://www.licenseorg.com/guide/3d-assets/mixamo)); basketball-specific clips likely need **procedural layering + hand-authored retarget fixes** — flagged as top risk §J |
| Ball | 1 hero basketball (seams, texture) + 3+ cosmetic variants | Sketchfab CC0/CC-BY; Poly Pizza CC0/Khronos sample assets |
| Courts ×4 | street (dusk), urban neighborhood, indoor arena (crowd), premium night court | Sketchfab CC courts as bases + our lighting/material work; ambientCG/PolyHaven CC0 textures (asphalt, concrete, hardwood, plaster); PolyHaven HDRI for env tint |
| Hoop assembly | rim (torus-accurate!), backboard, net, pole, pads | CC models acceptable; **rim radius must match sim constants** (0.2286 m) — QC-enforced |
| Audio | dribble/bounce, rim clang, swish, sneaker squeaks, crowd loops, whistle, UI ticks, 2 music tracks | freesound.org CC0 filter; Kenney audio (CC0); Sonniss GDC bundles (royalty-free) |
| UI | OFL display+text fonts; icons | e.g. OFL condensed display faces; Lucide-style inline SVG (ISC) |

**Import procedures:** every binary asset enters via the pipeline only (never hand-copied); `manifest.json` is the runtime contract; loaders fail **loudly but gracefully** (missing asset → placeholder magenta mesh + error surface + log), and missing-resource handling is itself tested.


---

## F. GitHub skills & repositories research strategy

### F.1 What "skills" means here

Stage 0 will build **two assets**: (1) curated **skill folders** in `.skills/<name>/SKILL.md` — each a distilled, project-specific playbook (purpose, verified sources, commands, pitfalls, guardrails, phase mapping) written after auditing its sources; and (2) **pinned reference clones** in `.github-resources/<repo>@<sha>` for repos that repay reading (never bundled into production). Every entry records: owner, URL, pinned SHA, license, last-commit date, audit verdict.

### F.2 Coverage matrix

| Discipline | Skill folder | Reference repos/candidates (to verify at acquisition) | Contributes | Phase |
|---|---|---|---|---|
| Engine architecture / game loop | `engine-architecture`, `game-loop-determinism` | *Fixed timestep* patterns (Gaffer on Games articles); `bitECS`-style sparse-set ECS refs (MIT) | loop structure, ECS patterns, frame budgeting | P1 |
| WebGPU rendering | `webgpu-rendering`, `wgsl-shaders` | `webgpu/webgpu-samples` (official), `toji/webgpu-samples-utils` | RHI patterns, pipeline/binding idioms, compute examples | P1, P7 |
| glTF & asset pipeline | `gltf-pipeline`, `meshopt-compression` | `donmccurdy/glTF-Transform` (MIT), `zeux/meshoptimizer` (MIT), `KhronosGroup/glTF-Sample-Assets` | offline optimization, runtime decoder, conformance test data | P1 (loader), P2 |
| Physics | `basketball-physics`, `contact-solver-math` | `erincatto/box2d` (MIT, solver reading), `dimforge/rapier` (Apache-2.0, fallback candidate [8](https://hysenlabs.com/projects/dimforge-rapier)) | impulse solver math, restitution/friction patterns, escape-hatch | P3 |
| Animation & IK | `animation-runtime`, `ik-procedural` | `guillaumeblanc/ozz-animation` (MIT, blending/IK math reference) | blend-tree math, two-bone IK, skinning correctness | P2, P3 |
| Gameplay / basketball design | `basketball-game-feel`, `ai-utility-behavior` | design-decomposition study of arcade 1v1 basketball (own spec docs); BT/utility refs (e.g. `behavior-tree` libs as reading only) | possession/steal/block tuning, AI utilities | P4 |
| Multiplayer / netcode | `netcode-authoritative`, `binary-protocols` | `websockets/ws` (MIT), `uNetworking/uWebSockets` (Apache-2.0, evaluated), Gaffer on Games networked-physics series | transport, prediction/reconciliation, lag comp, protocol design | P5 |
| UI/UX | `game-ui-design-system` | design-token + HUD patterns (own design system, MDN refs); no UI framework dependency | tokens, motion spec, accessibility checklist | P1 (HUD stub), P6 |
| Audio | `audio-mixing-webaudio` | Web Audio API docs/patterns; `goldfire/howler.js` (MIT, reading only for unlock/pool patterns) | buses, spatialization, voice management | P1 (device), P6 |
| QA / testing | `qa-vitest-playwright`, `visual-regression` | `vitest-dev/vitest` (MIT), `microsoft/playwright` (Apache-2.0), `playwright-community` helpers | test infra, E2E, screenshot workflows | P1→P8 |
| Performance | `perf-profiling-web` | Chrome DevTools perf docs, `mrdoob/stats.js` (MIT, HUD idea) | budgets, flamegraph workflow, GC hunting | P3→P7 |
| Production/security | `release-readiness` | `evanw/esbuild` (MIT) release flags, OWASP WS checklist | minification, source maps, rate limiting, validation audit | P5, P8 |

### F.3 Evaluation rubric (per repo/skill, before anything is cloned)

license (permissive + compatible) → maintenance (commit < 24 months, issues triaged) → docs quality → test coverage of the upstream repo → supply-chain safety (no postinstall scripts, no telemetry, dependency tree inspected) → **actual applicability** (does it remove ≥ 1 day of work or teach ≥ 1 reusable technique?). Redundant/abandoned/unsafe candidates are recorded as **excluded with reasons** in `docs/SKILL_INVENTORY.md`. Skills whose sources prove irrelevant are deleted, not kept for volume.

---

## G. Multiplayer architecture

### G.1 Model

**Authoritative dedicated server simulation** on Node (the same `packages/sim` the client runs), clients as thin authorities over *their own intent* only.

```
CLIENT A ──input intents @60Hz──►┐
                                 │  ROOM (server tick 30Hz)
                                 │  sim/s runs full match: possession FSM,
                                 │  ball physics, steal/block adjudication,
                                 │  scoring, shot clock, timers
CLIENT B ──input intents @60Hz──►┘
        ◄──snapshots @30Hz (delta, quantized)── both clients
```

- **Client-side prediction:** own player + owned ball predicted at 120 Hz locally; server snapshots reconcile (ack last processed input, replay pending inputs on mismatch, snap ball camera-side if error > threshold).
- **Remote entities:** interpolate 100 ms behind for jitter-free motion (tunable per latency).
- **Lag compensation:** steal/block/contest checks rewind defender state by RTT/2 (bounded 250 ms) so what the defender *saw* is what the server judges.
- **Deterministic micro-events** (rim rolls, deflects) are server-computed and event-broadcast; client's local prediction of ball flight is reconciled, never authoritative for outcomes.

### G.2 Protocol

- Handshake/lobby: **binary** (P5 implementation; the JSON plan was superseded — one codec for
  everything): `HELLO{ver,mode,code,difficulty,name}` → `WELCOME{seat,token16,seed,target,capS,mode,code}` → `GO`; `RECONNECT{token16}` (no HELLO — that would re-queue); `DISCONNECT{reason}`.
- In-match: binary little-endian frames ≤1400 B — `INPUT{seq u32, clientTick u16, axes 2×i16 @1e-3, flags u8}` = 11 B; `SNAPSHOT{tick u32, ackSeq u32, flags u8, mask u16, bodyLen u16, body chunks, [baseTick u32 when delta], [extLen+ext], [hashLen+serverHash]}` over the bit-exact DDSN blob (~537 B; deltas ship only changed 64 B chunks, MAX_CHUNKS 16, baseline every 60 snapshots / 2 s + on reconnect + on size change). **Deltas name their base tick** — a client patches against the right base under jitter reordering or drops the frame (never corrupts). The server's own `game.hash()` piggybacks EVERY snapshot: per-frame convergence is client-assertable (net-sim + e2e assert it; hashMiss === 0).
- Rate limiting (implemented): ≤1400 B (oversized → kick), ≤400 frames/s per socket, INPUT ≤300/s per seat, steal/block edges ≤3/s (beyond cap the flag is stripped), origin allowlist (preview/localhost/`DD_NET_ALLOW_ORIGIN`), violations → kick at 8 within 5 s. Position-plausibility checks are unnecessary at this layer (clients never assert positions — they send 11 B intent), but action caps are in. **Scores/results come only from server sim; clients cannot report outcomes (negative-tested).**

### G.3 Matchmaking, rooms, persistence

- In-process queue with rating bins (ELO band ±150 expands over 5 s) → room spawn; private rooms via 6-char codes (shareable URL); rejoin window 30 s with session token + snapshot resend on reconnect; abandoned match → forfeit (counted in profile).
- Persistence (better-sqlite3, WAL): `profiles(id, name, xp, level, elo, cosmetics_json, settings_json)`, `matches(id, mode, players, score, duration, events_json, created_at)`. Practice/AI progression mirrors to localStorage when offline.

### G.4 Local development vs. deployed multiplayer — explicit distinction

| | Dev (shipped by this project) | Production (deployment task) |
|---|---|---|
| Server | `node packages/server` on one origin (static + WS) | Same image behind a host (e.g. Fly.io/Render) w/ TLS |
| Clients | 2+ browser tabs / 2 machines on the preview URL | Real internet clients |
| Matchmaking | In-process queue | Same code; state moved to shared store if multi-instance |
| Claim | "Local authoritative multiplayer — tested with two independent clients" | **Only claimed if actually deployed & load-tested** (P5/P8 documents, never asserted prematurely) |

**Testing (implemented, `npm run net:sim`):** `tools/net-sim` runs two headless Node clients (the REAL isomorphic NetClient + sim stack) against the REAL dist/server through per-direction latency (30/80/150 ms ±20) and loss (0/2/5 % — snapshot stream only; control frames ride TCP) shims; asserts per-frame convergence via the server-hash piggyback (100 % per cell), drift ≤ RTT/2 input backlog, full match per cell, zero violations; `--reconnect` hard-cuts a client mid-match and asserts token rejoin (baseline, resumed stream, match completes); `--soak 1800` runs 30 minutes of consecutive two-client matches with a mid-soak reconnect probe. Auto-pilot (D-25) drives intent through the real input path. G.4 e2e: two INDEPENDENT browser contexts complete a full match on the live server (`tests/e2e/net.spec.ts`). Results: `logs/p5-netmatrix.json`.


---

## H. Eight-phase execution plan

**Stage-0 corrections applied (per authorization, logged as D-11…D-16 in TECHNICAL_DECISIONS):**
Phase 1 is scope-bounded to foundations + interfaces (no production animation runtime, no advanced
physics, no basketball sim, no production networking, no full post chain in P1 — those follow in
P2–P5 through the typed facades staged in P1). All performance budgets (60 FPS, CPU ms, draw calls,
server tick) are PROVISIONAL until measured on an identified device and recorded — never fabricated
(D-12). Determinism, sim rates and netcode constraints are experiment-validated in P3–P5 rather
than locked in prematurely (D-13). Rules/tuning constants are playtest-adjustable (D-8). Physics
fallback (Rapier) and every specialist library option remain documented with explicit revisit
triggers (D-04, D-15). Character quality, animation compatibility, visual quality and gameplay feel
are formal gated risks (G2 bake-off, weekly tuning checkpoints). Phase acceptance requires verified
implementation + embedded evidence — build success alone proves nothing (D-16).

**The authoritative gate-level plan lives in `docs/PHASE_PLAN.md`.** Summary ladder:

| Phase | Core objective | Hard gate |
|---|---|---|
| Stage 0 | Skills, repos, asset research, docs | ✅ Completed 2026-11-21 (`docs/STAGE0_REPORT.md`) |
| P1 — Engine core (bounded) | Toolchain, core/math/ECS, WebGPU forward pass, GLB v1, input, audio-min, capability screen, dev-server spike, E2E smoke, diagnostics | **G1:** WebGPU verified in preview iframe + user browser, else documented fallback executed |
| P2 — World & assets | Asset pipeline + QC/license gates, GLB v2 (skins/anims), courts, hoop, characters | **G2:** character bake-off + bench-scene visual sign-off |
| P3 — Controls/anim/physics | Character controller, procedural ball handling, ball physics (rim/backboard/net), blend trees/IK, `packages/sim` born, golden suites | Feel + physics approved by you (hands-on sandbox) |
| P4 — Core gameplay | 1v1 attacker–defender loop, rules, AI ×4, HUD, vertical slice | Slice playtest approved — fun solo before multiplayer |
| P5 — Multiplayer & modes | Authoritative server, prediction/reconciliation, matchmaking, Shooting Race, Practice | 2-client matches + net-sim matrix + validation negatives |
| P6 — UI/progression/audio | Menus, customization, XP/ELO/history, settings, full audio mix | UI walkthrough (zero dead controls) + persistence tests |
| P7 — Polish/optimization | Visuals, VFX, content expansion, measured performance | Quality + budget gates on recorded evidence |
| P8 — Final QA/audit | Audit matrices, packaging, deployment guide, honest claim matrix | Final report accepted; gaps listed & owned, never dropped |

## I. Quality assurance strategy

Authoritative detailed strategy: **`docs/QA_STRATEGY.md`** (evidence rules, physics/netcode/perf protocols, phase-gate checklists, honest-reporting contract).

**Continuous, not end-loaded.** Every phase owns its tests; `npm run ci` (lint → typecheck → unit → property → golden → build) runs before any phase report.

| Layer | What | Tooling | Gate |
|---|---|---|---|
| Unit | math, codec, rules FSM, progression, persistence | Vitest | every commit |
| Property | trajectories in-bounds, no tunneling, energy sanity, quat normalization, input quantization round-trips | Vitest + fast-check-style generators | P3→ |
| Golden | seeded physics trajectories + full-match replay hashes (bit-exact determinism) | custom replay harness | P3→ |
| Integration | asset pipeline idempotency, manifest integrity, missing-asset handling, server room lifecycle | Vitest + scripts | P2→ |
| Net-sim | latency/loss/jitter matrix, reconciliation, reconnect, cheat-rejection | `tools/net-sim` (headless isomorphic clients) | P5→ |
| E2E | boot → menu → practice → AI match → result; 2-client multiplayer flow | Playwright (Chromium installed in P1) | P1 smoke → P6 full flows |
| Visual | bench-scene screenshot baselines + diff thresholds | Playwright screenshots | P2→ |
| Perf | frame CPU/GPU budgets, server tick budget, GC-stall monitor, memory soak | stats overlay + User Timing + perf scripts | P3→ |
| Manual | game feel, art direction, "fun" bands (block rate, steal rate, shot-Q distribution), control responsiveness, 2-client sessions | playtest protocol per phase, notes in phase reports | every phase |

**Meaningful acceptance criteria** (no arbitrary thresholds): physics is judged by golden-suite stability + observed believability, not fps alone; multiplayer by reconciliation convergence + measured input-latency feel; UI by "every control performs its advertised function" checklist; visuals by your approval of bench/slice scenes against the art direction. Each phase report records evidence (logs, screenshots, test output, measurements) — fabricated results are impossible by construction: reports embed raw test-runner output.

---

## J. Risk & feasibility assessment

| # | Risk | L×I | Mitigation |
|---|---|---|---|
| R1 | WebGPU unavailable/blocked in preview iframe or older user browsers | M×H | Phase 1 spike decides immediately; documented fallback: minimal WebGL2 backend subset (bounded 2–3 wk); capability screen otherwise; scope statement lists supported browsers [1](https://playfox.org/news/webgpu-practice/) |
| R2 | **Character asset sourcing** — free rigged basketball players skew ultra-high-poly or toy rigs (verified [6](https://sketchfab.com/3d-models/basketball-player-9a1be0ed25f94e9998adee1df3a2d218)[7](https://sketchfab.com/3d-models/low-poly-basketball-court-f6e9a768da61476a8b73af169be5fa85)) | H×H | Week-1 P2 bake-off of candidates against the QC gate; Mixamo character + custom kit as primary path (license verified [4](https://www.licenseorg.com/guide/3d-assets/mixamo)); CC0 low-poly fallback with material/lighting uplift is the honest floor |
| R3 | Basketball-specific animations (crossover/stepback/dunk) don't exist in free libraries | H×M | Design already decouples ball handling from skeletal clips (procedural dribble/crossover layers); Mixamo locomotion/jump base [4](https://www.licenseorg.com/guide/3d-assets/mixamo) + hand-tuned retarget fixes; time reserved in P3 |
| R4 | Cross-environment float determinism drifts | M×M | Server-authoritative outcomes + reconciliation by design; quantized inputs; replay-hash CI in Node; fixed-point ball path pre-designed |
| R5 | Netcode feel under real latency (steal/block fairness) | M×H | Lag compensation + telegraphs (§G.1); net-sim matrix gates P5; generous-but-punishable windows |
| R6 | Single-engineer scope burn (8 phases is large) | M×H | Vertical slice at P4 = playable product early; explicit cut-line list (spectator, replay sharing, ranked seasons → post-v1); phase gates stop compounding bugs |
| R7 | Physics edge cases (rim jitter, ball clipping, possession races) | M×M | Analytic shapes + golden fuzz suites; possession FSM single-owner transitions; soak tests |
| R8 | Sandbox constraints (no GPU/browser/ffmpeg/blender; 1.9 GiB RAM) | H×M | Already audited §2 — architecture chosen around it; heavy asset ops avoided; Playwright Chromium is the only sizable install (P1) |
| R9 | Licensing landmines in sourced assets | M×H | CC0-first policy; per-asset license verification before download (Stage 0 + P2 gate); attribution bundle shipped |
| R10 | Production multiplayer deployment is outside sandbox control | M×L | Explicitly scoped (§G.4): dev multiplayer is delivered and tested; production deployment is a documented guide — never claimed until executed |

---

## K. Final deliverables (definition of "complete")

1. **Game client** — bundled browser app (WebGPU), four courts, characters + customization, three modes (1v1 A/D, Shooting Race, Practice), AI opponents (4 difficulties), full UI/progression/audio.
2. **Multiplayer** — authoritative Node server (rooms, matchmaking, private codes, reconnect, validation, SQLite persistence) tested with two independent clients; deployment guide for production (claim-limited per §G.4).
3. **Custom engine** — the DD Engine source (render/RHI, ECS, animation, physics, audio, input, net, assets) as documented, tested, reusable modules with the dependency law enforced.
4. **Content pipeline** — `assets-src/` → `tools/asset-pipeline` → `assets/` + manifest, QC gate, attribution files.
5. **Tests & evidence** — full suites (unit/property/golden/net-sim/e2e/visual/perf) + phase reports + final audit distinguishing verified vs. incomplete.
6. **Documentation** — this master plan (living), gameplay/netcode specs, skill & asset inventories, architecture docs, deployment instructions.
7. **Ecosystem artifacts** — `.skills/` playbooks + `.github-resources/` pinned references (dev-only, excluded from builds).

---

## 15. Decisions & assumptions log (carried forward into every phase)

| ID | Decision / assumption | Why it matters later |
|---|---|---|
| D1 | Browser-first (client) + Node (server); no native build | All perf targets, testing, and packaging plans derive from this |
| D2 | TypeScript everywhere, monorepo via npm workspaces | Determinism contract lives in shared `packages/sim` |
| D3 | WebGPU-only v1; WebGL2 = gated fallback (A.3) | Phase 1 spike is a hard gate |
| D4 | Custom physics core; Rapier = documented fallback (trigger: rim-contact acceptance failure) | P3 golden tests are the trigger evidence |
| D5 | GLB + meshopt + WebP; KTX2 deferred | P2 pipeline + VRAM profiling |
| D6 | `ws` single-origin HTTP+WS server | Preview compatibility; no CDN anything |
| D7 | better-sqlite3 persistence (Node 20 lacks `node:sqlite` — verified) | P5/P6 |
| D8 | Rules: first-to-11 possession arcade; 15 s shot clock; steal=swap; OOB=turnover | P4 spec baseline; tunable, changes require spec edit |
| D9 | Art direction: premium streetball ("dusk courts, warm key light, neon accents, broadcast cameras") | P2/P7 visual approvals reference this |
| D10 | CC0-first asset policy; Mixamo content incorporated-in-project only (never redistributed standalone) [4](https://www.licenseorg.com/guide/3d-assets/mixamo) | Stage 0 + P2 licensing gates |
| D11 | Phase 1 scope-bounded to foundations + interfaces (Stage-0 correction) | Prevents P1 engine bloat; staged facades keep later phases redesign-free |
| D12 | All performance budgets PROVISIONAL until measured on identified device; benchmarks never fabricated | Every perf claim in phase reports carries its run output |
| D13 | Determinism/sim-rate/netcode constraints validated experimentally (P3–P5) before lock-in | Golden suites + net-sim decide; evidence can change the constraint |
| D14 | Character quality, animation compatibility, feel = formal gated risks (G2 bake-off, tuning checkpoints) | R2/R3 mitigations are gates, not hopes |
| D15 | Bounded specialist libs preferred (esbuild, ws, better-sqlite3, gltf-transform, meshopt, Vitest, Playwright); runtime stays project-owned | "Custom" = no engine framework, not no libraries |
| D16 | Phase acceptance = verified implementation + embedded evidence + claim matrix (VERIFIED/PARTIAL/NOT-VERIFIED) | Enforced via docs/QA_STRATEGY.md contract |
| A1 | Rendering happens in the user's browser; sandbox has no GPU/browsers | Automated visual QA is limited; user preview approval is a formal gate |
| A2 | Preview iframe permits same-origin WS upgrade + WebGPU | Verified by Phase 1 spikes; fallback pre-planned |
| A3 | Target browsers: Chrome/Edge ≥113, Safari ≥26, Firefox ≥141(Win)/147(macOS-AS) [1](https://playfox.org/news/webgpu-practice/) | Capability screen lists this honestly |
| A4 | "Online multiplayer" claims limited to what is deployed & tested | Enforced in P5/P8 reports |

---

## 16. Approval gate

**Stage 0 is complete (2026-11-21)** under its authorization: 9 pinned repository clones in
`.github-resources/` (provenance: SHAs, licenses, clone types), 12 evaluated project skills in
`.skills/`, asset research + licensing findings in `docs/ASSET_INVENTORY.md` (no production assets
downloaded, by design), and the documentation set created — MASTER_PLAN (this file, corrected),
ARCHITECTURE, PHASE_PLAN, TECHNICAL_DECISIONS, SKILL_INVENTORY, ASSET_INVENTORY, QA_STRATEGY,
STAGE0_REPORT.

**Current status: Phase 7 — Polish & Optimization — COMPLETE (2026-11-22, `docs/phase-reports/Phase7.md`), awaiting user review/authorization. Phase 8 not authorized.**
Phase 4 (P4 report) and Phase 5 (P5 report) remain COMPLETE and user-authorized. Phase 5
delivered: authoritative rooms + 120 Hz sim + 30 Hz bit-exact DDSN snapshots (server-hash
piggyback), prediction/reconciliation + 100 ms remote interpolation, lag-compensated steal/block,
matchmaking queue + private room codes + disconnect/forfeit/reconnect (30 s token window), server
validation + hardening step 1, Shooting Race + Practice Mode + AI difficulty select,
tools/net-sim matrix ALL GREEN (100 % convergence in all 9 cells), 30-min soak, protocol fuzz,
cheat-rejection negatives, and the G.4 e2e: two independent browser clients completing full
matches on the live server (hashMiss 0, agreeing outcomes, zero protocol violations).
Phase 6 delivered: the full screen stack (splash→menu→modes/matchmaking/customize/profile/
settings→results/rematch) with motion spec + a11y pass, unlock-gated customization feeding the
render theme, progression (XP curve/unlocks/ELO/history) server-persisted in SQLite with an
offline mirror, settings (audio buses, keybind remap with reserved-code enforcement, quality
presets, camera-shake/reduce-motion, 4 colorblind-safe HUD palettes) all live-applied, and the
full audio mix pass (18 procedurally synthesized sounds on engine buses with ducking + panning,
music/ambience loops) — zero dead controls verified by scripted sweep, persistence restart
survival verified by unit + e2e + protocol smoke (D-26/D-27).
Phase 1 (G1) and Phase 2 (G2, cast pick: **UAL mannequin CC0** — user-authorized 2026-11-21) remain
COMPLETE and user-approved. Phase 3 delivered: packages/sim born (ball/contacts/players/possession/
shoot/defense/match/replay at fixed 120 Hz, D-19), golden physics suite (220 seeded scenarios,
hash-stable), replay recorder v1 (config+inputs, hash-identical roundtrip), engine anim runtime
(1D locomotion blend, procedural arm-IK to the real ball, derived footfalls + foot locking),
engine/phys facade (`PhysicsWorld.step/raycast` + VerletNet visual-only net), interactive sandbox
(dribble/crossover/fake/step-back/shot-meter/steal/block vs real ball state), input→photon measured,
GC-free tick path verified, 10-min soak clean. CI fully green (148 unit + 15 E2E + lint/typecheck×5/
build). Phase 4 delivered: the full 1v1 attacker–defender loop on packages/sim (MatchFlow FSM + rules
with shot clock/steals/OOB/beats/check-balls, contextual layups/dunks through real arc solves,
contest as launch perturbation only per D-22, AI with perception-ring reaction delay + noise +
tactics across 4 difficulties — never accuracy fields), game layer (createGame + DDG1 replay,
roundtrip hash-identical), playable browser slice (`/game.html`: menu, HUD v1, top-down render,
human input → 120 Hz sim), Legend 10/10 vs Rookie (seeded), 500-match bot balance run all bands
green with 0 illegal FSM transitions, golden suite v8 (physics recalibrated with evidence:
D-21), CI fully green (159 unit + 19 E2E + lint/typecheck×5/build). Phase 5 NOT started —
blocked on explicit authorization.
