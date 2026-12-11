# Dunk Dynasty — independent repository review & renovation plan

**Review date:** 2026-12-11

**Checkout under review:** `arena/b97876c3-dunk-dynasty` (shallow checkout; Stage 1 began at `a5a81b5c4b1529bf1324ffed65ab89522b1eefe6`)

**Review status:** source/resource audit and Stage 1 baseline completed on 2026-12-11. Lint/build pass; current-tree typecheck/unit failures, browser-version qualification and E2E findings are documented below.

**Scope:** the owner authorized proceeding stage-by-stage. Stage 1 verification was performed; this revision is planning-only. No Electron shell/package implementation or Windows build/test, gameplay/engine implementation, asset acquisition, data cleanup, database migration or original Phase 8 work has been performed. Follow the dependency gates and unresolved owner decisions in this plan.

**Current release direction (2026-12-11):** the owner selected an Electron Windows desktop game and explicitly deferred online multiplayer; the current game must run 100% offline. The browser-first deployment notes are superseded for this release. The Electron shell is selected; minimum Windows version/architecture, GPU baseline and installer format remain open. No internet service, login, telemetry, cloud save, online queue or remote content is in current scope. Existing browser/E2E results are diagnostic only until a Windows package is tested.

This revision is grounded in the current checkout. The previous root `plan.md` header and progress narrative refer to a different branch/base and include claims that do not match the current source (for example, the current build maps the 2D game to `/`, not the engine demo). Treat that material as stale for this checkout; this file replaces it with current-source findings. The local clone is shallow, so this review does not claim that inaccessible or unreceived source never existed. Historical reports and logs remain historical evidence, not current test results.

## 1. Executive assessment

Dunk Dynasty has substantial, project-owned foundations: a WebGPU renderer and scene/asset/animation code; a deterministic basketball simulation with player, ball, contact, possession, defense, shooting, rules, AI and replay modules; an authoritative WebSocket room/protocol; a 2D playable game; a separate 3D sandbox/bench; and an asset QC/license pipeline. These are useful systems to preserve and connect, not a reason to replace the custom engine with a complete off-the-shelf game engine. The owner has selected an Electron Windows desktop game and a 100% offline current release; the existing checkout is still a browser client plus a standalone Node multiplayer server and contains no Electron application/package.

The largest product gap is integration and fidelity. `scripts/build.mjs:36–45` puts `public/game.html` at the site root and bundles `packages/client/src/game/game.ts` as the game client. That client explicitly uses a top-down Canvas 2D context (`game.ts:1–30`) and does not import the WebGPU engine. The 3D engine demo, character bench and local-simulation sandbox are separate paths. The game page itself calls the current match a “Temporary 2D playable foundation” (`public/game.html:123–126`). A fully integrated 3D basketball match is therefore a required renovation, not a verified feature.

The second major concern is source/report divergence. Phase 6/7 reports describe complete progression, settings, customization, audio mixing and visual polish, but modules those reports and tests name are absent from this checkout. For example, `tests/unit/p6-progression.test.ts` imports `packages/client/src/ui/progression.ts` and `packages/server/src/profiles.ts`; neither exists. Historical pass counts do not establish that those features are present or pass against this tree.

The repository contains an authoritative multiplayer foundation, with unresolved netcode leads: remote interpolation records pre-restore predicted state, pending inputs are discarded by tick rather than snapshot `ackSeq`, server RTT remains fixed at 80 ms, and reconnect is not wired into the game flow; block lag compensation also needs review. These are retained as a deferred backlog only. Per the owner’s current direction, this Windows release is offline-only: do not implement, expose or depend on online multiplayer during the active stages.

No urgent live exploit or runtime crash was reproduced. The current server has opcode-length checks and cryptographic reconnect tokens; stale claims in the previous plan about an empty PING crash and `Math.random()` tokens are not carried forward. Stage 1 now has fresh evidence: lint/build and many unit/network-simulation checks pass; test typecheck/unit failures expose missing Phase 6–7 source. A standalone engine-demo E2E smoke passes on an isolated Chromium 158 build with WebGPU enabled, but the lockfile-matched Chromium 159 binary and target-device matrix are unavailable. No integrated 3D basketball match, production visual QA, full-match human playtest, Windows deployment or offline-release acceptance has been verified. Online multiplayer acceptance is deferred.

## 2. Evidence policy and review boundaries

Use these labels throughout the plan:

- **Source-confirmed:** directly visible in the current checked-in code/configuration. This does not prove runtime success.
- **Missing in this checkout:** a referenced implementation path is absent or no implementation was found in the inspected execution path. This does not prove the feature never existed elsewhere.
- **Historical claim:** a phase report, log, screenshot or test description records a past claim; it is not a current run.
- **Unverified lead:** source indicates a likely defect or limit whose runtime effect, scene reachability or severity was not tested.
- **Recommendation:** proposed work, not a statement that a defect has already occurred.

The current checkout is shallow (`git rev-parse --is-shallow-repository` returned `true`). No remote project-history recovery investigation was performed; read-only GitHub API work was limited to research-resource metadata/tree inspection. The initial source/resource audit was read-only. After the owner authorized continuation, Stage 1 installed dependencies in ignored `node_modules/`, built ignored bundles in `dist/`, and ran lint/typecheck/unit/E2E-smoke/network-simulation/dependency-audit checks. No game source, assets, package manifests/lockfile, tracked database, historical log or evidence file was changed; no asset was downloaded, test fixture regenerated or cleanup performed. The only tracked change in this continuation is the audit-plan update itself.

The audit inspected the master brief, architecture, technical decisions, gameplay/netcode specifications, phase plans/reports, current client/server/simulation/engine/asset code, tests, output paths, license records and pinned research resources. It was not a line-by-line audit of every vendored file, a complete browser QA pass, a security penetration test, or a human playtest.

## 3. Requirements versus current implementation

The original brief calls for an original-identity, custom-engine 3D basketball game with responsive 1v1 play, a distinct timed shooting race, practice/AI, authoritative online multiplayer, progression/customization, professional UI/audio/animation, legitimate assets and a final reproducible release audit (`README.md:34–145, 147–241, 245–463, 609–695`). The owner’s latest direction narrows the **current release** to an Electron Windows game that is 100% offline: local 1v1 vs AI, the distinct timed race vs AI, practice, local progression/saves, settings/audio and licensed assets remain active; online multiplayer is deferred, not completed or deleted from the repository. Offline acceptance means no internet/service dependency or outbound runtime requests. Do not copy Basketball Stars/Miniclip source, branding, logos, interface or proprietary assets.

| Requirement/system | Current evidence | Assessment |
|---|---|---|
| Custom game engine and 3D rendering | `packages/engine/src/render/{device,renderer,scene,material}.ts`, GLB parser, animation, input and physics modules; `packages/client/src/main.ts` is an engine demo. | **Partial / source-confirmed:** the standalone engine demo now passes a Chromium 158 WebGPU boot/pixel smoke (Stage 1). That is not the integrated basketball match or a Windows/GPU target qualification. |
| 3D basketball match with player, ball, court and animation | `packages/client/src/game/sandbox.ts` combines engine + simulation with a practice-dummy defender; `packages/client/src/bench.ts` is an animation/asset bench. `game.ts` uses Canvas 2D. | **Missing as an integrated product path.** The local sandbox is not a complete offline basketball match, and the 2D match is not the requested 3D game. |
| Electron Windows offline game | Current build emits browser files under `dist/client` and a separate Node server; Electron is now owner-selected but not yet in the repository. No Windows installer/run exists; the sandbox is Linux without Wine/Windows SDK. The current menu exposes WebSocket queue/private-room actions, and the “vs AI” race handler also opens a WebSocket. | **Owner-directed target, not implemented.** A shell alone is insufficient: the release must run without internet, external services or runtime network requests; Windows verification needs a Windows runner. |
| Basketball simulation and AI | `packages/sim/src/{match,player,ball,contact,defense,possession,shoot,rules,ai,game}.ts`; `packages/client/src/game/game.ts`. | **Substantial source foundation; Stage 1 unit/golden/balance tests ran (see §8), but human feel and Windows target-platform behavior remain unverified.** Preserve and verify before changing constants. |
| Online authoritative multiplayer (deferred) | `packages/server/src/net/{manager,room}.ts` and `packages/net/src/{protocol,client}.ts` implement an authoritative server path; Stage 1 ran the flawed 9-cell harness (F12). | **Deferred by the 100%-offline release direction.** Do not expose or connect it in the current Windows build. Keep source/tests/findings for possible future reauthorization; it is not an active release gate. |
| Offline 1v1 vs AI | `game.ts` runs the shared sim locally and uses `packages/sim/src/ai.ts`; the browser E2E meter shot and keyboard journey passed. | **Active but partial:** current playable path is 2D and only selected interactions passed; full match, AI progression and integrated 3D result flow remain unverified. |
| Network prediction/reconciliation/reconnect | `NetClient` and `NetGame` retain the protocol/client implementation. | **Deferred with online multiplayer** (F04–F05); not part of the current offline app. No network session should be started by the Windows client. |
| Distinct offline shooting race | Public menu offers “SHOOTING RACE vs AI”, but `game.ts:449–451` routes it to `connectNet(HELLO_MODE.VS_AI_RACE, ...)`; `NetGame.connect()` opens `/net`. Rack/streak logic currently lives in `packages/server/src/net/room.ts`. | **Missing as an offline journey.** The label says “vs AI” but today it attempts a network connection. Implement a genuinely local timed race with shot positions, retrieval and AI scoring; do not expose a hidden WebSocket as offline gameplay. Rules still need owner acceptance. |
| Practice and AI | `game.ts` includes local practice/drill tracking; `packages/sim/src/ai.ts` implements AI; server supports AI modes. | **Source present; one Chromium E2E journey through keyboard play, forfeit/results/rematch and practice passes.** Full natural human-vs-AI match completion and all drill correctness remain unverified. |
| Menus, profile, progression, customization and settings | `public/game.html:114–214` contains partial shell markup; customization/profile/settings launch buttons are `hidden`; implementation modules listed in F03 are absent. No `packages/server/src/profiles.ts` is present. | **Missing/incomplete in this checkout.** Markup and historical tests are not working functionality. |
| Audio | `packages/engine/src/audio/audio.ts` offers context lifecycle, one master bus and one-shots; `main.ts` loads/plays a beep in the engine demo. | **Minimal engine foundation only.** No integrated match SFX/music/ambience/mix controller was found. |
| Licensed 3D assets | `assets/manifest.json`, `assets/licenses.json`, `assets-src/`, pinned references and UAL source license. | **Pipeline/test assets exist; no verified production basketball character/ball/hoop/court set.** Current manifest includes fixtures, UAL mannequin and generic material maps, not a complete basketball art set. |
| Phase 8 release readiness | `docs/PHASE_PLAN.md:198–208`, `README.md:683–695`. | **Not started or verified.** It belongs after the earlier implementation and QA gates below. |

## 4. Findings register — priority, evidence, and disposition

Priority meanings for the active offline Windows release: **P0** blocks an honest completion/release claim; **P1** is required for offline product acceptance; **P2** is quality, scale or operational hardening; **P3** is optional. **DEFERRED** records retained online-multiplayer work outside current scope; it is not an active release blocker unless the owner reauthorizes online play. Effort is a rough single-engineer T-shirt estimate (S/M/L/XL), not a schedule or cost promise.

### F01 — Phase reports/tests do not match source availability

- **Type:** verification/reproducibility blocker; **P0**; **M** to establish a reliable baseline, with missing features separately sized below.
- **Evidence:** absent paths include `packages/client/src/ui/{progression,settings-store,ui,theme}.ts`, `packages/client/src/game/{p6,p7,sfx,mix}.ts`, and `packages/server/src/profiles.ts`. `tests/unit/p6-progression.test.ts`, `p6-settings-audio-ui.test.ts`, `p7-visuals.test.ts` and `p7-netfeel.test.ts` import or expect several of them; `p7-netfeel.test.ts` calls `Room.rttProbe()`, which is absent from inspected `room.ts`.
- **Impact:** Stage 1 confirmed the missing-module/API failures in current typecheck and unit tests. P6/P7 claims in reports cannot be treated as current source proof. `docs/phase-reports/Phase6.md` reports 223 unit passes and full UI/audio/persistence acceptance; `Phase7.md` reports 245 unit passes, measured RTT and visual features. Those are dated historical claims, not verified against this tree. The P6 report names screenshots that are not present under `docs/phase-reports/evidence/` in the current checkout.
- **Disposition:** do not delete tests or weaken assertions to manufacture a green suite. The baseline is captured; implement missing offline Phase 6 and Phase 7 visual/runtime requirements under their active stages, while leaving online-only net-feel work deferred. Update the claim matrix with fresh evidence and preserve historical reports as history.

### F02 — Main game path is 2D; 3D systems are disconnected from it

- **Type:** missing core requirement; **P1**; **XL**.
- **Evidence:** `scripts/build.mjs:36–45` copies `public/game.html` to the main `index.html`, bundles `game.ts` separately, and leaves the engine demo at `dev-engine.html`. `game.ts:1–30` declares a top-down Canvas path and calls `getContext('2d')`; its renderer draws court/player/ball shapes (`game.ts:472–560`). By contrast, `sandbox.ts:1–15` imports `@dd/engine` and `@dd/sim` and runs a practice-dummy scene. `public/game.html:125` explicitly calls the main match a temporary 2D foundation.
- **Impact:** a WebGPU demo, bench or local sandbox does not fulfill the brief’s integrated 3D match requirement. Do not carry forward any stale statement that `/` currently serves the engine demo.
- **Disposition:** preserve the engine, simulation, sandbox and 2D path as useful development/reference paths while building a sim-to-render adapter for a real 3D match. Do not switch to Unity/Godot/Unreal or another complete game engine.

### F03 — Phase 6 UI, persistence, customization and full audio are missing

- **Type:** missing required product features; **P1**; **XL**.
- **Evidence:** the hidden menu controls and profile/customize/settings markup are in `public/game.html:148–198`; the corresponding modules are absent (F01). `packages/engine/src/audio/audio.ts` exposes a single master gain and one-shot buffer playback, not the multi-bus gameplay/music/ambience system claimed by Phase 6. The root `package.json` still declares `better-sqlite3`, but no current profile implementation was found; `scripts/p6/profile-smoke.mjs` deletes `data/dd-smoke.sqlite` and its sidecars, so it must not be run against retained data as a casual check.
- **Impact:** names, HTML cards and historical database/log files are not a functioning profile, progression, settings store, sound design or customization path. A display name alone does not establish a persistent local profile or save lifecycle.
- **Disposition:** build the current release’s profile/progression/settings as local-only data in the Electron app; no accounts, ranks, cloud save or remote identity. Test persistence/restart and backup/restore using isolated disposable data, preserve tracked database files, wire equipment/settings to the integrated 3D game, and require every visible control to work.

### F04 — Snapshot interpolation and input reconciliation need targeted correctness tests

- **Type:** likely online-multiplayer correctness defect; **DEFERRED** by the current offline scope (P1 if online is reauthorized); **L**; runtime effect **unverified**.
- **Evidence:** `NetGame.onSnapshot()` in `packages/client/src/game/game.ts:184–225` records the remote player and ball from the local predicted state *before* applying `snap.full`, but labels those coordinates with `snap.tick`; then it restores the authoritative snapshot. The remote interpolation buffer therefore appears to receive stale/predicted rather than authoritative remote samples. The same method drops pending records using `rec.tick <= snap.tick` instead of comparing the stored sequence with `snap.ackSeq`, despite `NetClient.serverAckSeq` and the protocol ACK field (`packages/net/src/client.ts:126–135`; `docs/SPEC_NETCODE.md` §3–4).
- **Impact:** under loss, jitter, or different client/server tick progress, remote motion can be wrong and an unacknowledged input could be discarded. This is a source-level concern, not a measured failure.
- **Disposition:** preserve this evidence and test design, but do not implement or test it in the current offline release. Reopen only after explicit owner reauthorization of online multiplayer.

### F05 — P7 server-measured RTT is not present; reconnect is not wired in the game path

- **Type:** missing online feature/resilience gap; **DEFERRED** by the current offline scope (P1 if online is reauthorized); **L**.
- **Evidence:** `Room.avgRttMs()` in `packages/server/src/net/room.ts:425–429` returns fixed `80`; `NetManager.onMessage()` in `manager.ts` ignores PONG as “reserved for future server-driven RTT probes” (`:150–153`); no `Room.rttProbe()` implementation exists although `tests/unit/p7-netfeel.test.ts` requires it. `NetGame.remoteInterpolated()` uses a fixed 12-tick delay (`game.ts:273–285`). `NetClient` has a reconnect method (`packages/net/src/client.ts`), but the UI’s `onDisconnect` handler in `game.ts` returns to menu and does not open a new socket/reconnect.
- **Impact:** client-observed RTT shown in the HUD is not the per-seat server measurement/adaptive interpolation described in Phase 7. A protocol reconnect primitive alone does not give the player automatic recovery.
- **Disposition:** retain the source/test findings for a future online release; no server probes, reconnect state machine or online resilience work belongs in the current 100%-offline deliverable. Do not remove the existing source or weaken tests.

### F06 — Lag-compensated block behavior and history boundary need validation

- **Type:** future online source/spec mismatch; **DEFERRED** (P1/P2 if online is reauthorized); **M**; runtime effect **unverified**.
- **Evidence:** `Room.tickSim()` calculates a rewind amount for both steal and block edges (`room.ts:351–382`) and `match.step()` constructs rewind views (`packages/sim/src/match.ts:216–227`). `resolveDefense()` uses rewound ball state for steal/loose-ball reach (`packages/sim/src/defense.ts:55–83`) but block reach uses live `state.ball` (`:87–103`). `match.rewind(40)` indexes the same ring slot as `rewind(0)` because the history has 40 entries and the index subtracts the full ring length (`match.ts:241–254`).
- **Impact:** the documented steal/block lag-compensation contract may only be honored for steals; a full-ring request aliases to the newest sample rather than the oldest available sample. The current fixed 80 ms fallback does not hit that 40-tick boundary, so prioritize by measured RTT policy.
- **Disposition:** keep the test lead for future online work; defer implementation and RTT/rewind tests until online play is explicitly restored to scope.

### F07 — WebGPU fallback texture uses a buffer usage constant

- **Type:** likely renderer validation defect; **P1 for the 3D gate**; **S/M**; runtime unverified.
- **Evidence:** `Renderer.debugFallbackTexture()` in `packages/engine/src/render/renderer.ts:384–388` creates a texture with `GPUTextureUsage.TEXTURE_BINDING | GPUBufferUsage.COPY_DST` and then initializes it with `queue.writeTexture`. The fallback is reached from renderer material binding paths (`renderer.ts:312,338`). The texture usage omits `GPUTextureUsage.COPY_DST`; the buffer usage enum is not a substitute for the texture copy-destination flag.
- **Impact:** a material needing the renderer’s white fallback may trigger WebGPU validation or fail to initialize on that path. This was not run on a browser/device.
- **Disposition:** reproduce with WebGPU validation enabled on the preview/target browser and a material with no texture; then correct the usage and add a smoke regression only if reproduced. Do not report a runtime failure from static inspection alone.

### F08 — Renderer capacity, allocation and lifecycle need profiling before content growth

- **Type:** scalability/engine-quality risk; **P2**; **M/L**; current scene impact unverified.
- **Evidence:** `renderer.ts:20–26` allocates 64 KiB per frame and comments that it holds 256 256-byte slices. `UniformRing.alloc()` throws when the frame block is exhausted (`packages/engine/src/render/device.ts:24–31`). Shadow and forward passes share the same per-frame cursor (`renderer.ts:453–471,522–526`); up to 240 shadow allocations can be followed by further forward allocations, while the forward loop itself has no matching `MAX_OBJECTS` guard. The renderer also allocates a new camera `Float32Array` and `shadowObjs` array every render (`renderer.ts:439–454`), despite the zero-allocation comment at `:3–4`. The inspected render path iterates all scene renderables and shows no frustum-visibility test. `device.ts` and `renderer.ts` do not show a `device.lost` recovery path; `destroy()` disposes only a subset of visible renderer-owned resources (`renderer.ts:714–719`).
- **Impact:** future populated courts can exhaust the ring or waste draw/CPU work; repeated creation/device loss may leak or strand resources. None of these risks was reproduced at current scene counts.
- **Disposition:** profile actual scene counts and named devices first; make per-frame allocation/capacity explicit, add bounds/culling only when it benefits the target scene, and define device-loss and complete ownership/teardown tests before a content-heavy 3D release.

### F09 — Runtime manifest checks size but not its recorded SHA-256

- **Type:** integrity improvement; **P2**; **S/M**.
- **Evidence:** `assets/manifest.json` records `sha256` and byte counts. `AssetStore.fetchBuffer()` in `packages/engine/src/assets/manifest.ts:36–49` verifies byte count, and its comment delegates hash checks to tools/CI; the browser runtime does not compare the digest.
- **Impact:** an altered same-size asset can pass the runtime manifest check. This is primarily reproducibility/integrity hardening, not an established exploit.
- **Disposition:** retain pipeline/CI hash validation and consider whether production runtime needs optional hash verification; test performance and failure behavior before adding a browser crypto cost.

### F10 — Deployment, Windows support, offline behavior and visual quality remain unverified

- **Type:** release/acceptance gaps; **P1** for launch, **M/L**.
- **Evidence:** there is no Electron package, Windows build/install or Windows OS/GPU compatibility run; no offline egress audit or approved target-device matrix exists. The current visual match path is 2D and no final basketball-specific character/ball/hoop set was verified.
- **Impact:** Windows/GPU support, zero-network behavior and game feel cannot be inferred from Linux/headless or historical reports. The online server hardening is not a substitute for a self-contained offline desktop runtime.
- **Disposition:** Stage 2/7 must establish Windows packaging and prove no runtime internet dependency; Stage 8 must make release claims from reproducible Windows/offline evidence. Online deployment is explicitly deferred.

### F11 — Offline timed Shooting Race is not implemented as a local game

- **Type:** missing/partially satisfied active gameplay requirement; **P1**; **L**.
- **Evidence:** the brief requires a distinct timed shooting competition (`README.md:76–92`). Although the menu labels `#race` “SHOOTING RACE vs AI”, its handler in `packages/client/src/game/game.ts:449–451` calls `connectNet(HELLO_MODE.VS_AI_RACE, ...)`; `NetGame.connect()` opens a WebSocket. The rack/streak implementation is in server `Room.raceRules()` (`packages/server/src/net/room.ts:388–421`).
- **Impact:** the visible action is neither an offline mode nor evidence of shot-position progression, retrieval, timer, and AI score feedback. Calling it “vs AI” does not make it offline.
- **Disposition:** implement a separate local timed-race state flow, remove the packaged menu’s online path, and test it in an airplane-mode Electron build. The detailed race rules remain an owner decision; do not reuse remote `Room` logic as an implicit local server.

### F12 — Network-matrix “ALL GREEN” omits important gates

- **Type:** online-multiplayer verification/harness gap; **DEFERRED** by current offline scope (P1/M if online is reauthorized).
- **Evidence:** the Stage 1 run of `npm run net:sim` completed nine impairment cells (30/80/150 ms × 0/2/5% loss, ±20 ms jitter) and wrote ignored output to `.r1-output/stage1-baseline/net/p5-netmatrix.json`. All cells report 100% snapshot hash convergence, zero hash misses and `finished: true`; the script exits 0 with `allGreen: true`. However, `packages/tools/src/net-sim.ts:455–470` hard-codes the summary's `violations` argument to `0`, does not store a measured violation count, and `allGreen` checks neither actual server violations nor `driftWorst`. The JSON records up to **454 pending inputs** in the 150 ms / 5% cell. The `finished` flag can also be inferred from room closure after more than 600 snapshots rather than an observed results snapshot. Per-client match accounting then double-adds its room-close fallback in at least two cells (`matchesB: 2` at 30 ms / 5% and 150 ms / 2%), even though this run exercised one room per cell.
- **Impact:** this is a useful deterministic-client/WebSocket diagnostic, but its “ALL GREEN” label does not prove zero server violations or a bounded correction backlog; the inflated match count is misleading. This narrows historical Phase 5/7 evidence but is not an offline-release defect.
- **Disposition:** keep the harness repair in a deferred online backlog. Do not spend the current offline stages on server reconciliation; preserve the raw matrix output and distinguish its hash smoke from product acceptance.

### F13 — No Windows Electron runtime or offline-only enforcement exists

- **Type:** current-release packaging/privacy gap; **P0** for the owner’s offline Windows target; **M/L**.
- **Evidence:** there is no Electron dependency or Windows app project. `public/game.html` exposes online queue/private-room controls, and `#race` opens a WebSocket through `NetGame.connect()`. No packaged policy blocks `http(s)`/`ws(s)` requests or external navigation; app assets are currently served by the Node development server.
- **Impact:** the current app cannot be called a self-contained 100%-offline Windows game; the race entry point attempts network access, and a packaged runtime has not been built or tested.
- **Disposition:** Stage 2 adds the approved Electron shell; packaged offline mode must omit/disable all online actions, use only local assets/local saves, deny outbound requests and external navigation, and launch without the development server. Stage 7 verifies zero outbound attempts under airplane mode. Preserve server/client network code as deferred, not as an active runtime dependency.

## 5. Gameplay, UI, engine and release-quality priorities

### Gameplay and simulation

Keep `packages/sim` as the single gameplay-rules implementation used by the offline match and AI; do not duplicate rules in the renderer. The 120 Hz deterministic simulation, ball/contact solver, possession, shooting, defense, rules, AI and replay are substantial assets; Stage 1 golden/property tests passed where loaded, but current-tree failures are documented. Prioritize shot outcomes, rims/backboard/CCD, movement bounds, possession transitions, crossovers/fakes, timed shot release, steals, blocks, layups/dunks, OOB, clock expiry and replay determinism. Validate feel with human playtests; historical seeded-bot metrics are not a substitute.

The current integrated game controls are keyboard-centric (`packages/client/src/game/keyboard.ts`): WASD/arrows, Shift, Space hold/release, J/K/L/U/I. The engine’s separate `InputSystem` and gamepad path do not prove those controls are available in the game. Decide whether desktop keyboard-only is the supported first target; treat controller/touch as platform requirements only after that decision.

### Offline boundary; online multiplayer deferred

The active Windows Electron build must be self-contained: AI and match simulation run locally, assets are bundled, and profile/settings data stays on the user’s machine. No login, cloud save, telemetry, online queue, remote content, auto-update check or remote match server is in scope. The packaged renderer must hide the online/private-room controls, replace the “vs AI” race’s current WebSocket route with a local mode, deny external navigation and block `http(s)`, `ws(s)` requests. Verify this explicitly in an airplane-mode build and instrument attempted requests; hiding buttons alone is not proof of offline behavior.

`NetManager`/`Room` source, socket hardening and F04–F06/F12 remain recorded as a deferred online backlog. Do not repair or extend the online server during the offline stages. If online multiplayer is reauthorized later, then separately test message fuzzing/rate limits, room isolation, reconnect token lifecycle, queue/capacity, logging/privacy, TLS/trusted proxy policy and server restart/backpressure behavior; a HELLO display name is not authenticated identity.

### UI, accessibility and audio

Retain existing semantic `<button>`/`<input>` markup and focus styling (`public/game.html`) but treat the screen stack as incomplete until each screen has an actual controller and a keyboard journey. Acceptance should cover focus order, visible focus, labels, reduced motion, contrast across any palette, safe-area/small viewports and no dead controls. Settings markup alone does not demonstrate live application; verify the shipped Windows Electron controls, keyboard focus and reduced-motion behavior.

The engine audio foundation currently has one master bus and one-shot playback (`packages/engine/src/audio/audio.ts`); the full game needs event-to-SFX routing, mix/volume controls and an explicit first-gesture policy. Source licensed sound or document original generated audio; do not reuse external samples without license/attribution review. Test Windows Electron playback, mute/volume behavior and local persistence.

### Engine and asset pipeline

`packages/engine/src/render/renderer.ts` implements WebGPU forward PBR, shadows, MSAA, skinned variants, debug draws and readback; `packages/engine/src/assets/glb.ts` parses GLB data, skins/animations, embedded images and `EXT_meshopt_compression`. Treat those as implementation foundations, not proof of integrated 3D production rendering. The scene currently has a simple renderable registry; performance and visibility requirements should be driven by measured 3D scene density.

Keep the current license/manifest/QC gate (`packages/tools/src/asset-pipeline.mjs`, `tests/unit/pipeline.test.ts`). Validate supported GLB extensions and quantized/skinned asset semantics on fixtures; the runtime loader currently checks manifest size but not SHA-256. Build a minimal, fully licensed basketball court/hoop/ball/player set before expanding content. Preserve the existing source/runtime separation until a reproducible copy/build step and all references are mapped.

## 6. Cleanup and deduplication inventory — no deletion authorized

A read-only SHA-256 census of tracked, regular, non-symlink files found **2,331 files / 259,767,142 bytes / 106 exact-duplicate groups / 86,940,860 bytes of theoretical duplicate excess**. Excluding `.github-resources/` and `.config/` leaves 37 groups / 76,895,600 excess bytes; a narrower project source/runtime/evidence filter over `assets`, `assets-src`, `packages`, `scripts`, `tests`, `public`, `data`, `evidence`, `logs` and `artifacts` leaves 24 groups / 47,567,355 excess bytes. These filters overlap and are not additive. The numbers are an upper bound from hash identity, not approved savings, and do not distinguish source, runtime, test, attribution or historical-evidence roles. Repository size measured 254 MiB excluding `.git` and `node_modules`.

Every disposition below is a review classification, not permission to remove or move anything.

| Classification | Candidate / evidence | References, dependency and breakage risk | Proposed disposition |
|---|---|---|---|
| **Conditional candidate** | Root `UAL1_Standard_RM.fbx` and `assets-src/animations/quaternius-ual/Universal Animation Library[Standard]/Unity/UAL1_Standard_RM.fbx` are byte-identical, 23,767,852 bytes each. | Full-repo text search found no reference outside this plan, but external DCC/user workflows are unknown; the source archive is the documented licensed copy. | Keep the source-tree copy as canonical only after owner/external-workflow review; do not delete the root copy without explicit approval. |
| **Retain** | `assets-src/.../Unreal-Godot/UAL1_Standard.glb` and `assets/models/ual-mannequin.glb` are identical (7,618,436 bytes). | Runtime model is referenced by `bench.ts`, `sandbox.ts`, tests and `assets/manifest.json`; source location and license provenance support reproducibility. | Retain both until an authorized build/copy pipeline proves the runtime asset can be regenerated and preserves notices. |
| **Retain** | Exact ambientCG texture source/runtime copies under `assets-src/textures/` and `assets/textures/` (Color/NormalGL/Roughness variants). | Bench and sandbox load runtime paths; asset manifest/license ledger cover runtime files; source layout carries original package structure. Texture maps are semantically distinct from one another. | Do not consolidate by hash alone. Any future deduplication must preserve canonical source, runtime URL mapping, manifest hashes and CC0 provenance. |
| **Retain** | `assets/models/box.glb` and `damaged-helmet.glb` duplicate fixtures in the pinned Khronos subset; the helmet also matches a vendored glTF-Transform test asset. | `packages/tools/src/copy-fixtures.mjs` reads the Khronos source; `tests/unit/{glb,pipeline}.test.ts` and manifest depend on runtime fixtures. Per-asset CC-BY terms/attribution apply. | Keep fixtures and license notices; do not promote them as game art or delete the only fixture source. |
| **Conditional candidate** | Duplicate historical screenshots, e.g. `logs/main-canvas.png` = `docs/phase-reports/evidence/main-canvas.png`, `logs/phase1-final-render.png` = report evidence, and duplicated Phase 2 screenshots. | Reports cite the evidence path; screenshot scripts write into `logs/` (`scripts/g1/shots.mjs`, `final-shot.mjs`; `scripts/g2/*`); either path may be expected by historical links. | Map all links, choose one canonical copy and update references only in a separately authorized cleanup. Preserve at least one copy of each unique historical image. |
| **Safe candidate** | `logs/box-meshopt.glb` and `logs/pipe-opt-{1,2,3}.glb` are four byte-identical generated GLBs (1,940 bytes each). | Current `tests/unit/pipeline.test.ts` writes its `pipe-opt-*` outputs to an OS temporary directory; no exact `logs/...` reference was found in current source/tests/docs. External retention is unknown; savings are only 5,820 excess bytes. | Candidate for removal or relocation to ignored scratch only after owner confirms no external evidence retention requirement; not worth risking broader log cleanup. |
| **Conditional candidate** | `.config/google-chrome-for-testing/Crash Reports/pending/` contains five `.dmp` files and matching `.meta` files plus settings. | No project-source reference found; crash data may contain sensitive/environment-specific content or be useful diagnostic evidence. | Owner/privacy/retention review first. If no incident-evidence need, exclude from future project snapshots or remove under an explicit cleanup authorization. |
| **Retain** | `data/dd.sqlite`, `data/dd.sqlite-{wal,shm}`, `data/dd-smoke.sqlite` and its `-wal`/`-shm` sidecars. | These are tracked database groups; `scripts/p6/profile-smoke.mjs:44–46` explicitly deletes the smoke database and sidecars. The current review did not inspect or export row contents. | Preserve all six files as-is. Any later migration/cleanup requires owner approval, a consistent backup/copy, integrity checks and a tested rollback. Do not run the smoke script against these files. |
| **Retain** | `logs/`, `evidence/`, `docs/phase-reports/evidence/`, `test-results/`, `artifacts/` historical outputs. | Phase reports cite these; `scripts/g1/g2/g3` can write into tracked `logs/`; `.gitignore` ignores `dist/` and `.r1-output/`, not historical `logs/`. `playwright.config.ts` defaults new E2E output to ignored `.r1-output/`. | Preserve cited evidence. Before future test runs, direct outputs to an isolated ignored folder; never overwrite historical logs casually. |
| **Investigate** | `.github-resources/` (1,941 tracked paths) and `.skills/` (12 tracked skill notes). | `PROVENANCE.md` pins sources/licenses; `packages/tools/src/copy-fixtures.mjs` directly depends on `.github-resources/gltf-sample-assets`. Other pinned resources support research/reproducibility and contain their own licenses. | Do not wholesale-remove or refresh. Keep provenance and fixture dependencies; only consider a narrower manifest/archive policy after license, offline reproducibility and all path references are reviewed. |
| **Investigate** | `artifacts/ual-mannequin-opt.glb`. | `docs/ASSET_INVENTORY.md` and `docs/TECHNICAL_DECISIONS.md` describe it as a derived meshopt decode-timing artifact, not a runtime model. | Retain until the historical evidence requirement is explicitly closed; then classify with its source asset/license and report links. |
| **Investigate** | Repeated one-byte `trial` files in vendored/source trees. | A hash group spans vendor roots and asset directories; filenames/origin do not reveal whether they are placeholders or required repository fixtures. Savings are negligible. | Inspect provenance/package conventions before any cleanup; do not remove based on matching contents alone. |
| **Retain** | Repeated workspace `tsconfig.json` files. | Identical bytes can still have different path-relative `include`/project scope in different directories. | Keep each package configuration unless TypeScript project references are redesigned and verified. |

## 7. GitHub resources and licensed-asset research (reference only)

No new repository was cloned, installed, downloaded or integrated. `.github-resources/PROVENANCE.md` records the exact local pins; external GitHub metadata/searches were read-only. Repository metadata is not a substitute for inspecting the pinned license file and any per-asset terms.

| Resource | Local pin / license evidence | Relevant use and boundary |
|---|---|---|
| [webgpu/webgpu-samples](https://github.com/webgpu/webgpu-samples) | Pinned `e040ec1a20dbbe01afed30c812e825b2639cfe5b`; BSD-3-Clause in local provenance. GitHub metadata reported not archived. | Reference adapter/device, pipeline, bind-group and WGSL patterns; not a replacement runtime or renderer. |
| [donmccurdy/glTF-Transform](https://github.com/donmccurdy/glTF-Transform) | Pinned `8e2a94a2616d293c4b503d0fb6a4b42e6ec7c62f`; MIT in local provenance; tooling is already declared. | Existing asset optimization/QC workflow. Validate output on the project’s skinned/quantized GLB fixtures before adopting any new transform. |
| [zeux/meshoptimizer](https://github.com/zeux/meshoptimizer) | Pinned `f0a684f11ead064e176775c9b796f82a55910e92`; MIT in local provenance; decoder/tooling already represented in the project. | Meshopt encode/decode and size/performance research; do not remove decoder/fixture dependencies without a supported-format audit. |
| [websockets/ws](https://github.com/websockets/ws) | Pinned `0cc9185755faa9b92b9efd566a8ee9f65fffd923`; MIT in local provenance; server dependency. | Existing transport. Use its official guidance for payload/backpressure/connection hardening; no replacement is justified without measurements. |
| [microsoft/playwright](https://github.com/microsoft/playwright) / [vitest-dev/vitest](https://github.com/vitest-dev/vitest) | Already declared; upstream metadata reported Apache-2.0 / MIT and not archived at review time. Stage 1 installed the lockfile versions. | Vitest ran with current-tree failures; Playwright smoke was blocked by a missing Chromium binary. Historical reports remain historical, not current green runs. |
| [KhronosGroup/glTF-Sample-Assets](https://github.com/KhronosGroup/glTF-Sample-Assets) | Pinned `e124e8d8d7330a5372bc2b4d00d39a4a9d7997ea`; per-model terms, no blanket license. The Box and DamagedHelmet fixture README/ledger record CC-BY 4.0. | Retain as conformance fixtures with attribution. Do not treat generic samples as basketball production assets. |
| [dimforge/rapier](https://github.com/dimforge/rapier) | Apache-2.0 metadata; evaluated but not cloned per provenance. | Optional evaluation only if the project’s recorded physics stability trigger is actually met. Do not add a physics dependency pre-emptively. |
| [guillaumeblanc/ozz-animation](https://github.com/guillaumeblanc/ozz-animation) | Pinned reference; local provenance records MIT license/header notice. GitHub top-level API metadata returned `NOASSERTION`. | Read-only animation/blending/IK reference. Review source/header notices before copying any implementation; it is not a drop-in TypeScript runtime. |

**Asset findings:** `assets-src/animations/quaternius-ual/.../License.txt` states CC0 1.0 for the Universal Animation Library. The existing `ual-mannequin.glb` is useful for rig/pipeline experiments, not a verified basketball player. `assets/licenses.json` records CC0 ambientCG material maps and per-item CC-BY Khronos sample models; `assets/manifest.json` has runtime hashes/sizes. These records must travel with any content. Read-only GitHub searches for basketball 3D/GLB/CC0 assets produced no directly verified suitable basketball asset; plausible repository candidates lacked license metadata or were unrelated sample geometry. **No production basketball model/asset is recommended from those searches.** Later acquisition requires per-asset license/redistribution/attribution/likeness review and original presentation; never use Basketball Stars/Miniclip IP.

## 8. Verification performed and limitations

**Stage 1 execution update (2026-12-11):** the owner authorized proceeding with the plan. The declared toolchain was installed locally; lint, package typechecks, unit tests, build, E2E smoke and network simulation were run individually. These tests predate the later Windows/Electron/offline scope decision; network results are retained as diagnostics, not active release acceptance. The pinned Playwright Chromium 159 binary was absent, so an isolated Chromium 158 build was used for smoke verification; this qualification is recorded below. The generated dependency/build/test artifacts are ignored (`node_modules/`, `dist/`, `.r1-output/`); no dependency manifest or lockfile was changed.

| Command/check | Outcome | Interpretation |
|---|---|---|
| Checkout identity | Branch `arena/b97876c3-dunk-dynasty`; starting HEAD `a5a81b5c4b1529bf1324ffed65ab89522b1eefe6`; shallow=true; 2,331 tracked paths; worktree clean before this Stage 1 documentation update. | Does not establish remote-history completeness. |
| `npm ci` | Successful with `PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm_config_nodedir=/usr/local npm_config_build_from_source=true npm ci`; installed 364 packages from the lockfile and compiled `better-sqlite3` using local Node headers. A default attempt first failed certificate verification for the prebuild and then tried to fetch Node headers from `nodejs.org`. | Browser download was intentionally skipped; no `package.json`/`package-lock.json` edits. This sandbox’s local-header build path is reproducible only where `/usr/local/include/node` exists. |
| `npm run lint` | **PASS**, exit 0 (`eslint packages tests --max-warnings=0`). | Static lint only. |
| `npm run typecheck` | **FAIL**, exit 2 in the final `tsconfig.tests.json` project; engine, client, server, sim, net and tools package typechecks completed before it. The test project reports absent `progression`, `profiles`, `settings-store`, `ui`, `theme`, `sfx` and `p7` modules; missing `duckEnvelope`, `panFor` and `distanceGain` audio exports; absent `Room.rttProbe()`; plus downstream implicit/unknown-type errors. | Confirms F01/F03 and documents the deferred online Phase 7 net-feel gap; do not “fix” this by removing tests. |
| `npm test` | **PARTIAL/FAIL**, exit 1: 30/34 test files pass; 227/231 tests pass. Three suites fail to load missing P6/P7 modules; `p7-netfeel.test.ts` has 4/5 tests fail (`Room.rttProbe`/server probe absent), which is a deferred online gap rather than a current-release gate. Core simulation, golden trajectories, asset pipeline, animation, production-boundary and protocol/security tests passed in this run. | Fresh current-tree evidence, not a full green suite. The test totals are from Vitest 3.2.7. |
| `npm run build` | **PASS**, exit 0. Built `app.js`, `server/index.js`, `game.js`, `bench.js` and `sandbox.js` (plus source maps) under ignored `dist/`. | Bundling succeeds; it does not typecheck the test project or prove browser/runtime behavior. The main game remains the 2D path. |
| Playwright smoke (`tests/e2e/smoke.spec.ts`) | Initial run was **BLOCKED** before test code because Playwright 1.65.1 expects Chromium 159.0.8154.6 at `/home/user/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome`. Installed test-only `@sparticuz/chromium@158.0.1` under ignored `.r1-output/` (binary 158.0.8127.0); Playwright launched it successfully. All **5/5 smoke tests pass** with `data-boot="ok-webgpu"`; pixel readback was 320×200, mean 131.43, SD 89.26. Isolated JSON: `.r1-output/stage1-baseline-browser158-smoke/e2e-results.json`. | Fresh standalone-engine WebGPU smoke evidence on one temporary Chromium build, not the exact Playwright-pinned binary or an owner-approved target device. The full E2E suite and production visual/accessibility QA remain unrun. No package manifest/lockfile change. |
| `tests/e2e/game.spec.ts` on the same temporary Chromium 158 | **2/4 pass, 2/4 fail.** Human ideal-meter shot and 6,000-tick live-play soak pass. The boot test expects visible `#p6Splash`, but the current page starts at the main menu and that splash is hidden; the bot-watch test then waits on the same hidden splash and times out before starting a match. Output: `.r1-output/stage3-game-baseline/`. | These failures expose stale Phase 6 journey assumptions in current E2E coverage; they do not test a completed bot match and are not fixed by weakening assertions. See F01/F03. |
| `tests/e2e/r3-journey.spec.ts --grep "root journey uses keyboard"` on the same temporary Chromium 158 | **PASS**, 1/1: keyboard movement/input, shot-meter flow, forfeit/results, rematch and practice path, with no page errors. Output: `.r1-output/stage3-root-journey/e2e-results.json`. | Evidence for the current **2D** local journey only; it is not a natural full match, human playtest or 3D product acceptance. |
| `DD_TEST_OUTPUT="$PWD/.r1-output/stage1-baseline" npm run net:sim` | Script exits 0 and reports `matrix ALL GREEN`; nine impairment cells completed. Each reports 100% hash convergence, zero hash misses and `finished: true`; measured RTT 39–311 ms; `driftWorst` ranges 7–454 pending inputs. The 150 ms / 5% loss cell has `driftWorst: 454`; two cells report `matchesB: 2` for a one-room test. Raw JSON: `.r1-output/stage1-baseline/net/p5-netmatrix.json`. | Historical diagnostic only under the current offline scope; not a browser/human test or offline-release gate. The “0 violations” summary is hard-coded and the ALL GREEN predicate omits backlog limits; see deferred finding F12. |
| `npm audit` / `npm audit --omit=dev` | Full tree: 8 findings (5 moderate, 3 critical), in dev tooling including Vitest/Tinypool and transitive CLI/glob/cross-spawn dependencies. Production-only audit: **0** findings. | No automatic fix applied; suggested changes include semver-major toolchain changes and need compatibility review. This is not a claim of zero risk in a development environment. |
| `npm run ci`, `npm run net:soak`, profile smoke, database migration | Not run. | CI is blocked by the known current-tree typecheck failures; network soak is deferred with online multiplayer. The Phase 6 smoke script deletes tracked `data/dd-smoke.sqlite*`; it was deliberately not run. |
| Source/path checks and SHA-256 census | Confirmed current route separation, missing P6/P7 modules, fixed server RTT/PONG handling, cleanup dependencies and duplicate counts in §§3–6. | Static evidence; no deletion or data migration. |
| GitHub resource/API checks | Read-only metadata/search/tree inspection; no asset/repository download. | Per-asset licensing must be checked at acquisition time. |
| Windows package/build, target Windows/GPU/input QA, natural full-match human gameplay feel, persistent profile behavior, security penetration and deployment | Not verified. | The standalone demo passed one Linux Chromium/SwiftShader WebGPU smoke; this does not establish Windows installation/runtime compatibility, production visuals, supported-device performance, fun, account correctness, exploitability or deployed-service behavior. |

**Original-phase claim reconciliation (current checkout, 2026-12-11):**

| Original phase area | Current status | Basis |
|---|---|---|
| Phases 1–2 — engine/runtime and assets | **PARTIAL** | Custom engine and asset pipeline exist; standalone WebGPU demo smoke passes on one temporary Chromium build. No integrated 3D match, production basketball asset set or approved Windows/GPU target matrix. |
| Phases 3–4 — deterministic simulation and offline game | **PARTIAL** | Golden/unit physics and selected 2D gameplay tests pass. A stale P6 splash assumption breaks two E2E tests; full natural human-vs-AI match completion is not verified. |
| Phase 5 — authoritative online multiplayer | **DEFERRED by current owner direction; not accepted as complete** | Source and 9-cell simulated convergence were exercised, but F12 invalidates the matrix’s zero-violation/green claim; no two-client product match acceptance. Online Phase 5 is outside the current offline release. |
| Phase 6 — product systems | **NOT VERIFIED; incomplete in this checkout** | Required progression/profile/settings/UI/audio modules and test imports are missing; visible shell markup is not functional proof. Historical completion reports are not current passes. |
| Phase 7 — visual polish (active) / online net feel (deferred) | **NOT VERIFIED as complete; visual foundations partial, online net feel deferred** | Engine/renderer code and demo smoke exist, but the main game remains 2D and the visual path is not integrated. P7 modules/APIs and the net-feel suite also remain incomplete; network-specific items are not a current release gate. Historical report totals are not current passes. |
| Original Phase 8 — final QA/release | **NOT STARTED** | This final gate requires reviewed completion of Stages 1–7 and separate release go/no-go. |

Historical `logs/*`, `evidence/*`, `docs/phase-reports/*` and completion reports are context, not current passes. `playwright.config.ts` directs default E2E output to ignored `.r1-output/`; older scripts can write into tracked `logs/`, and the golden-physics suite has an explicit regeneration mode. This Stage 1 run kept new generated output in ignored directories and did not modify tracked databases, logs, evidence, assets or package manifests.

## 9. Priority and effort summary

| Priority | Work | Effort | Gate / why it matters |
|---|---|---:|---|
| **P0** | Establish a reproducible baseline and reconcile tests/reports against this tree (F01). | M | The baseline is recorded; missing current-tree features remain explicit work, not passing claims. |
| **P1** | Package a secure, self-contained Electron Windows app and prove no network egress (F13). | M/L | Current checkout has no desktop runtime and its UI/race can open WebSockets; offline behavior is a release requirement. |
| **P1** | Integrate the custom 3D renderer with the local simulation/AI match (F02). | XL | Core vision is an original 3D offline basketball game, not a 2D canvas match plus separate demos. |
| **P1** | Rebuild local profile/progression/customization/settings/audio/UI behavior (F03). | XL | Phase 6 requirements are missing; current offline release uses local saves only. |
| **P1** | Implement a genuinely local timed Shooting Race vs AI (F11). | L | Current menu action attempts a network connection instead of launching an offline race. |
| **P1** | Validate the renderer fallback texture before relying on the 3D path (F07). | S/M | Likely validation error when the renderer fallback is used; not runtime verified. |
| **DEFERRED** | Online interpolation/ACK/RTT/reconnect/lag-compensation and network-matrix repairs (F04–F06/F12). | L/M | Out of current 100%-offline scope; retain for possible later reauthorization. |
| **P2** | Capacity/culling/allocation/device-loss/resource lifecycle and runtime integrity improvements (F08–F09). | M/L | Address based on measured Windows GPU scene counts, not guesses. |
| **P2** | Evidence-backed cleanup/deduplication (Section 6). | M | Reduce noise only after path, test, license, report and data dependencies are mapped. |
| **P0 release gate** | Original Phase 8 full audit and go/no-go (Stage 8). | L/XL | Only after Stages 1–7 are implemented, verified and reviewed. |

Deferred unless separately reauthorized: online multiplayer (including server fixes, matchmaking/private rooms and online race), accounts/OAuth, seasons/social systems, competitive ladders, team play/passing, monetization, mobile packaging and additional modes. Do not let deferred scope delay the planned 3D offline Windows core. Keyboard/mouse is the current control foundation; gamepad support is still a Windows target decision.

## 10. Dependency-aware eight-stage proposal

**Sequence:** `Stage 1 → (Stage 2 || Stage 3) → Stage 4 (after Stages 2–3) → Stage 5 (after Stage 4) → Stage 6 (after Stage 5) → Stage 7 (after Stages 2 and 4–6) → Stage 8 (after Stages 1–7 and owner review).`

Stages 2 and 3 can proceed in parallel from the Stage 1 baseline. Electron and offline-only runtime are approved; minimum Windows/architecture/GPU targets remain open. Stage 4 is the first gate requiring both the packaged runtime and stable local gameplay. Online multiplayer (F04–F06/F12 and server queue/room work) is explicitly deferred until the owner reauthorizes it.

**Current stage status (2026-12-11):** Stage 1 baseline is **COMPLETE, with a browser-version qualification** (smoke ran on Linux Chromium 158 rather than its pinned Chromium 159). Stage 2 is **scoped for** Electron/offline packaging but has not started; no Windows package exists. Stage 3 has verification-only evidence and full offline-match acceptance remains open. Stages 4–8 have not started. Online multiplayer is deferred; original Phase 8 remains unstarted.

| Stage | Maps to original phases | Priority / effort | Dependencies |
|---|---|---|---|
| 1. Current-tree baseline and requirement reconciliation | All phases / QA foundation | P0 / M | First |
| 2. Electron Windows offline runtime and licensed asset-pipeline gate | Original Phases 1–2 + Windows target | P1 / L | Stage 1; Electron/offline approved; Windows/architecture/GPU/package targets still to select |
| 3. Deterministic local gameplay and offline 1v1 vs AI | Original Phases 3–4 | P1 / L–XL | Stage 1 |
| 4. Integrated 3D offline basketball match | Original Phases 2–4 integration | P1 / XL | Stages 2 and 3 |
| 5. Offline modes, local progression, settings and audio | Original Phases 5–6, without online services | P1 / XL | Stage 4 and remaining mode/save decisions |
| 6. 3D visual/content polish and measured Windows performance | Original Phase 7 | P1/P2 / XL | Stages 4 and 5 |
| 7. Offline installer, local-save and no-network hardening | Windows release engineering | P1 / L | Stages 2 and 4–6 |
| 8. **Original Phase 8 — Final QA, Audit & Release Readiness** | Original Phase 8 | P0 release gate / L–XL | Stages 1–7 complete and reviewed |

### Stage 1 — Current-tree baseline and requirement reconciliation

- **Objective:** create an honest, repeatable baseline from this branch; reconcile the current code, tests, reports and source paths before changing behavior.
- **Work proposal:** provision the declared toolchain in an isolated environment, record exact versions and commands, run typecheck/lint/unit/build/E2E individually, capture all failures, and map each failing P6/P7 import to a real requirement. Keep fixtures/reports/data protected; direct generated output to ignored disposable directories; do not run scripts that overwrite tracked logs, regenerate golden fixtures or delete `data/dd-smoke.sqlite*` without a separate plan.
- **Acceptance gate:** exact current failures are reproducible from a clean checkout; missing tests are neither deleted nor represented as passing; no historical evidence/database changes; Phase 6/7 claims are marked VERIFIED/PARTIAL/NOT-VERIFIED based on current source and actual runs.
- **Deliverable:** baseline matrix, dependency/output plan and owner-approved prioritized implementation scope. The owner authorized proceeding with the plan, selected Electron/Windows desktop, and deferred online multiplayer; minimum Windows/architecture/GPU support, installer/build details, local race rules and controls in §11 remain due before their dependent stages.
- **Execution status (2026-12-11): COMPLETE — baseline only, with a browser-version qualification.** Lockfile dependencies, lint, package/test typecheck, unit tests, build, the full engine-demo smoke file (5/5 on Chromium 158.0.8127.0), and a nine-cell network simulation were executed; exact failures and gaps are recorded in §8/F01–F12. The Chromium 159.0.8154.6 binary pinned by Playwright is still absent, so the alternate browser smoke is qualified evidence, not the target-device gate. No implementation or cleanup was performed as part of Stage 1.

### Stage 2 — Electron Windows offline runtime and licensed asset-pipeline gate

- **Objective:** package the current TypeScript game in the owner-selected Electron shell for Windows and prove it launches and plays without internet, a local development server or remote assets; preserve the custom engine and prepare the licensed 3D pipeline.
- **Work proposal:** add a minimal hardened Electron main/preload, serve only bundled files through a secure local app scheme, keep Node integration disabled in the renderer, deny external navigation and block all `http(s)`/`ws(s)` requests. Expose an explicit offline flag to the client so online/private-room controls are not rendered in the package. Do not bundle/start the multiplayer server. Bundle the local client/assets and choose an installer/build tool; record exact Electron/Chromium versions and license notices. Select minimum Windows version/architecture and GPU class. Exercise F07 missing-texture behavior, F08 capacity, device-loss/resize/teardown, GLB/meshopt/skin/animation compatibility and manifest/license checks; existing UAL/fixtures are not production sports art.
- **Acceptance gate:** Electron desktop package starts from a clean Windows install while disconnected, reaches local 1vAI/practice, needs no internet or server, makes zero outbound attempts, renders the chosen 3D smoke scene without errors on named Windows/GPU targets, and contains only licensed local assets. Install/relaunch/uninstall and GPU/fallback policy are documented. Browser-only smoke is diagnostic, not Windows acceptance.
- **Dependency:** Stage 1; Electron and offline scope are approved. Minimum Windows version, architecture, GPU class and installer format/build tool remain decisions in §11; Windows build verification needs a Windows runner.
- **Preliminary verification (2026-12-11, not Windows acceptance):** the standalone engine demo passed all five `smoke.spec.ts` checks on Linux Chromium 158.0.8127.0 with SwiftShader. This sandbox has no Windows runtime/Wine/SDK, so there is no Electron or Windows-package evidence yet.

### Stage 3 — Deterministic gameplay and offline 1v1 vertical slice

- **Objective:** verify and complete deterministic local simulation/control/gameflow using `packages/sim` as the single gameplay-rules source for the local client and AI. The separately retained online server may continue to consume this library, but it is not packaged or run in the offline release.
- **Work proposal:** test seeded movement and control, ball flight/contact, possession, shooting meter, contest, steals, blocks, fakes/crossovers/step-back, layups/dunks, match clock, OOB, results/rematch, AI difficulty and replay. Add bounded fuzz/property cases, finite-state coverage and human feel tests; address any bugs only when reproduced. Keep the current 2D path as a diagnostic if useful, not as the final product definition.
- **Acceptance gate:** repeatable golden/replay hashes; no NaN/tunneling/FSM violations under agreed tests; a real human can complete an offline match against AI and reach results/rematch; seeded balance and shot distributions are measured and reviewed. Subjective “fun” requires owner playtest, not bots alone.
- **Dependency:** Stage 1; can proceed alongside Stage 2.
- **Execution status (2026-12-11): IN PROGRESS — verification only.** The current 2D keyboard/practice/results journey passed one E2E check; the human-meter shot and 6,000-tick soak passed. Two tests in `game.spec.ts` failed because they wait for a hidden P6 splash; a natural full human-vs-AI match remains unverified. No simulation/gameplay implementation changes are claimed.

### Stage 4 — Integrated 3D offline basketball match

- **Objective:** map local simulation state into the project-owned WebGPU scene so the 3D match is a playable Windows desktop experience, not a separate demo.
- **Work proposal:** build a one-way presentation adapter from local `Game`/simulation state to player rigs, ball transform/spin, court/hoop, camera, animations, effects and HUD; rendering must not mutate gameplay state. Reuse `sandbox.ts`, `bench.ts`, `Renderer`, GLB parser and `packages/sim` where suitable. Keep network code out of the packaged offline path; the 2D client may remain a diagnostic during transition.
- **Acceptance gate:** one Windows game client supports a complete offline human-vs-AI 3D match through results/rematch; presentation is consistent; simulation hashes/results are unchanged by rendering; no internet/server required; WebGPU validation, resize and repeated-match resource tests pass on named Windows/GPU targets.
- **Dependencies:** Stages 2 and 3.

### Stage 5 — Offline modes, local progression, settings and audio

- **Objective:** complete the offline product journey and missing Phase 6 systems inside the packaged game.
- **Work proposal:** provide functional menu/mode selection, local 1v1 vs AI, AI watch, practice drills and a separate timed Shooting Race vs AI with positions, retrieval, timer and scoring. Add local profile/history, XP/unlocks/rewards, customization applied to 3D appearance, keybind/quality/reduced-motion/accessibility settings, results/rematch and integrated SFX/music/ambience/mix. Persist only on-device; no accounts, ranked online data, cloud save, queue, remote assets or service calls. Isolate saves in Electron userData and test backup/restore without touching tracked databases.
- **Acceptance gate:** every visible control works in the Windows runtime; keyboard journey to gameplay/results/rematch/practice/race works offline; local progress/settings survive restart; audio unlock/mute/mix works; no HTTP(S)/WebSocket request is attempted. Race rules need owner acceptance before implementation is called complete.
- **Dependencies:** Stage 4 and remaining decisions on race rules, local-save behavior and input.

### Stage 6 — Original Phase 7 visual polish and measured Windows performance

- **Objective:** deliver licensed visual/content polish in the integrated 3D match and prove budgets on named Windows devices.
- **Work proposal:** refine court/hoop materials and lighting; add licensed/original basketball character and ball content, animation transitions/reactions, camera beats, net/score/defense VFX, UI motion and sound feedback; expose quality settings. Re-profile CPU/GPU/frame-time/memory/load after 3D integration; establish scene budgets from real Windows GPUs rather than historical 2D timings. Validate manifest/license/attribution for every shipped asset. Preserve sources, test fixtures and reports.
- **Acceptance gate:** owner-reviewed visual lift in offline 3D gameplay; named-device budgets and repeated-match memory/resource behavior meet agreed targets; no gameplay/hash regression; asset/license manifest passes. No network measurements are required for this offline release.
- **Dependencies:** Stages 4 and 5. The Phase Plan’s four-court/four-plus-ball content direction remains an art-budget target, not a claim about current assets.

### Stage 7 — Offline installer, local-save and no-network hardening

- **Objective:** make the Electron Windows build robust as a self-contained offline product before the original final QA gate.
- **Work proposal:** create a reproducible Windows installer/package for the approved target architecture(s) and a clean-install/uninstall path; configure CSP/navigation/session policies; disable update checks and block `http(s)`, `ws(s)`, telemetry, cloud and external URLs; verify assets/audio/licenses are included; prove first launch, gameplay, local progress save/reload and restore while disconnected. Review local data paths, corruption handling, backup/rollback and package notices. Perform only separately approved cleanup from §6.
- **Acceptance gate:** install from a clean machine with networking disabled; complete the required offline 3D and mode journeys; observe zero outbound runtime attempts across launch, menus, gameplay, save and shutdown (including updates/telemetry); saves remain local and recoverable; no development server or separately deployed Node service required; build provenance and rollback instructions reproduced from a clean clone. Windows-specific checks must run on an actual Windows runner/device.
- **Dependencies:** Stages 2 and 4–6; minimum Windows version/architecture/GPU target and installer format decision.

**Deferred online backlog (not in the current release stages):** authoritative online 1v1, matchmaking/private rooms, RTT/reconnect/interpolation/lag-compensation (F04–F06), network-matrix repair (F12), server deployment, and online race. Preserve the current source and tests; do not remove or mark these features complete. Resume only with separate owner reauthorization.

### Stage 8 — **Original Phase 8: Final QA, Audit & Release Readiness**

- **Objective:** perform the original final functional, technical and visual audit only after Stages 1–7 are complete, evidenced and reviewed (`docs/PHASE_PLAN.md:198–208`; `README.md:683–695`). This stage is not started by writing this plan.
- **Work proposal:** complete every-control/mode/settings/local-progression audit; physics golden and 1,000-trajectory fuzz; Windows OS/GPU/input matrix; offline launch/gameplay test with airplane mode and instrumented zero outbound requests; local-save corruption/backup/restore; security/privacy/dependency/license audit; clean-install/uninstall/play verification; known-issues list and rollback instructions. Produce a final VERIFIED/PARTIAL/NOT-VERIFIED claim matrix and evidence bundle. Online network soak/reconnect tests remain deferred unless the owner restores online scope.
- **Acceptance gate:** no open P0/P1 issues or explicitly owner-accepted exceptions; a clean Windows install reproduces the offline game with networking disabled; every required mode works with local assets and local saves; zero internet/service dependency or outbound runtime requests; required audits have evidence; owner approves release go/no-go. A successful build alone is not acceptance.
- **Dependencies:** completed and reviewed Stages 1–7, explicit owner authorization and named Windows/GPU/input targets.

## 11. Decisions required before the relevant stage

1. For the Electron Windows game, which minimum Windows version and architecture(s), GPU class, installer format/build tool should be supported, and is WebGPU mandatory or does the offline release need a fallback? (Electron is selected; no multiplayer server is part of the current offline package.)
2. What is the approved first-production art direction and budget? May the current CC0 UAL mannequin remain a prototype only, or should new licensed/commissioned basketball-specific characters and animations be sourced?
3. What exact timed Shooting Race rules are wanted (positions, scoring/racks, ball retrieval, tie/end conditions, and whether play is simultaneous)?
4. What local-save behavior is desired (single profile per Windows user vs multiple local profiles, and whether uninstall should preserve saves)? No accounts, cloud save or remote identity are in the current scope.
5. For the first Windows release, is keyboard/mouse sufficient, or is gamepad support required?
6. Which unreferenced generated diagnostics (especially browser crash dumps and duplicate logs) may be excluded from future source snapshots? Historical reports, licenses and database evidence remain protected until explicitly reviewed.

## 12. Current continuation gate

The owner selected an Electron Windows game and directed that the current release run 100% offline; online multiplayer is deferred, not removed from the repository or marked complete. Stage 1’s baseline is **complete with qualification**: the five standalone-engine smoke checks passed on Linux Chromium 158.0.8127.0, while Playwright’s pinned Chromium 159.0.8154.6 remains absent. These results are diagnostic, not Windows acceptance. Stage 2 is the planned Electron/offline packaging stage; no package or zero-egress test exists, and no implementation or build was requested or performed in this plan revision. Minimum Windows version/architecture, GPU target and installer format remain open; this Linux sandbox has no Windows runtime/SDK. Stage 3 is verification-only: selected 2D journey/gameplay checks pass; two older E2E cases wait for a hidden P6 splash, the current “vs AI” race opens a WebSocket, and full offline human-vs-AI match completion is still open. The live preview remains the current 2D match at `/` and separate 3D engine demo at `/dev-engine.html`.

Stage 2 and 3 may proceed in parallel; defer network features unless the owner reauthorizes them. Preserve licensing, databases, historical evidence and cleanup safeguards. **Original Phase 8 remains unstarted and must wait until Stages 1–7 are complete and reviewed, with a separate offline release-readiness go/no-go.**
