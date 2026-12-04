# R3 — Gameplay Foundation & Playable Experience

**Status: implementation in progress; browser acceptance blocked, not approved or claimed complete.** This is a temporary 2D diagnostic foundation, not the requested final 3D product. R4–R7 and original Phase 8 have not been started. R2's documented security, deployment and authentication limitations still apply.

## Changes

- `/` now serves the existing game; `/game.html` remains available. The previous engine diagnostic is at `/dev-engine.html` in development and is blocked in production alongside other diagnostics. The five existing engine smoke tests still test the same demo and assertions at the new route.
- Closed full-screen layers are removed from layout/hit testing. The functional menu enters local difficulty modes, AI watch, practice, queue, private rooms and the existing AI shooting race. The unavailable Phase 6 profile/customization/settings entry buttons and XP bar are hidden rather than presented as functional. In-match menu/forfeit controls and a results screen support local rematch, practice and returning to the menu. A pending online connection can be cancelled; old connections are closed when changing modes. Local forfeits are labeled; online results use the server result snapshot and forfeit event. Draw and seat-B result/score labels are handled, as are AI-watch and race labels. Network scoreboard/stats read snapshots rather than predicted outcomes.
- `keyboard.ts` buffers discrete edges until a simulation tick, ignores repeat keydown, normalizes movement, tracks either Shift, and preserves a press/release between ticks as a charge tick followed by a release tick. It clears on blur, hidden document, and transitions; input is gated to active play and away from focused buttons/text inputs. The online sender retains one-shot flags across its alternating send tick. The server no longer reuses the last packet's action flags on every simulation tick; axes remain held. This targeted server change preserves R2 protocol validation and lifecycle. This is **not** a full network exact-once/reconciliation redesign: multiple packets arriving between server ticks, rapid network shot taps, prediction and packet-loss behavior remain R4 risks.
- Practice milestone tracking now runs after each game tick, using the actual simulation's score/block/miss events and stats, so steals and rebounds can complete without a later score. Match/session streak and feedback reset on start, rematch and mode changes; completed milestones persist in local storage until explicitly reset. The rules now credit an original shooter who rebounds their own miss. Unit tests cover these paths; a real-browser drill completion is not verified.
- Zero-distance rim/pole normals now have deterministic unit fallbacks; a ball embedded inside the backboard is separated through the board face. Coincident shooter/defender contest uses the shot direction instead of dividing by zero. An existing dunk-style finish formerly teleported the ball from the hand to above the rim, bypassing the defender. It now starts at the hand and uses the existing steep close-range launch solver, ball physics and real-position block resolution; seeded tests prove a representative uncontested finish can score and a defender in reach can interact. This is **not a real animated dunk or hand-driven slam**: the temporary finish follows a steep projectile arc. Additional near-rim geometries, tuning, animation and visual integration require evidence and R5 work.

## Test evidence

Node 22.22.3, locked Playwright 1.65.1. No dependency or lockfile upgrades.

| Command | Actual result |
|---|---|
| `npm run lint` | Exit 0. |
| `npm run build` | Exit 0. |
| `npx vitest run tests/unit/r3-foundation.test.ts tests/unit/sim-contact.test.ts tests/unit/sim-match.test.ts tests/unit/sim-replay.test.ts tests/unit/p4-game.test.ts tests/unit/p5-net.test.ts tests/unit/r2-security.test.ts tests/unit/r2-production.test.ts` | Exit 0: **8 files, 90 tests passed**. Includes existing 1,000-run determinism, P4 AI/balance, replay and R2 security/lifecycle/production regressions, plus 11 new R3 tests. Production regression additionally checks `/dev-engine.html` is blocked. |
| `npm run typecheck` | Exit 2: package checks pass; test project has the same **30** missing Phase 6/7 modules/exports, dependent type errors and `Room.rttProbe` diagnostics as R2. No new diagnostic from R3 tests. |
| `npm test` | Exit 1: **30 passed / 4 failed files; 227 passed / 4 failed executing tests**. Three suites do not collect because Phase 6/7 modules are absent; four `p7-netfeel` tests fail due to missing RTT-probe behavior. No assertions weakened to hide failures. |
| `npx playwright install chromium` | Exit 1: Playwright requested Chrome for Testing **159.0.8154.6**, revision **chromium-1255**. All download attempts to `cdn.playwright.dev` failed with `ECONNRESET` before TLS; this environment's outbound-host allowlist does not include that CDN. The expected `/home/user/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome` remains absent. No replacement browser or Playwright upgrade was installed. |
| `npx playwright test tests/e2e/r3-journey.spec.ts --retries=0` | Exit 1: all 3 fail at browser launch because that executable is missing; **none ran in a browser**. |
| HTTP smoke against local dev server | `/`, `/game.js` and `/dev-engine.html` returned 200; root HTML references the game bundle and labels the 2D foundation. This is not a browser execution test. |
| `git diff --check`; protected SHA-256 check | Exit 0; all **2,107** protected tracked files match the pre-R3 hashes. `package-lock.json` SHA-256 remains `3991a5c2ace1f53bd7829dafe454b341238b78932cdc1013cddb0f8158e48ae9`. |

The added browser suite uses real DOM, clicks, keyboard and canvas rather than `window.__game`; it covers the root/local results/rematch/practice route, a naturally completed AI-watch match and basic menu/online seat-forfeit paths. It is **unexecuted** and pressing a key in a prospective test alone does not establish that every defensive/dribble action succeeded. Browser verification of each action, real practice milestones, seat-B nonzero score, draw/disconnect cases, and end-to-end normal human gameplay remains required. Existing older Phase 6-oriented E2E tests still reference the missing splash/shell and debug hooks; they were retained, not represented as passing.

## Remaining limitations and decisions

- R3's real-input acceptance gate is open until the exact pinned browser and any system libraries can be provisioned in an environment with access to Playwright's download host, and the suite plus exploratory checks actually run. No hardware/browser compatibility, responsiveness or playability sign-off is claimed.
- The existing race is AI-based and is not the intended timed multiplayer race. Reconnect UX, RTT/lag compensation, interpolation and robust exactly-once network inputs remain R4, not completed here. Disconnection during a match returns to the menu with a status unless an authoritative result was already received; online rematch is not advertised.
- Profile, settings, progression, audio, customization and XP/ELO remain R6. The preserved debug hooks are for historical tests, not required by the normal controls or new E2E journey. The final 3D experience is R5, not this canvas.
- Unit simulations exercise representative states, not exhaustive balance tuning or proof of all player/ball interactions. The old general test/typecheck failures remain as R2 reported. Production deployment, TLS, identity, device compatibility and load testing were not performed.

## Modified files

`packages/client/src/game/{game,keyboard,practice,presentation}.ts`, `packages/server/src/{index,net/room}.ts`, `packages/sim/src/{contact,match,rules}.ts`, `public/game.html`, `scripts/build.mjs`, `tests/e2e/{smoke,r3-journey}.spec.ts`, `tests/unit/{r2-production,r3-foundation}.test.ts`, `plan.md`, and this report. Existing R2 policy and protocol protections remain in place; no historical databases, evidence, licenses or assets were modified. The destructive historical profile smoke script was not run.

**Stop:** R3 is submitted as blocked/incomplete for review; do not start R4 without separate explicit authorization.
