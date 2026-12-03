# PHASE 1 REPORT — Custom Engine Core (DD Engine 0.1.0)

| | |
|---|---|
| **Phase** | 1 — Custom engine core & foundational runtime (scope-bounded per D-11) |
| **Executed** | 2026-11-21 |
| **Scope authority** | `docs/PHASE_PLAN.md` PHASE 1 + Phase-1 authorization |
| **Result** | ✅ COMPLETE — all in-scope items implemented, CI fully green, G1 resolved with documented decision |
| **Live verification** | Dev server running on port 4173 (preview available) |

---

## 1. G1 — WebGPU preview/browser compatibility verification (executed FIRST, as ordered)

**Method:** real probe (`scripts/g1/probe.html`, `probe2.html`) run in Playwright-driven Chromium
(159.0.8154.6, Playwright 1.57) in 10+ flag configurations; results in
`docs/phase-reports/evidence/g1-headless-probe.json` (probe1) and `g1-headless-probe2.json` (final).

**Findings (all evidence-recorded):**
1. Headless Chromium (both headless-shell AND full-Chromium headless) exposes a genuine SwiftShader
   WebGPU adapter+device, but the canvas swapchain kills the GPU instance on first frame
   ("A valid external Instance reference no longer exists") without the right flags.
2. Root cause + fix found via community research (niivue/gggplot PRs): Linux headless canvas
   presentation needs **Vulkan-interop SwiftShader**:
   `--enable-features=Vulkan --use-vulkan=swiftshader --use-angle=swiftshader --enable-unsafe-swiftshader`.
3. With those flags, the **full GPU pipeline renders**: offscreen render target + GPU
   `copyTextureToBuffer` readback returns real pixel data (probe2: mean 50.05 / sd 60.41).
4. Canvas **presentation** (compositor surfacing) is NOT verifiable in headless Linux — canvas
   readbacks stay black while GPU-side data is correct. Known Chromium headless limitation.
5. Adapter acquisition is occasionally flaky in this 2-vCPU container (GPU-process init races) —
   engine retries 3× (400 ms apart), which made it deterministic in practice.

**Decision (per D-03):** **WebGPU primary CONFIRMED; WebGL2 fallback NOT triggered.** The engine
renders through WebGPU everywhere. Automated visual tests use the offscreen+readback path; real
presentation evidence = live preview (server running) + user browsers. Headless CI uses the
G1-verified flags, baked into `playwright.config.ts`.

## 2. Systems implemented (all project-owned; no engine framework used)

| System | Files | Highlights |
|---|---|---|
| **math** | `engine/src/math/index.ts` | vec3/quat/mat4 (column-major, WebGPU Z-01 depth), lookAt/perspective/ortho/invert/TRS, AABB; **property-tested against gl-matrix oracle** (8 suites, incl. Z-01 near→0/far→1 proofs) |
| **core** | `events.ts` `ecs.ts` `rng.ts` `pool.ts` `log.ts` `stats.ts` `loop.ts` `config.ts` | typed EventBus; sparse-set ECS with entity generations + swap-remove queries; xoshiro128** RNG (splitmix32 seeding, state save/restore, distribution-tested); fixed-step loop (accumulator, 120 Hz, spiral clamp, alpha, injectable clock/rAF); leveled logger w/ ring buffer; stats registry; typed config |
| **render** | `shaders.ts` `device.ts` `camera.ts` `material.ts` `light.ts` `scene.ts` `renderer.ts` `debug.ts` | WGSL PBR-lite (hemisphere ambient + directional + spec + **PCF 3×3 shadow** + tonemap+gamma); shadow pipeline (ortho-fit, 2048² depth24plus); MSAA4 forward → resolve; uniform frame-ring allocator (4×64 KB, 256-B alignment, dynamic offsets — zero per-frame allocation); pipeline/bind caches; orbit+follow camera; dirty-flag scene graph; debug line/box/axes/grid pass; **offscreen readback** for automated visual tests |
| **assets** | `glb.ts` `manifest.ts` `procedural.ts` | GLB v1 parser (real Khronos fixtures parse: DamagedHelmet 200k-tri textured + Box); manifest contract (sha256+size+type) with **missing-asset policy** (onMissing → placeholder + log, cached negative); procedural plane/box/sphere/capsule/cylinder builders |
| **input** | `input.ts` | action mapping (kb/mouse/gamepad), 120 ms input buffer (pure, tested), pointer-drag orbit, device polling |
| **audio** | `audio.ts` | AudioContext lifecycle, first-gesture unlock, master bus, decode cache, voice limit, playback |
| **platform** | `capability.ts` `reporter.ts` | capability detection (adapter retries, honest fallback decision); DiagnosticsReporter batching client logs/errors → `POST /api/client-log` → `logs/client-log.jsonl` |
| **facade stubs** | `engine/src/index.ts` | typed interfaces for anim/phys/net (later phases implement without redesign) |
| **server** | `server/src/index.ts` | single-origin static host + **WS heartbeat/RTT spike** + client-log collector + `/health`; path-traversal-safe, 64 KB POST cap |
| **client** | `main.ts` `scene.ts` `hud.ts` `netdiagnostics.ts` | boot pipeline: capability gate → renderer → assets → scene → HUD; engine test scene (imported GLBs + procedural); live diagnostics HUD (2 Hz DOM updates); WS RTT metering; input/camera/audio wiring; `window.__dd` debug/E2E handle |
| **tools** | `copy-fixtures.mjs` `gen-audio-fixture.mjs` `manifest-gen.mjs` | fixture copy (license-noted), WAV generator (real decode target), manifest generator (sha256) |
| **sim** | `sim/src/index.ts` | placeholder pinning workspace structure + isomorphism guards (ESLint-enforced purity) — per scope |

**Dependency law enforced** (ESLint `no-restricted-imports`): sim has zero platform APIs; engine
never imports client/server/sim; client never imports server. Lint: **0 errors / 0 warnings**.

## 3. Asset & fixture integration (real, imported, textured)

- **DamagedHelmet.glb** (© ctxwing, CC-BY 4.0) — 200k-tri textured GLB parsed at runtime
  (JSON+BIN chunks, accessors, materials→texture indirection, embedded JPEG/PNG decode → GPU), rendered on a pedestal with its own base color texture.
- **Box.glb** (© 2017 Cesium, CC-BY 4.0 — license corrected from initial CC0 assumption after README verification) — parsed; its `baseColorFactor` (red) drives the material; floats + spins via per-frame world-matrix updates (proves scene-graph dirty propagation).
- **beep.wav** (generated fixture) — decoded via WebAudio; unlock→play verified by E2E.
- Manifest: 3 files, 3.8 MB, sha256-recorded; loader integrity (size check) tested; **missing-asset
  placeholder path tested** (synthetic 404 → onMissing → cached negative).

## 4. Test results (actual runs)

**Unit (Vitest, Node): 8 files / 44 tests — ALL PASS** (2.17 s):
- math oracle ×8 (mul/lookAt/invert/perspective-Z01/ortho-Z01/quat mul/slerp/transform) — found & fixed a real ortho-Z01 sign bug
- ECS ×7 (generations, recycling, store consistency, query, throw-on-dead)
- loop ×6 (60fps→2 steps, clamp, spike guard, ±1 determinism, pump, 10 s gap)
- RNG ×7 (seed stability, bounds, distribution mean 0.5/sd 0.2887, state restore)
- GLB ×4 (real fixtures + junk/truncation rejection)
- manifest ×5 (missing policy, integrity, JSON fallback)
- input ×4 (mapping, buffer window 120 ms exact)
- capability ×3 (preset logic)

**E2E (Playwright, real Chromium + G1 SwiftShader flags): 6/6 PASS** (13.5 s):
1. engine boots, zero console errors → `data-boot="ok-webgpu"`
2. HUD shows live diagnostics (renderer/fps/draws…)
3. WS connected + **RTT measured (1–2 ms local)**
4. **WebGPU renders real pixels** — offscreen readback `{mean:132.3, sd:89.26}` (non-blank structured image)
5. manifest loaded, zero missing-asset events
6. audio: gesture unlock → decode → `play()` returns true (real AudioBufferSourceNode)

**Static:** typecheck 4/4 configs clean · ESLint 0/0 · build green (`dist/client/app.js`,
`dist/server/index.js`). Full `npm run ci` chain green end-to-end.

**Rendered scene evidence:** `docs/phase-reports/evidence/phase1-final-render.png` (also
`main-canvas.png`, `e2e-boot.png`): imported textured helmet on pedestal, shadows correctly cast
from all objects along the light vector, checker ground, debug grid/box/axes, live HUD
(16 draws, 38,704 tris, 4 pipelines, WS RTT).

## 5. Claim matrix (honest)

| Claim | Status | Evidence |
|---|---|---|
| G1 WebGPU pipeline works (headless) | **VERIFIED** | probe JSONs, readback numbers, E2E #4 |
| WebGL2 fallback needed | **NOT TRIGGERED** | decision record (TECHNICAL_DECISIONS D-03) |
| Scene renders imported textured GLB | **VERIFIED (headless + screenshots)** | screenshots, draws/tris stats |
| Shadows work (ortho + PCF + UV remap) | **VERIFIED (screenshots, SwiftShader)** | final render; **user-browser confirmation pending** |
| HUD/capability/diagnostics function | **VERIFIED** | E2E #1/#2, screenshots |
| WS heartbeat + RTT | **VERIFIED (local dev server)** | E2E #3 |
| Audio unlock/decode/play | **VERIFIED (headless Chromium audio pipeline)** | E2E #6 |
| Missing-asset handling | **VERIFIED (unit + synthetic)** | manifest tests |
| Performance on real GPUs | **NOT CLAIMED** — SwiftShader headless ran 3.5–6.2 fps at 1–3 ms CPU frame; numbers are software-rasterizer-only, device budgets remain PROVISIONAL (D-12) | recorded honestly |
| Presentation in user's browser (preview iframe) | **PENDING USER VERIFICATION** — server live on :4173 | this is the one open G1 item |
| Production networking | **NOT STARTED** (out of scope; heartbeat spike only) | — |

## 6. Known issues / limitations / risks (actionable)

1. **Preview presentation check open** — canvas presentation can't be verified headless. Action: user opens the preview (server running); capability screen handles the honest-fallback case if the iframe blocks WebGPU.
2. **Headless SwiftShader flakiness** — adapter races occasionally; mitigated by retries (engine + probe). CI has been stable across runs this phase.
3. **GLB v1 limits** — embedded images only, no skins/anims/meshopt yet (deliberate: P2 scope).
4. **Gamepad axes** — detected and mapped to actions, but not yet wired to camera (P3 controller work will own real gamepad camera/control mapping).
5. **GC-stall counter heuristic** is window-based and rough; refine with User Timing in P3.
6. **`stats.simMs` placeholder** — sim systems arrive in P3 (documented gauge, not fake data).
7. **Auto-orbit default** — screenshots vary in angle between runs (cosmetic; configurable).
8. **Risk R1 (WebGPU-in-preview)** remains formally open until your preview check — headless evidence strongly de-risks it (the same Chromium/Dawn stack renders).

## 7. Documentation updated this phase

- `.github-resources/PROVENANCE.md` — webgpu-samples sparse correction (upstream restructure).
- `docs/ASSET_INVENTORY.md` — fixture ledger + Box license correction.
- `.skills/webgpu-rendering/SKILL.md` — 4 hard-won guardrails added (uniform control flow, binding visibility, headless readback pattern, G1 flags).
- `docs/TECHNICAL_DECISIONS.md` — D-03 status → verified headless; Q1 updated.
- `docs/SKILL_INVENTORY.md` — sparse-correction note.
- `docs/PHASE_PLAN.md` — Phase 1 completion status (below).
- `docs/MASTER_PLAN.md` §16 — gate updated.

## 8. Phase 2 readiness

**Ready:** asset/manifest/loader contract proven; renderer extensible (per-material bind groups,
ring alloc, pipelines cached); scene graph + world-matrix animation working; debug tooling live;
QC-gated pipeline patterns established. **Phase 2 needs (per PHASE_PLAN):** GLB v2 (skins/anims/meshopt),
full PBR + env tint, gltf-transform pipeline tooling, character bake-off (G2), hoop/court assets
sourced per ASSET_INVENTORY §1–5 with license gates. **No blockers.**

## 9. Recommended next action

Open the live preview (port 4173) and confirm rendering + interactions in your browser — this
closes the last open G1 item. Then approve Phase 2 (3D world & asset pipeline). **No Phase 2 work
has begun.**
