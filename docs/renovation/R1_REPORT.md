# R1 — Project Baseline & Reproducibility

**Date:** 2026-12-03

**Scope/status:** R1 implementation completed for owner review, with the browser-execution limitation below. This is a baseline, not a clean release or an R2 authorization. Original Phase 6 and Phase 7 source gaps remain intentionally unresolved. No original Phase 8 work was started.

## 1. Assessment against R1 acceptance

- **Completed:** reproducible lockfile installs in two separate copies; isolated lint, typecheck, unit and build runs; portable animation fixtures; test/build output protection; inventory and classified outstanding failures; evidence byte checks. The same measured failures reproduce at both paths and no test was deleted or made to pass with a fake implementation.
- **Qualified:** the scoped Playwright command was actually executed in both copies, but all five selected smoke tests failed at browser launch because the pinned Chromium executable is absent. Thus browser behavior, GPU rendering and E2E success are **not verified**. The network restrictions prevent assuming the usual browser download is available. Repeat on a machine with Playwright's matching browser and dependencies before treating browser coverage as established.
- **Acceptance judgment:** R1's reproducible-diagnostics and protected-baseline criteria are met, **with the above browser execution limitation explicitly open for owner review**. A full green typecheck/test suite was deliberately not an R1 gate: missing original Phase 6/7 functionality belongs to R4/R6. This assessment does not waive those failures or claim a playable, secure or release-ready product.

## 2. Actual environment and dependency baseline

Linux x64; Node **22.22.3**, npm **10.9.8**, Python **3.11.2**; `package.json` requests Node `>=20` and npm lockfile v3 pins the dependency graph. `package-lock.json` SHA-256: `3991a5c2ace1f53bd7829dafe454b341238b78932cdc1013cddb0f8158e48ae9` before and after; 467 lockfile package entries. No package versions were upgraded or added.

| Locked package | Version |
|---|---:|
| TypeScript | 5.9.3 |
| Vitest | 3.2.7 |
| Playwright test / playwright-core | 1.65.1 |
| esbuild | 0.25.12 |
| ESLint | 9.39.5 |
| better-sqlite3 | 12.11.1 |
| ws | 8.23.0 |
| meshoptimizer | 0.22.0 |
| glTF Transform CLI / core | 4.5.1 |
| gl-matrix | 3.4.4 |

Two independent full worktree copies (including the R1 changes and historical evidence, excluding `.git`, dependencies and generated output) were made at `/tmp/dunk-r1-vfuCBU/path-a/project` and `/tmp/dunk-r1-vfuCBU/other/path-b/project`. Each received its own `npm ci --no-audit --no-fund`; generated logs stayed in the temporary parent, not the repository. These `/tmp` paths are run-specific and not permanent deliverables.

- The initial ordinary install in A **failed**: `better-sqlite3`'s prebuilt download reported a certificate error; fallback `node-gyp` could not fetch `node-v22.22.3-headers.tar.gz` from `nodejs.org` (`ECONNRESET`).
- Retrying **both** independent installs with `npm_config_nodedir=/usr/local npm ci --no-audit --no-fund` **succeeded**, 364 packages each. `/usr/local/include/node/node_version.h` reports the matching 22.22.3 headers; native compilation used local `make`, `g++` and Python. This workaround is environment-specific, not a requirement to hard-code `/usr/local` on other systems. npm warned that `prebuild-install`, `glob`, and this locked ESLint release are deprecated; no audit or security conclusions are implied by `--no-audit`.
- No package manager upgrade, manual native binary substitution, browser installation, or database migration was performed.

## 3. Meaningful modifications

1. **Portable fixtures:** `tests/unit/anim.test.ts` and `anim-pose.test.ts` resolve the existing UAL source under the checkout. CesiumMan uses the existing `assets/models/cesium-man.glb`; the pinned sparse `.github-resources/gltf-sample-assets` contains Box and DamagedHelmet, not CesiumMan. UAL source and runtime copies have identical SHA-256 `69591853d817488edaa8fd9bf8fc1d821eaeaf789f8627b3cd23b41c4ed67997`.
2. **Non-destructive default test:** `npm test` runs Vitest directly against checked-in fixtures. It no longer automatically runs the fixture/audio/manifest generators, which could create or overwrite tracked assets. Those manual tools remain available; missing fixtures fail rather than being silently fabricated.
3. **Temporary unit output:** `pipeline.test.ts` and `meshopt.test.ts` use unique OS temporary directories, cleaned after the suite. `manifest-gen.mjs` supports `DD_MANIFEST_OUTPUT`; the manifest idempotence test generates twice into its own temp directory. The explicit standalone generator still defaults to `assets/manifest.json`, so inspect and use the override for non-destructive diagnostic runs. The golden suite reads the checked-in expected file normally; `GOLDEN_REGEN=1` now requires an explicitly different `DD_GOLDEN_OUTPUT`, preventing the usual accidental overwrite. Review any regenerated values before a separately authorized fixture update.
4. **Isolated browser and server output:** Playwright results, screenshots, performance output and evidence captures go to per-test paths under `.r1-output/playwright`; JSON goes to `.r1-output/e2e-results.json`. `DD_TEST_OUTPUT` can select another disposable root. Playwright no longer silently reuses a server already on port 4173. The server's default client-log location is `.r1-output/server-logs`, overridable by `DD_LOG_DIR`; the dedicated network E2E server is directed to the test output root. A probe verified both default and explicit log paths. Historical `logs/`, `evidence/`, `test-results/` and phase-report evidence are not test destinations.
5. **Build/harness output:** the existing build still produces `dist/` and does not generate assets; `.gitignore` now ignores `dist/`, `node_modules/`, and `.r1-output/` without untracking existing evidence. Verification used isolated checkouts. The net-sim bundle and results are directed to `.r1-output` and its child server uses the current checkout instead of `/home/user`; only the harness bundle was tested, not the multiplayer simulation. The historical optional download script now uses `.r1-output/downloads` rather than an absolute asset path; only syntax was checked, and no download was performed.
6. **Documentation:** this report and a small R1 status entry in `plan.md`. No gameplay, server security, networking behavior, 3D integration, Phase 6/7 features or original Phase 8 was implemented.

## 4. Execution results

Commands were run in both paths after R1 code changes. `typecheck` checks all six package projects before `tsconfig.tests.json`; the package checks got through and the test-project check reported the errors below.

| Command / check | Path A | Path B | Result and limitation |
|---|---:|---:|---|
| `npm_config_nodedir=/usr/local npm ci --no-audit --no-fund` | 0 | 0 | 364 packages installed per copy; initial A attempt without local headers failed as described above. |
| `npm run lint` | 0 | 0 | Existing ESLint rules pass. |
| `npm run typecheck` | 2 | 2 | 30 test-project diagnostics; missing Phase 6/7 modules/audio exports, dependent inference errors, and absent `Room.rttProbe`. |
| `npm run test` | 1 | 1 | Each: **27 passed, 4 failed test files (31)**; **184 passed, 4 failed tests (188)**. Three files fail during collection, so their uncollected test cases are not included in the 188 count. |
| `npx vitest run tests/unit/anim.test.ts tests/unit/anim-pose.test.ts tests/unit/pipeline.test.ts` | 0 | 0 | Three files, **37 passed tests** each; path and asset pipeline coverage. The final full run also includes these and `meshopt.test.ts`. |
| `npm run build` | 0 | 0 | 15 generated files in each isolated `dist/`; relative filenames and SHA-256 matched byte-for-byte across paths. This is not evidence that missing modules or browser journeys work. |
| `npm run e2e -- tests/e2e/smoke.spec.ts --retries=0` | 1 | 1 | Five selected tests each fail at launch: executable `/home/user/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome` is missing. Tests did not reach their page assertions. The A command was repeated after the server-log change with the same result. |
| esbuild bundle of `packages/tools/src/net-sim.ts` to `.r1-output/net-sim.mjs` | 0 | 0 | Bundle only; no net matrix, soak or gameplay run. |
| `node --check scripts/g1/itch-download.mjs` | 0 | not run | Syntax only, no network/download execution. |
| protected-file SHA-256 comparison | 0 | 0 | 2,107 tracked evidence/resource files matched the pre-run inventory in both copies. |

A focused server probe in A started the built server on port 43173, sent one synthetic `/api/client-log` POST, received HTTP 204 and verified the synthetic line in the default and custom disposable directories. It did not test server security or live multiplayer. Golden-physics baseline output: `220 scenarios: makes=85 misses/bricks=18 steals=40 blocks=21 mismatches=0`. A deliberate `GOLDEN_REGEN=1` run without an output path failed with the new guard; an explicit disposable `DD_GOLDEN_OUTPUT` run passed. Regeneration is not evidence that new golden values have been approved.

Representative actual full-suite failures, identical in both paths:

```text
FAIL tests/unit/p6-progression.test.ts — Cannot find module ../../packages/client/src/ui/progression
FAIL tests/unit/p6-settings-audio-ui.test.ts — Cannot find module ../../packages/client/src/ui/settings-store
FAIL tests/unit/p7-visuals.test.ts — Cannot find module ../../packages/client/src/game/p7
FAIL tests/unit/p7-netfeel.test.ts — four failures: room.rttProbe is not a function / missing probe frame
Test Files  4 failed | 27 passed (31)
     Tests  4 failed | 184 passed (188)
```

Typecheck separately identifies absent `ui/progression`, `ui/settings-store`, `ui/ui`, `ui/theme`, `game/sfx`, `game/p7`, `server/profiles`, and audio exports `duckEnvelope`, `panFor`, `distanceGain`, plus four `Room.rttProbe` references and dependent implicit-any/unknown diagnostics. Collection stops at the first missing import in each file; the list above is not a claim that only those three imports are absent. Historical reports also name `game/p6` and `game/mix`, which are absent but not directly listed by this typecheck. Reassess all diagnostics after reconstruction rather than assuming every secondary type error will disappear.

`npm run ci` was **not** run: it short-circuits at the known failing typecheck and would not exercise later steps. Its constituent lint/typecheck/test/build commands were independently run as above; only scoped E2E was attempted. Full E2E, multiplayer matrix/soak, real-device GPU/performance, production build deployment, security tests and R7 release audit were **not** run.

## 5. Source, test and asset inventory

Counts below refer to tracked paths before this report (not an assertion of completeness or license suitability). See `plan.md` §§1–15 for deeper architecture, findings, assets, provenance and historical investigation; that completed GitHub search was not repeated in R1.

| Area | Inventory / baseline role |
|---|---|
| `packages/` | 90 tracked paths: `engine` (WebGPU, ECS, assets, animation, audio), `sim` (deterministic basketball/AI/replay), `net` (binary client/protocol), `server` (authoritative rooms/static server), `client` (2D match and separate 3D sandbox/bench), and `tools` (pipeline/net harness). Preserve original Phase 1–5 foundations. |
| `tests/` | 43 tracked paths: 31 unit `.test.ts` files, 11 E2E `.spec.ts` files, and a golden fixture. Existing Phase 6/7 tests are retained as behavioral evidence. |
| `assets/` | 25 tracked paths: manifest and license ledger, four model GLBs, one audio fixture, texture sets. Manifest lists 24 files including the ledger; the ledger has 23 asset entries. `pipeline.test.ts`'s ledger coverage passes; that is not a comprehensive commercial-rights audit. |
| `assets-src/`, `artifacts/` | 30 source-art paths and one derived tracked artifact; original UAL, textures and source licenses retained. Distinct runtime copies may be required. |
| `.github-resources/`, `.skills/` | 1,944 tracked reference paths and 12 skill documents. `PROVENANCE.md` and `.skills/qa-testing-evidence/SKILL.md` were used; the sparse glTF reference includes Box/DamagedHelmet only. |
| `docs/`, `logs/`, `evidence/`, `test-results/` | 36, 50, 9 and 4 tracked paths respectively, including original Phase 1–7 reports, historical results and error artifacts. Historical claims remain historical, not new R1 test results. |
| `data/` | Six tracked SQLite main/WAL/SHM files in two groups; protected exactly as described next. |

## 6. Database schema inventory and preservation

R1 read each main/WAL as bytes, validated the WAL header and every frame checksum/salt, overlaid only committed frames in memory, adjusted journal header bytes **in memory only**, and opened the result with SQLite `deserialize()` into `:memory:`. It did not open the originals through SQLite, expose row values or write database files. `PRAGMA integrity_check` returned `ok` for both in-memory snapshots. The main WAL has 385/385 committed valid frames, the smoke WAL 10/10; these are historical evidence, not source code or a current persistence implementation.

Both snapshots contain the same broad schema:

| Table | Columns (type / key / defaults) | Rows in main / smoke snapshot |
|---|---|---:|
| `profiles` | `name TEXT` primary key; `xp INTEGER NOT NULL DEFAULT 0`; `elo_1v1`, `elo_race` INTEGER NOT NULL DEFAULT 1000; `wins`, `losses`, `matches` INTEGER NOT NULL DEFAULT 0; `created_at`, `updated_at` INTEGER NOT NULL. SQLite autoindex for primary key. | 5 / 1 |
| `matches` | `id INTEGER` primary key; `mode TEXT`, `finished_at INTEGER`, `seat0_name`, `seat1_name TEXT`, `score0`, `score1`, `xp0`, `xp1 INTEGER` all NOT NULL; nullable `winner_seat`, `elo0`, `elo1 INTEGER`. No additional indexes reported. | 124 / 1 |

SHA-256 of the six protected files before and after R1:

```text
da63a52bdf62b3fc863995d79f497584be3ba97c1de4c55d1d301afbafab6cfc  data/dd.sqlite
4aab2d58fbd8c848f951d494b861bf09ac334269ebeff367612f6e00f7ab0329  data/dd.sqlite-wal
a3cd202b8b12725610ade4d5d7a37a45c6f2491184a2e3f7726e170ee5a1b395  data/dd.sqlite-shm
da63a52bdf62b3fc863995d79f497584be3ba97c1de4c55d1d301afbafab6cfc  data/dd-smoke.sqlite
44b93db90724fe1d29d8e133d5079a077db8d176d10a3e9e1cde2da997698aef  data/dd-smoke.sqlite-wal
d73325edd7745795d84a8a5f88744741410629cf4869dc694dfd03d9401e8459  data/dd-smoke.sqlite-shm
```

A SHA-256 comparison of all 2,107 tracked paths under `data`, original phase reports, logs, evidence, test-results, assets/source assets, artifacts, reference resources and skills passed in both run copies and the original worktree. `scripts/p6/profile-smoke.mjs` was inspected but **not run**; it deletes the smoke database group. No migration, consolidation, cleanup or database write occurred. Treat WAL/SHM as part of each group, and use privacy-aware, consistent copies plus separate authorization before any future migration.

## 7. Reproduction and safety notes

From a disposable checkout of the same revision, use matching Node and local native build prerequisites, then:

```sh
npm_config_nodedir=/usr/local npm ci --no-audit --no-fund # this environment's local-header workaround
npm run lint
npm run typecheck                         # expected to fail with recorded Phase 6/7 gaps
npm test                                  # expected to fail with recorded Phase 6/7 gaps
npm run build                             # writes ignored dist/ in this checkout
npx vitest run tests/unit/anim.test.ts tests/unit/anim-pose.test.ts tests/unit/pipeline.test.ts
npm run e2e -- tests/e2e/smoke.spec.ts --retries=0  # requires matching Playwright Chromium
```

Run from the repository root. Set `DD_TEST_OUTPUT` only to a disposable directory (Playwright cleans its output directory); `DD_LOG_DIR` is available for server logs. Browser binary and operating-system dependencies must be provisioned by an appropriate authorized environment; no browser run is claimed here. Keep `GOLDEN_REGEN` unset for ordinary verification. Standalone `manifest-gen.mjs`, `copy-fixtures.mjs`, `gen-audio-fixture.mjs`, old phase capture scripts and especially `scripts/p6/profile-smoke.mjs` can modify tracked assets/evidence or databases; inspect them first and run only in disposable copies if needed. Network matrix and asset-download tools were not executed.

## 8. Open blockers and later-stage allocation

- **R2:** verified malformed PING crash risk and lifecycle/token/security problems from `plan.md`; no security fixes or live exploit validation in R1.
- **R3:** incomplete entry/screen flow, input/feedback and gameplay/playability issues; 2D diagnostic is not the final game.
- **R4:** missing per-seat RTT probe/adaptive interpolation (`Room.rttProbe`, four failing tests), reconciliation, reconnect and authoritative race semantics. No R4 implementation was started.
- **R5:** integrate the existing custom 3D engine/sandbox with an authoritative multiplayer match. A successful bundle is not proof of integrated 3D gameplay.
- **R6:** reconstruct missing Phase 6 profiles, progression, rewards, settings, UI, persistence, customization and audio, plus Phase 7 visual effects/presentation in 3D; preserve/reassess the existing contracts and evidence. Full typecheck and unit suite should become green without hiding failures; verify database migration only on authorized copies.
- **Cross-stage / R7:** provision matching browser, validate scoped and full E2E on actual targets, evaluate GPU compatibility and audit licenses/security/release evidence. The current browser limitation is not silently accepted as a pass.

**Stop:** R1 awaits owner review. No R2 or other stage starts without separate explicit authorization.
