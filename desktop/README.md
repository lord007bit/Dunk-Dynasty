# Electron offline shell (Stage 2, in progress)

The owner selected Windows 10+ x64, WebGPU with an OpenGL fallback, GitHub-hosted Windows CI, and electron-builder 26.18.0 with an x64 NSIS installer; updates are disabled. The renderer build/security shell and package configuration remain initial implementation only. Windows CI built a QA NSIS installer and silently installed, launched and uninstalled it successfully on Windows Server 2022; this is not a signed production installer or retail Windows 10/GPU acceptance.

## Local development

- `npm run build:desktop` writes a renderer-only build to ignored `dist/desktop/app/`.
- `npm run electron:install` installs the pinned Electron binary for the development host when needed.
- `npm run desktop` rebuilds that output and launches Electron.
- `npm run test:desktop` builds/stages the offline renderer-only app, tests its URL policy, exact staged-file allowlist and approved builder settings, then runs the existing GLB/meshopt/animation/manifest/license tests (not the full unit suite).
- `npm run stage:desktop-package` creates the isolated `.r1-output/desktop-package/` app directory; it contains only `desktop/{main.cjs,preload.cjs,security.cjs}`, `dist/desktop/app/`, and a minimal `package.json` (no server, workspaces or `node_modules`).
- `npm run test:desktop-assets` runs only that existing asset-pipeline subset.
- `npm run test:desktop-electron` launches the real Electron app and audits blocked external origins; run after `npm run electron:install` on a host with a graphical session (the Windows CI job uses this path).
- `npm run package:desktop:win` builds the approved x64 NSIS installer after staging the minimal app. The build configuration pins Electron 45.7.0, uses ASAR, disables publishing (`publish: null` and `--publish never`), and has no updater dependency/code. Its QA manifest uses version `0.0.0`; it is not a release version or a claim of signed/accepted production packaging. Run on Windows x64. GitHub-hosted Windows Server 2022 produced the QA installer in CI; the local sandbox still lacks Electron's runtime, so it cannot produce or launch it.
- `.github/workflows/desktop-windows-smoke.yml` passed in [run 48844154885](https://github.com/lord007bit/Dunk-Dynasty/actions/runs/48844154885) on GitHub-hosted Windows Server 2022 x64: source Electron and packaged executables passed the local match/practice offline smoke; the x64 NSIS QA installer built, silently installed, launched and uninstalled; the installer and audit log were uploaded. This is not retail Windows 10 or target-GPU acceptance.
- `npm run e2e:desktop` runs a browser diagnostic against the offline renderer bundle using a static-only test server (not the multiplayer server); this is not an Electron or Windows acceptance test. Install Playwright's Chromium first, or set `DD_CHROMIUM_PATH` to a diagnostic Chromium executable.
- `DD_DESKTOP_DEVTOOLS=1` enables DevTools for local diagnosis only.

The desktop build includes the 2D game entry and licensed runtime `assets/` tree. It does not copy the browser engine demo, bench, sandbox, or server bundle. The current app therefore remains a 2D/local-game shell; Stage 4 is still required for the integrated 3D match, and the local timed race remains future Stage 5 work.

## Offline boundary

The renderer is served from the secure local `app://dunk-dynasty/` scheme. The Electron main process allows only that exact origin, blocks all other renderer requests, denies external navigation/popups/downloads/permissions, and applies a restrictive CSP. The preload exposes only a read-only offline runtime marker, not Node or IPC APIs. The desktop-only build transform removes the `@dd/net` client import, `NetGame` WebSocket implementation, and online menu handlers; build-output tests assert those network markers are absent. The packaged HTML also hides queue/private-room controls and the current race entry (whose normal browser implementation remains WebSocket-backed). Online source and tests remain in the repository for deferred multiplayer. The Windows Server 2022 run instrumented the source, `win-unpacked`, and silently installed app during local match/practice; those exercised flows recorded no non-app request or WebSocket attempt. This is not full-product egress proof: complete all-mode, save/restart, shutdown, airplane-mode, retail Windows 10 and GPU/fallback acceptance separately. The race must be implemented locally before it is exposed in a later offline release.

## Version and release limits

- Electron dependency: **45.7.0**, pinned exactly. Its npm package requires Node.js `>=22.12.0` for desktop development tooling; the repository's existing Node engine range has not been raised.
- The Electron binary could not be fetched in this sandbox: GitHub release metadata is reachable, but the runtime ZIP redirects to `objects.githubusercontent.com`, outside the sandbox’s allowed outbound hosts. The shell therefore has not launched locally; Windows CI did launch it, but the embedded Chromium version has not yet been recorded.
- Windows 10+ x64 is the selected target. WebGPU is the desired primary backend with an OpenGL fallback; no minimum GPU class has been selected. The implementation interpretation to validate is a WebGL2/OpenGL-capable renderer fallback in Chromium, not the current 2D game path and not a forced software-rendering flag. The present Electron package remains 2D and does not yet implement either integrated 3D backend/fallback. A Windows Server 2022 GitHub Actions smoke job passed; it is not retail Windows 10/GPU acceptance. A QA NSIS installer exists as a short-lived workflow artifact, but no production signing/notices or target-device acceptance exists. Gamepad support is a separate later decision.
- Electron's package license is MIT. Before shipping, the packaged Electron/Chromium third-party notices must be included and verified from the downloaded runtime; no installer notices have been assembled yet.
