# Architecture — DUNK DYNASTY (DD Engine + Game)

Companion to MASTER_PLAN.md §B. This is the authoritative architecture reference; keep both in
sync. Enforced boundaries: ESLint import rules + CI check from Phase 1.

## 1. Layer overview

```
┌────────────────────────────────────────────────────────────────────────┐
│  packages/client                    packages/server                    │
│  game modes · gameplay actors · AI  rooms · matchmaking · validation   │
│  cameras · VFX · UI binding         persistence (SQLite) · REST/WS     │
│  progression · input mappings       authoritative tick loop (30 Hz)    │
│        │                                   │                           │
│        └────────────► packages/sim ◄───────┘   (SHARED, ISOMORPHIC)     │
│        deterministic basketball sim: ball flight, rim/backboard        │
│        contact, possession FSM, shoot model, rules, quantization,      │
│        replay = seed + inputs → state-hash                              │
├────────────────────────────────────────────────────────────────────────┤
│  packages/engine  (project-owned runtime; never imports game/ server/) │
│   core      loop · fixed-step scheduler · events · ECS · config ·      │
│             logging · RNG(xoshiro128**) · pools · stats                │
│   math      vec3/quat/mat4/aabb/plane/ray · fixed-point helpers        │
│   render    RHI(WebGPU) · pipelines · scene graph · culling · PBR ·    │
│             shadow · post · camera rig · debug prims · particle submit │
│   assets    GLB parser (v1 static → v2 skin/anim) · meshopt decode ·   │
│             texture/shader caches · manifest loaders · placeholders    │
│   anim      clip sampler · pose buffers · blend trees · layers · IK ·  │
│             events · GPU skinning            (P2/P3; P1 = interface)   │
│   phys      broadphase · analytic narrowphase (sphere/capsule/plane/   │
│             box/torus/cylinder) · impulse solver · kinematic controller │
│             verlet net · raycasts            (P3; P1 = interface)      │
│   audio     unlock · buses · panners · buffer pools · RTPC (P1 min)    │
│   input     keyboard/mouse/gamepad/touch · action mapping · buffering  │
│   net       transport(ws) · binary codec · snapshot store ·            │
│             prediction/reconciliation · interpolation (P5; P1 spike)   │
│   platform  DOM glue · storage adapters · capability detect · presets  │
├────────────────────────────────────────────────────────────────────────┤
│  Platform APIs: WebGPU · WebAudio · DOM · Gamepad                      │
│  Node: http · ws(upgrade) · better-sqlite3 · fs                        │
└────────────────────────────────────────────────────────────────────────┘
```

## 2. Dependency rules (enforced by CI)

1. `packages/sim` imports only `engine/math` + `engine/core` types — runs identically in browser & Node.
2. `packages/engine` never imports `client/`, `server/`, or `sim/`. Game-agnostic.
3. `client` and `server` never import each other; they share `sim` only.
4. No circular imports; every subsystem exposes a typed facade in its `index.ts`.
5. Browser-only APIs quarantined in `client/` + `engine/platform` (+ `engine/render|audio|input` where
   API-inherent); `engine/core`, `engine/math`, `engine/net` (codec), `packages/sim` stay pure.

## 3. Module responsibilities & facades

| Module | Owns | Public facade (index.ts) |
|---|---|---|
| engine/core | Engine/EngineLoop, Time, FixedStepScheduler, EventBus<T>, ECS (World, queries), Config, Logger, pools, xoshiro128**, StatsRegistry | `createEngine(config)`, `engine.world`, `engine.events`, `engine.loop` |
| engine/math | vec3/quat/mat4/aabb/plane/ray ops (SoA-friendly), quantization helpers | pure functions + types |
| engine/render | RHI (device, swapchain, pipelines, buffers, bind cache), RenderGraph, CameraRig, MaterialSystem, LightSystem, ShadowMap, DebugDraw, ParticleSubmit | `RenderSystem`, `camera.rig`, `debug.draw*` |
| engine/assets | ManifestStore, GLB v1/v2 parser, MeshoptDecoder wrapper, TextureCache, ShaderCache, loaders w/ progress + failure policy | `AssetStore.load(manifestUrl)` |
| engine/anim | Skeleton, ClipSampler, BlendTree, LayerMask, TwoBoneIK, AnimationEvents, skinning buffers | `Animator component + AnimationSystem` |
| engine/phys | Broadphase, analytic narrowphase, ImpulseSolver, KinematicController, VerletNet, Raycaster | `PhysicsWorld.step(dt)`, `raycast()` |
| engine/audio | AudioContext lifecycle, Buses, SpatialVoice pools, RTPC | `AudioSystem.play/bus/param` |
| engine/input | DevicePollers, ActionMap, InputBuffer (quantized intents), rebinding | `InputSystem.actions` |
| engine/net | WSTransport, BinaryCodec (schema-versioned), SnapshotBuffer, Predictor/Reconciler, Interpolator | `NetClient`, `NetServer(transport)` |
| engine/platform | CapabilityReport (WebGPU/WebAudio/gamepad), QualityPresets, LocalStore adapter | `platform.capabilities` |
| packages/sim | MatchState, BallSystem, ContactSystem, PossessionFSM, ShootModel, StealModel, BlockModel, Rules, Quantizer, Replay | `createMatch(config)`, `match.step(inputs)`, `match.hash()` |
| packages/client | Mode controllers (ADR/Race/Practice), PlayerActors, AICortex, Cameras, VFX, UI binding, Progression | mode controllers, `ui.bind(engine)` |
| packages/server | HttpHost (static+WS), RoomManager, MatchmakingQueue, Validator, Persistence, Cfg | `createServer(cfg)` |
| packages/tools | asset-pipeline (gltf-transform chain + QC + manifest), net-sim harness, replay-viewer, perf-harness | CLIs |

## 4. Frame pipeline (client)

```
rAF(t):
 1 INPUT      poll devices → map actions → quantize intents → buffer (net queues a copy)
 2 SIM        fixed-step accumulator @120 Hz: predicted sim for own entities (last ack + pending inputs)
 3 ANIM       blend trees/IK at render rate; pose = lerp(prevSimPose, currSimPose, α)
 4 RENDER     visibility → frame graph → submit → post → canvas
 5 NET        tick boundary: send INPUT; on SNAPSHOT: stash → reconcile (resim pending inputs) → interp buffers
 6 AUDIO      event-driven triggers; RTPC updates
```
Server: `setInterval` 30 Hz → collect inputs since last tick → `sim.step()` → encode snapshot deltas → broadcast.

## 5. ECS & scene model
- Sparse-set ECS: entity = u32 id + u16 generation; components as SoA typed arrays (dense numeric)
  or pooled refs (renderable/animator). Systems = ordered pure functions per phase; communication
  via data + event bus only.
- Slim transform hierarchy ONLY for rig/hoop-assembly/socket needs; dirty-flag propagation.
- Renderables bind via `LinkedNode` component; gameplay never walks the scene graph.

## 6. Client/server separation
```
CLIENT                              SERVER (authoritative)
input → intent → predict(sim)      rooms: full sim.step() @30 Hz
       ↕ reconcile/replay          validation: movement/action sanity, rate caps
interp remotes ← snapshots         scoring/timers/possession = server truth only
matchmaking client ──────────────► queue → rating bins → room spawn; private codes;
reconnect (token, 30 s window) ◄── snapshot resend; forfeit on abandon
```
Protocol: JSON handshake/lobby; binary LE in-match frames (INPUT ≈11 B; SNAPSHOT delta-encoded,
quantized 1 mm / 16-bit quats; baseline full snapshot every 60 ticks). Details: `.skills/netcode-authoritative`.

## 6b. P7 render & net-feel additions (phase 7, active)

- **Static court layer:** the render step composites a CACHED offscreen canvas (wall, crowd rows,
  floor texture, paint, lines, arc, center circle, wordmark, backboard — one `drawImage` per frame)
  under the dynamic overlay (players, ball, trail, verlet net, particles, HUD). The cache key is
  `width×height:scale:courtId:floor:crowd[0]:crowdQuality`; `?p7off=1` bypasses it for perf
  baselines, `?p4look=1` reconstructs the P4-era baseline rendering for the quality-lift pair.
  Budget analogue of the E.1 draw-call budget on the 2D surface: canvas ops/frame, gated by
  `tests/e2e/p7-perf.spec.ts` (D-28). All beat/VFX state lives in `game/p7.ts` (P7Visuals),
  driven by `game.ts` render+event feed; pools are pre-allocated (zero hot-loop allocation).
- **Net-feel:** the server probes each seat at 1 Hz (server-origin marked PING → client echo →
  PONG), stores per-seat RTT (`RoomSeat.rttMs`, 80 ms fallback), uses the DEFENDER's measured RTT/2
  for steal/block lag compensation, and exposes RTTs on `/net/stats`. The client adapts its remote
  interpolation depth (12–24 ticks) to its own measured RTT (`measuredRtt` via the existing 1 Hz
  self-probe; `interpTicks()` clamp). Details: `packages/server/src/net/room.ts`, `packages/net/src/client.ts`.

## 7. Cross-cutting decisions
- **Errors:** fail loudly-but-gracefully — engine surfaces diagnostics + placeholders; the frame loop
  never dies from one bad asset/event.
- **Logging:** leveled (debug/info/warn/error), ring-buffered client log, downloadable; server structured JSON.
- **Config:** single typed config tree per package; tuning constants live in `sim/tuning` tables (versioned).
- **Workers:** single-threaded v1; meshopt/GLB decode and net codec MAY move to a Web Worker if
  main-thread stalls > 2 ms are measured (decision point P2, evidence-driven).
- **Memory:** pools + SoA; zero per-frame allocation in sim/render submit paths; stats HUD verifies.

## 8. Directory map
See MASTER_PLAN.md §C (authoritative tree). Root = project root; `.skills/` + `.github-resources/`
are development-only and excluded from production bundles by build config.
