# Electron offline shell (Stage 2, in progress)

The owner selected Windows 10+ x64, WebGPU with an OpenGL-capable fallback, GitHub-hosted Windows CI, and electron-builder 26.18.0 with an x64 NSIS installer; updates are disabled. The Electron shell remains a QA package, not a signed production release. The default packaged route is still the local 2D game; a separate, bundled 3D graphics diagnostic now exercises the engine renderer without enabling online code.

## Local development and verification

- `npm run build:desktop` writes the renderer-only output to ignored `dist/desktop/app/`.
- `npm run electron:install` installs the pinned Electron binary for the development host when needed.
- `npm run desktop` rebuilds the offline output and launches Electron.
- `npm run test:desktop` builds/stages the offline app, checks renderer/security/package allowlists and network-code exclusion, runs backend math/texture/capacity regression tests, then runs the GLB/meshopt/skin-animation/manifest/license-pipeline tests.
- `npm run test:desktop-renderer` runs the backend/capability regression subset directly.
- `npm run test:desktop-assets` runs the existing GLB, meshopt, animation, manifest and license-pipeline subset.
- `npm run stage:desktop-package` creates `.r1-output/desktop-package/`; it contains only `desktop/{main.cjs,preload.cjs,security.cjs}`, the allowlisted renderer/assets, and a minimal `package.json` (no server, workspaces or `node_modules`).
- `npm run test:desktop-electron` launches the real Electron app, exercises local match/practice, then opens the packaged WebGL2 graphics diagnostic and checks pixels, object-capacity clamping, resize, teardown, and zero external HTTP(S)/WebSocket attempts. Run after `npm run electron:install` on a host with a graphical session; Windows CI runs the source, unpacked and silently installed app paths.
- `npm run e2e:desktop` runs static-only Chromium diagnostics for the offline 2D path, automatic WebGPU-device-loss fallback where available, and forced WebGL2 output/context-loss/resize/capacity/teardown. This is browser evidence, not Electron or target-device acceptance. Install Playwright Chromium first or set `DD_CHROMIUM_PATH` to a diagnostic browser executable.
- `npm run package:desktop:win` builds the approved x64 NSIS installer after staging. It requires the pinned Electron distribution's `LICENSE` and `LICENSES.chromium.html`, copies them into `assets/legal/`, and writes `runtime-notices.json`; it fails rather than emitting an installer if either notice is missing or Electron's package version differs from the pin. The build pins Electron 45.7.0 and electron-builder 26.18.0, uses ASAR, disables publishing (`publish: null` and `--publish never`), and includes no updater. The `0.0.0` manifest is for smoke testing only.
- Historical run [48845198192](https://github.com/lord007bit/Dunk-Dynasty/actions/runs/48845198192) passed source, unpacked and installed Electron smoke plus x64 NSIS install/launch/uninstall for the earlier 2D package. It predates the current renderer and runtime-notice changes and is not their acceptance evidence.
- `DD_DESKTOP_DEVTOOLS=1` enables DevTools for local diagnosis only.

The offline package includes `index.html`/`game.js` for local 2D play plus `engine-smoke.html`/`engine-smoke.js`, the licensed local `assets/` tree, and `third-party-notices.html`. Both game/diagnostic routes link to that page; the page exposes `assets/licenses.json` plus the embedded Electron and Chromium notice files. `npm run test:desktop-electron` visits the page, reads the local asset-license manifest, verifies both bundled runtime notices, and records the Electron/Chromium runtime versions and notice-file sizes in `.r1-output/desktop-runtime/runtime-versions.json`. The Windows workflow preserves that JSON as an artifact. The diagnostic accepts `?renderer=webgpu` or `?renderer=webgl2` to select a backend for tests. Its scene uses the existing procedural and GLB fixtures; it is not an integrated basketball match or production art. Desktop build tests require both bundles to exclude the WebSocket/network client. The normal browser build and deferred online source remain unchanged.

## Renderer behavior and limits

- **Primary:** existing WebGPU forward PBR renderer. The missing-texture fallback now uses `GPUTextureUsage.COPY_DST`; a browser WebGPU regression exercises material binding and render submission.
- **Fallback:** WebGL2 (OpenGL ES 3.0) uses the same scene graph, 8-float mesh layout, transforms, material values and retained image pixels. It provides forward PBR-lite, directional/hemisphere lighting, textures/normal maps/roughness maps, debug lines, CPU skinning, capacity bounds and WebGL context restoration. The fallback intentionally omits the WebGPU shadow-map path and its specialized pipelines; visual equivalence is not claimed.
- **Lifecycle:** the WebGPU renderer retains CPU mesh/material source data and exposes `device.lost`; the app replaces the WebGPU-bound canvas and reuploads scene meshes into WebGL2 when the device is lost. The WebGL2 backend recreates programs, buffers and textures after `webglcontextrestored`. Both backends clamp one frame to 240 renderables. The WebGPU uniform ring reserves 128 KiB per frame for up to 240 shadow and 240 forward object slices; readback passes get a fresh ring slice.
- **Evidence:** the available Linux Chromium 158 diagnostic passed WebGPU pixel smoke, missing-texture submission, capacity clamping, and WebGL2 render/resize/context-loss-restoration/teardown. The WebGPU-to-WebGL2 handoff was exercised by explicitly destroying the test device; this is a lifecycle regression, not a physical-device-loss trial. It does not establish Windows 10, actual Windows GPUs, driver stability, performance, visual parity, or a minimum GPU class.

## Offline boundary and packaged routes

The Electron main process serves only the exact secure local `app://dunk-dynasty/` origin and blocks other renderer requests, external navigation, popups, downloads and permissions. The preload exposes only a read-only offline marker, not Node or IPC APIs. Desktop-only transforms remove the online game client and the engine diagnostic's network diagnostics import; the staged output tests assert that WebSocket/network markers are absent. The diagnostic's assets are loaded only from the local app scheme.

The default game route hides network/private-room and race actions; the race remains hidden because the browser implementation is still server-backed. The web build and online source/tests remain intact for future reauthorization. Local browser/Electron checks are not full airplane-mode acceptance. Complete all modes, save/restart/shutdown behavior, retail Windows 10, target-device GPU/fallback, asset notices and production installer signing separately.

## Version, target, and release limits

- Electron dependency: **45.7.0**, pinned exactly. Its npm package requires Node.js `>=22.12.0` for desktop development tooling; the repository engine range has not been raised.
- The Electron runtime ZIP could not be fetched in this sandbox because its GitHub release download redirects to `objects.githubusercontent.com`; Windows CI previously downloaded and launched Electron.
- Windows 10+ x64 is selected. WebGPU is primary with WebGL2/OpenGL ES 3 fallback; no minimum GPU class has been selected. Windows Server 2022 CI is useful smoke evidence but is not retail Windows 10/GPU qualification. Actual support claims must be bounded by named-device tests.
- The Windows Electron smoke now records `process.versions` (including Chromium), bundled notice presence, and launch mode in a preserved artifact, but the updated workflow has not yet run, so no current Windows version/notice evidence is claimed. Electron is MIT-licensed; installer signing, release notices and production versioning remain open.
