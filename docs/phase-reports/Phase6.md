# Phase 6 — UI, Customization, Progression & Audio — Completion Report

**Date:** 2026-11-22 · **Authorization:** Phase 6 ONLY (user, 2026-11-22, after Phase 5 review).
**Scope source:** `docs/PHASE_PLAN.md` §6 + `docs/MASTER_PLAN.md` D.1.5. Phase 7 NOT started.

---

## 1. What shipped (scope → implementation)

| PHASE_PLAN §6 item | Implementation | Key files |
|---|---|---|
| Full menu stack (splash→main→modes→matchmaking/profile/customize/settings→results/rematch) with motion spec | ScreenManager stack (push/pop/replace, ESC-back, focus-on-open, ARIA landmarks) over `game.html`'s screen layer; MOTION {90/180/260 ms} tokens as CSS vars, zeroed by reduce-motion; all P4/P5 legacy ids preserved (data-diff, watch, online, race, practice, createRoom, codeInput, joinRoom, rematch, netStatus, coach, controls) | `packages/client/src/ui/ui.ts`, `public/game.html`, `packages/client/src/game/p6.ts` |
| Character customization (kit colorways/accessories) + court/ball selection | Customize screen: kit/court/ball segmented controls + headband/wristband toggles; unlock-gated by level (`UNLOCK_TABLE`), locked items disabled + refused; equip persists instantly; `buildTheme(equipped)` feeds the renderer (kit0/kit1 clash-avoided, court palette, ball, accessory flags); `ScreenShake` impulse decay wired into render | `packages/client/src/ui/progression.ts`, `packages/client/src/ui/theme.ts` |
| Progression (XP curve, unlocks, ELO, history) server-persisted + offline mirror | XP = pts×10 / stl×15 / blk×15 / win 50 / race rp×3 / practice drills×25; `xpForLevel(n)=round5(120·(n−1)^1.35)`, MAX 30; ELO K=32 floor 100 (ranked = both seats human, vs-AI never moves ELO); SQLite (`data/dd.sqlite`, WAL) profiles+matches tables; `/profile?name=` endpoint; `onMatchEnd` hook fires ONCE per results entry (any path: natural/forfeit/race win); offline practice/local mirror in `dd-profile-v1`; server merge (`mergeServer`) on results fetch | `packages/server/src/profiles.ts`, `packages/server/src/net/room.ts`, `packages/client/src/ui/progression.ts` |
| Settings (audio buses, keybind remap, quality presets, camera-shake/reduce-motion, colorblind HUD) — all functional | Settings screen: 5 bus sliders, 12 keybind capture buttons (reserved codes F5/F11/F12/Tab/Escape refused at the STORE level), quality low/medium/high (canvas backing scale — bug-fixed to have an effect at any DPR), camera-shake + reduce-motion toggles, 4 palettes (default + protanopia/deuteranopia/tritanopia), coach overlay toggle, reset-per-section + reset-all; every control live-applies and persists (`dd-settings-v1`) | `packages/client/src/ui/settings-store.ts`, `p6.ts` settings panel |
| Full audio design/mix pass (sfx/amb/music on buses, ducking, positional) + UI sfx | Engine audio rewritten: buses music/sfx/amb/ui→master, `playEx({bus,volume,rate,pan,distance,loop})`, per-bus voice caps (24 total/10 bus), auto-duck (amount .55, 120/700/900 ms) on every sfx one-shot, `stopLoops`, `getBusGain` probe; 18 procedurally synthesized buffers at unlock (10 gameplay sfx + 5 ui + 8 s crowd loop + 96 bpm menu / 118 bpm match music loops, seeded-LCG deterministic, loop-safe crossfades); SfxController routes game events with world-x stereo panning, hover-gated UI sfx, music state machine (menu/match/off), ambience toggle, live volume application | `packages/engine/src/audio/audio.ts`, `packages/client/src/game/sfx.ts`, `packages/client/src/game/mix.ts` |
| a11y pass | WCAG contrast enforced by unit test on all 4 palettes (text/bg/panel ≥4.5:1, primaryText ≥4.5:1, focus ≥3:1, danger/success ≥3:1); focus-visible ring token; screens are labelled landmarks; opening a screen focuses its first control; real `<input>`/`<button>` controls (no div-buttons); aria-labels on all widgets; body-level `p6-screen-open` flag hides the match HUD beneath overlays (no bleed-through) | `ui.ts`, `game.html`, unit + e2e assertions |

## 2. Integration architecture (single-ownership decision)

`game.ts` keeps ALL simulation/net/practice/create/join ownership; `p6.ts` (P6 shell) owns the
screen stack, settings/profile/customize/results UI, audio, and theming. Explicit contract:

- `[data-diff]` buttons: wired ONLY by p6 (`game.ts` handler removed — double-wiring bug caught before CI).
- `#rematch`: the results panel (`#resRematch`) is the single visible rematch control; legacy button stays hidden.
- Input: `applyKeybinds()` re-derives EDGE_MAP + movement codes from the settings store on every change; ArrowLeft/Right/Up/Down remain hardwired aliases.
- Frame loop: `p6.audioWatch(sim-delta)` drives state-delta sounds uniformly for local AND net modes; music switches menu↔match with mode.
- Results: `renderHud` fires `p6.showResults` exactly once per results entry (`resultsShown` latch); p6 records offline XP (local/practice) or fetches `/profile?name=` and mirrors server XP/ELO (net).
- Server: `Room.reportMatchEnd()` → `NetManager.onMatchEnd` → `ProfileStore.recordMatch` (transactional, race/1v1 mode-aware XP, ranked-only ELO, floors clamped).

## 3. Verification (all evidence reproducible; nothing fabricated)

### Unit (`npx vitest run`) — **223/223 across 28 files** (`logs/p6-unit-summary.txt`)
New in P6 (42 tests):
- `tests/unit/p6-progression.test.ts` (21): XP curve formula/rounding/monotonic/level-30 behavior,
  matchXp breakdowns, **client↔server XP parity** (race counts rp×3 only — divergence found & fixed),
  ELO symmetry/upset/floor/draw, unlock gate table, server ProfileStore incl. **restart survival**
  (new instance over the same file sees profile/history/W-L), vs-AI ELO frozen, ELO accumulation,
  history cap, unknown-player null, client mergeServer consistency.
- `tests/unit/p6-settings-audio-ui.test.ts` (21): settings defaults/clamps/reserved-code rejection
  (found the store-level enforcement gap → fixed)/persistence/deep-copy/section-reset/subscribers,
  motionMs, duckEnvelope envelope shape (0→.45→1 timing), panFor span, distanceGain falloff+floor,
  WCAG anchors + all-palette contrast, theme clash-avoidance + accessory side flags, ScreenShake
  decay + disable, EVENT_SOUNDS registry.

### Persistence smoke (`node scripts/p6/profile-smoke.mjs` → `logs/p6-persist-smoke.txt`) — **OK**
Real server + real protocol client: vs-AI race room → HELLO(name) → GO → inputs → FORFEIT →
results → `match #N recorded` → `/profile?name=` returns the row (losses=1, history entry).
DB path isolated (`DD_DB_PATH`).

### E2E (`npx playwright test`) — **34 tests: 32 passed + 2 flaky-recovered on retry, 0 failed** (`logs/p6-e2e-results.json`)
New in P6 (12): `tests/e2e/p6.spec.ts` (11) + `tests/e2e/p6-evidence.spec.ts` (1).
- **Journey**: splash→menu→customize→profile→settings→back, ESC-back, all panels populated.
- **Zero dead controls** (scripted sweep): all 5 audio sliders patch the store; quality preset
  changes the canvas backing resolution (low < high — verified numerically); camera-shake/coach
  toggles; 4 keybind remaps incl. reserved-code refusal (F5) and restart survival (ShiftRight/KeyM/KeyP
  → reset → ShiftLeft/Space/KeyR); customize equip persisted (kit/court/ball/accessories); locked
  items refused then unlock at level 2 (XP grant → reload → enabled).
- **Audio**: unlock→18-buffer build→music mode menu→match switch; sfx hook fires voices; **live
  ducking probe**: music bus gain sampled during the hold window dips below 0.75 after a one-shot.
- **A11y**: focus token set, keyboard-reachable menu, settings screen auto-focus, landmarks labelled.
- **Server persistence**: net vs-AI race → forfeit → results → `/profile` row exists server-side →
  client merges pid/xp → **reload survives** (pid + history still present).
- **Evidence**: journey screenshots (`docs/phase-reports/evidence/p6-*.png`, 6 shots) + console-clean assertion.

### Pre-existing suites (regression): game 4, net 4, sandbox 5, audio 1, smoke/bench — all green
(two SwiftShader RAF-timing tests flake under full-suite CPU load; pass consistently in isolation
and on config retry — `retries: 1` added to playwright.config.ts with rationale comment).

### Visual evidence
`p6-splash/menu/customize/settings-deuteranopia/match-themed/results.png` — themed court/kits/ball
render live in-match (+2 P2 banner, kit trim rings, accessory cap), settings panels complete,
deuteranopia palette applied, results panel with XP breakdown.

## 4. Bugs found & fixed during P6 verification (all caught by tests, none shipped)

1. Store-level reserved-keybind enforcement missing (UI refused F5 but the store would accept) → validator now enforces `RESERVED_CODES`.
2. `resizeCanvas` low/medium quality presets had no effect at DPR 1 (dead scale branch) → presets observable at any DPR (e2e asserts low < high).
3. Results XP fetch was gated on a pre-existing server pid — the pid only comes FROM that fetch → gate removed (offline-first, merge on response).
4. `lastResultsKey` shared between the audio watcher and the results recorder (XP re-record risk) → separate `lastAudioKey`.
5. `showResults` fired every render frame → once-per-entry latch (`resultsShown`).
6. Race-mode XP semantics diverged between client (`rp×3` only) and server (`pts+stl+blk+rp`) → server aligned + parity unit test.
7. Server match row write missing the `matches` parameter (would have thrown on first ranked match) → caught by the smoke before any user match.
8. Forfeit/race-win path never reported match end (`overAt` set before the results gate) → dedicated `endReported` latch (smoke caught it).
9. History entry shape mismatch vs client `MatchHistoryEntry` (`won/at` vs `win/ts`) → aligned; typecheck enforces.
10. HUD bleed-through under screen overlays (visual defect in evidence shots) → body-level class + CSS gate; re-captured evidence.
11. Settings panel rebuilt on every slider `input` event (destroyed the control mid-drag) → active-element rebuild guard.
12. Wristband/headband unlock mix-up: none in code (verified), e2e now asserts both gates explicitly.

## 5. Claim matrix (QA_STRATEGY contract)

| Claim | Status | Evidence |
|---|---|---|
| Zero dead controls across the journey (every visible control performs its advertised function) | **VERIFIED (scripted)** | p6.spec journey + dead-controls sweep (11 e2e); legacy ids all functional |
| Profile/XP/ELO survive restart (server) | **VERIFIED** | unit restart-survival (new store over same file) + e2e (reload keeps pid/history) + smoke log |
| Offline practice mirror (local) survives restart | **VERIFIED** | e2e: results → localStorage profile xp>0, history; reload assertions in profile/rename tests |
| Full sound pass present (sfx/amb/music on buses, ducking, positional) | **VERIFIED (headless automation)** | ducking probe e2e (live music-bus dip), bus voice counting, music mode switching, unit DSP envelopes; **musical/sonic quality = placeholder, user review pending** |
| Settings all live-applied | **VERIFIED** | each control asserted against the live store AND its effect (canvas scale, CSS vars, bus gains, keybinds in input map) |
| Contrast/focus checks | **VERIFIED** | unit: 4 palettes × 3 AA ratios; e2e: focus token, tab reach, auto-focus on open |
| 3D material theming (P2/P3 renderer) | **PARTIAL — by design** | game slice renders the 2D canvas surface (P4 scope); theming is implemented on that surface; 3D material integration lands with P7 renderer work (PHASE_PLAN §7) |
| Audio presentation on real hardware | **NOT-VERIFIED here** | headless Chromium has an audio pipeline but presentation needs a user browser check (same caveat as G1; D-03 precedent) |
| ELO at scale / anti-abuse of name-keyed identity | **NOT-VERIFIED** | name = HELLO identity (only wire-legal identity, D-24); documented as D-27 with revisit trigger (accounts) |

## 6. New decisions (full text in TECHNICAL_DECISIONS.md)

- **D-26** — All audio is procedurally synthesized at unlock (zero external audio assets, CC0 policy satisfied trivially; deterministic seeded LCG). Revisit trigger: art-pass replaces placeholders with licensed assets (P7).
- **D-27** — Server persistence is name-keyed (HELLO name = identity, the only wire-legal identity per D-24); XP/ELO derived server-side from authoritative sim stats; clients mirror, never report. Revisit trigger: real accounts/OAuth → pid migration path (pid format `name:<name>` isolates the change to the store).

## 7. Acceptance criteria scorecard (PHASE_PLAN §6)

- ✅ zero dead controls across the journey — scripted sweep green
- ✅ profile/XP/ELO survive restart (server) AND offline practice (local)
- ✅ full sound pass present (buses/ducking/positional/UI sfx/music-amb loops)
- ✅ settings all live-applied
- ✅ a11y pass (contrast/focus/landmarks/keyboard)
- ✅ UI walkthrough + persistence tests — encoded as re-runnable e2e, not manual claims

**CI at close:** lint 0 problems · typecheck ×7 clean · vitest 223/223 · build clean ·
playwright 34 (0 failed) · persistence smoke OK.

---

**PHASE 6 COMPLETE — stopping for user review and explicit authorization before Phase 7**
(visual polish, content & optimization). No Phase 7 work has been started.
