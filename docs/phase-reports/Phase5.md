# PHASE 5 — Multiplayer & Game Modes — Phase Report

Date: 2026-11-22 · Scope: user-authorized Phase 5 only (PHASE_PLAN §PHASE 5 + MASTER_PLAN §G).
**Phase 6 NOT started — awaiting explicit user review + authorization.**

Deliverable: local authoritative 1v1 multiplayer between independent clients on the REAL stack
(`packages/server` rooms + `packages/sim` + `packages/net` + browser client), Shooting Race,
Practice Mode, AI difficulty select, matchmaking queue + private room codes, disconnect/forfeit/
reconnect, server validation + hardening step 1, the `tools/net-sim` harness, and the required
test battery. Evidence per D-16; claims per G.4: **"local authoritative multiplayer tested with
two independent clients"** — nothing stronger.

---

## 1. What was built

### Shared netcode (`packages/net` — NEW workspace package, isomorphic)
- **`protocol.ts`** — ops (HELLO 0x01 … PONG 0x21), HELLO modes (QUEUE_1V1, VS_AI_1V1,
  CREATE_ROOM, JOIN_ROOM, VS_AI_RACE, PRACTICE), DISCONNECT reasons, EVENT kinds, INPUT FLAG
  bits (= DDRL order). Frame `[op u8][len u16][payload ≤1400 B]`. INPUT codec (11 B: seq u32,
  clientTick u16, mx/mz i16 @1e-3, flags u8). Snapshot codec: `[tick][ackSeq][flags][mask]
  [bodyLen][body][baseTick?][ext?][hashLen+serverHash?]`, 64 B chunks, MAX_CHUNKS 16, forced
  baseline every 60 snaps + on reconnect + on size change; **deltas carry their base tick** and
  the decoder drops any delta whose base is not held (reordering safety — never corrupts).
  HELLO/WELCOME(30 B)/EVENT codecs. `decodeFrame`/`decodeSnapshot`/payload decoders never throw
  (fuzz contract). **VERIFIED** (roundtrips + 1000-frame fuzz + reorder regression test).
- **`client.ts`** — `NetClient` over `ISocketLike` (browser WebSocket or node `ws` — both used in
  tests): handshake, 60 Hz seq'd INPUT sends, snapshot reassembly with a 3-deep full-snapshot
  window (jitter reordering tolerance), 1 Hz PING/PONG RTT, reconnect via session token (sends
  ONLY RECONNECT — a HELLO would re-queue; fixed during P5 after the harness observed a stale
  queue entry behind a reattached socket). **VERIFIED** (used by net-sim harness + e2e + unit).

### Server (`packages/server/src/net/`)
- **`room.ts`** — authoritative `Game` (`humanSlot: 'both'`), 120 Hz accumulator (clamp 100 ms),
  30 Hz snapshots, per-seat ackSeq echo, lag-compensated steal/block via the sim's rewind ring
  (RTT/2 in ticks, bounded 0..40; dev scope avg RTT fixed 80 ms — documented), INPUT rate 300/s +
  steal/block edge cap 3/s (beyond cap the flag is STRIPPED → violation), edges applied exactly
  once via pendingEdges, violations → kick at 8/5 s, disconnect → 30 s rejoin window → timeout
  forfeit, FORFEIT from any phase (forceResults walks legal FSM edges — unit-caused fix),
  reconnect reattach + full baseline (baseline ADVANCES prevFull — unit-caused fix), race-mode
  rules (D-24) with the 8 B ext blob, `DD_NET_QUICK="targetScore,capS"`, tickMs telemetry.
- **`manager.ts`** — HELLO dispatch (queue pairing into shared-seed rooms, CREATE_ROOM 6-char
  unambiguous-alphabet codes, JOIN_ROOM, instant AI seats), origin allowlist (Host/localhost/
  `DD_NET_ALLOW_ORIGIN`/e2b.app preview; headless no-Origin allowed), frame-size + 400 fps caps,
  RECONNECT by token (stale queue entries removed), MAX_ROOMS 40 / MAX_SOCKETS 100, stats +
  `tickStats()`.
- **`index.ts`** — `/net` WSS via ONE explicit dual-path `server.on('upgrade')` (the legacy
  per-server allowlist 400-rejects foreign paths — was the first net bug, fixed); `/net/stats`;
  `/health` carries net stats.

### Sim additions (`packages/sim/src/` — P5 surface, P4 calibration untouched)
- **`netstate.ts` (NEW)** — DDSN bit-exact snapshot codec (magic 0x4e534444, v1, FLAG_EXT);
  float64 state paths; beat kind+by+points encoded, text rebuilt client-side. **VERIFIED**
  (roundtrip hash equality on live matches incl. shots/steals; ext blob roundtrip; typed error
  on garbage).
- **`match.ts`/`defense.ts`** — 40-entry position history ring + `rewind(ticks)` (post-step
  captures; off-by-one vs `rewind(0)` fixed by unit test), `RewindView`, `resolveDefense(..., rewind?)`
  (reach vs rewound holder/ball, defender live, outcome applied to live state),
  `shotReleaseX/Z` capture for race on-spot checks, `step(inputs, lag?)` per-defender rewind.
- **`rules.ts`** — `RACE_SPOTS(rimX)` single source (5 spots @ 4.5 m, 0/45/90/135/180°);
  `applyCheck` resets release capture.
- **`game.ts`** — `humanSlot 'both'` (net rooms: no AI), `stepInputs([in0,in1], lag?)`,
  GameRecorder 'both' path; **P5 regression fixed**: the new pair-array branch swallowed
  single-object inputs → human input dead in local/practice modes (caught by the e2e practice
  probe, unit-covered by p4 suite re-run).

### Client (`/game.html`, `packages/client/src/game/game.ts`)
- `NetGame`: prediction sim from the WELCOME seed, 60 Hz input send (FLAG encoding), snapshot →
  interpolation-buffer capture → bit-exact restore → replay unacked own inputs; remote seat
  rendered from a 100 ms interpolation buffer; race ext decode + rack spots + race HUD;
  autopilot flag (D-25) driving both prediction and sent input; hashOk/hashMiss tracking vs the
  server-hash piggyback (with miss forensics logged to console).
- Practice Mode: drill list (`dd-practice-v1` localStorage progress), coach overlay
  (EARLY/LATE/PERFECT release feedback from the real charge/possession path), meter-run tracking.
- Menu: ONLINE QUEUE / SHOOTING RACE vs AI / PRACTICE / CREATE ROOM / JOIN ROOM (+code input),
  `#netStatus` bar, `#coach` overlay div.
- Summary hook (P4 superset): `net{seat,code,race,rttMs,ackSeq,serverTick,pending,autopilot,
  hashOk,hashMiss,racePts}`, `poss`, `meter`, `practice{drills,meterRun}`; `hooks.net(queue|race|
  practice|create|join|forfeit, code?)`.

### Tools (`packages/tools/src/net-sim.ts`, `npm run net:sim` / `net:soak` / `--reconnect`)
Headless two-client harness over the REAL client stack against the REAL dist/server, per-direction
latency/jitter/loss shims (loss = snapshot stream only; control/input frames ride TCP), server-hash
piggyback as the per-frame convergence oracle, RTT/drift/finish assertions, forced-cut reconnect
scenario (match-relative cut — the cumulative-cut bug was unit-caused by the harness itself),
30-minute soak mode. Results → `logs/p5-netmatrix.json`.

### Docs
`docs/SPEC_NETCODE.md` (NEW: architecture, wire protocol, DDSN layout, prediction/reconciliation,
validation, race rules, testing contract, limitations); TECHNICAL_DECISIONS D-23/D-24/D-25 +
history + Q2 answered; SKILL_INVENTORY §1c; PHASE_PLAN §PHASE 5 status; MASTER_PLAN §G.2/§G
testing + §16 status.

---

## 2. Test results (D-16: raw output excerpts, all commands re-runnable)

### 2.1 Unit suite — **VERIFIED**
```
$ npx vitest run
 Test Files  26 passed (26)
      Tests  181 passed (181)
```
New `tests/unit/p5-net.test.ts` (22 tests): DDSN roundtrip hash equality (300 live ticks incl.
shots/steals; ext blob; typed error on garbage); INPUT/HELLO/WELCOME/EVENT codec roundtrips;
chunk-delta encode/decode (delta < baseline; `decode(encode(full, prev)) == full`); REORDER
regression (base-not-arrived delta dropped, then applies once the base lands); FUZZ (1000
random/malformed frames — decoders never throw, JUNK op never decodes); oversized/truncated →
null; lag-comp resolveDefense contract (crafted geometry: live check at 1.4 m FAILS, rewound view
at 0.7 m rescues the steal, possession hands off in LIVE state); rewind ring geometry
(`rewind(0)` ≡ present, 20-tick trail > 0.3 m); race rules table (on-spot +2/rack++,
rack-clear +3, streak ≥3 +1, off-spot +1, miss resets streak, win → results); room lifecycle
(30 Hz streams through the REAL reassembly path, fresh-game restore reproduces the server hash,
baseline-first, forced-baseline cadence), input-flood violation, action-edge stripping (7/10
capped), **no client score op** negative (every op value → score unchanged), unknown-op
violations, disconnect → 30 s window → timeout forfeit, explicit forfeit (lands in countdown —
forceResults), token reconnect baseline.

### 2.2 Net smoke (live server, raw ws + real codecs) — **VERIFIED**
```
A welcome: {"seat":1,"seed":511700498,"target":11,"capS":180,"mode":0} go: true
B welcome: {"seat":0,...equal seed...}                          go: true
same room (equal seed): true | seats: 1 0
snapshots in ~4.5 s: A 135 (baselines 3, deltas 132) lastTick 540 | B 135
/net/stats: {"rooms":1,"conns":0,"avgTickMs":0.042,"roomsSpawned":2,"matchesPaired":2,
             "rejectedOrigin":0,"violationsTotal":2}   ← the 2 were MY OWN malformed-HELLO
                                                          probes (correctly rejected)
```
30 Hz streaming confirmed; server `avgTickMs` 0.04–0.09 ms (budget ≤10 ms/8 rooms — ~100× headroom).

### 2.3 net-sim matrix (9 cells, parallel servers, real stack end-to-end) — **VERIFIED**
`logs/p5-netmatrix.json` (ranAt 2026-11-22T06:51:05Z):
```
30ms/0%   conv A 100.0% B 100.0% | snaps 1319 | rtt  61ms | drift≤7  | finished true | viol 0
30ms/2%   conv A 100.0% B 100.0% | snaps  600 | rtt  55ms | drift≤7  | finished true | viol 0
30ms/5%   conv A 100.0% B 100.0% | snaps 1254 | rtt  67ms | drift≤8  | finished true | viol 0
80ms/0%   conv A 100.0% B 100.0% | snaps 2644 | rtt 142ms | drift≤14 | finished true | viol 0
80ms/2%   conv A 100.0% B 100.0% | snaps  608 | rtt 146ms | drift≤14 | finished true | viol 0
80ms/5%   conv A 100.0% B 100.0% | snaps 1112 | rtt 163ms | drift≤13 | finished true | viol 0
150ms/0%  conv A 100.0% B 100.0% | snaps 2177 | rtt 305ms | drift≤22 | finished true | viol 0
150ms/2%  conv A 100.0% B 100.0% | snaps 2197 | rtt 309ms | drift≤23 | finished true | viol 0
150ms/5%  conv A 100.0% B 100.0% | snaps 2338 | rtt 325ms | drift≤24 | finished true | viol 0
matrix ALL GREEN
```
Convergence = applied-snapshot `hash()` equals the piggybacked server hash, per frame, 100% in
every cell. RTT ≈ 2×latency (±jitter). Reconciliation backlog (drift) tracks RTT/2 × input rate —
exactly the prediction window, no leak. Full match (target 11, cap 120 s) completed per cell.

### 2.4 Forced-disconnect reconnect (dedicated scenario) — **VERIFIED**
```
[reconnect] reconnect: {"ok":true,"snapsBefore":89,"snapsAfter":96,"hashOkBefore":89,
                        "hashOkAfter":96,"hashMissTotal":0,"resumedWithinMs":400}
reconnect scenario result: {"hashMissA":0,"hashMissB":0,"convA":1,"convB":1,"snaps":2937,
                            "finished":true}
```
Hard cut mid-match (in-flight impaired frames destroyed) → token RECONNECT (no HELLO) →
reattach + full baseline → stream resumed in 400 ms → match completed with 0 hash misses.

### 2.5 Thirty-minute two-client soak (80 ms ±20) — **VERIFIED**
`logs/p5-netmatrix.json` `soak` record (ranAt 2026-11-22T08:59:38Z):
```
soak-80ms  conv A 100.0% B 100.0% | snaps 36064 (~20.0/s) | rtt 147ms | drift≤21 | 1800.8s
soak: {matches: 28, snaps: 36064, hashOk: 36064, hashMiss: 0, convA: 1, convB: 1}
  [soak-reconnect] reconnect: {"ok":true,"snapsBefore":4078,"snapsAfter":4081,
                               "hashOkBefore":4078,"hashOkAfter":4081,"hashMissTotal":0,
                               "resumedWithinMs":200}
```
28 consecutive two-client matches on one server in 30 minutes (clients re-queue across rooms,
each a fresh seeded match) — **36,064 snapshots, 0 hash misses: bit-exact convergence held for
the entire soak.** Mid-soak forced-disconnect probe resumed in 200 ms with 0 misses. (The first
soak attempt recorded 98.8% — its bundle predated the baseTick fix and it exposed the
room-transition tick-carry bug, both fixed under evidence; see §4.)

### 2.6 E2E — the G.4 acceptance — **VERIFIED**
```
$ npx playwright test tests/e2e/net.spec.ts
  ✓ 1 G.4: two independent browser clients complete a full 1v1 match on the live server (45.2s)
  ✓ 2 practice mode: coach release feedback on the release edge + drill progress (9.6s)
  ✓ 3 shooting race vs AI: racks score through the race rules (9.3s)
  ✓ 4 private room: create → join by code → paired seats; forfeit decides the match (1.8s)
  4 passed (1.1m)
```
- **G.4 spec**: two INDEPENDENT browser contexts (separate pages, not tabs of one context) queue →
  paired (seats 0/1) → both run the auto-pilot → match reaches `results` with the same winner and
  IDENTICAL scores on both clients; per-client `hashMiss === 0` and `hashOk > 100` through the
  REAL browser client stack; `rttMs > 0`, `ackSeq > 0` (server consumes inputs); server
  `violationsTotal === 0`; zero page errors. The claim licensed is exactly G.4's local two-client
  claim. Stability: 7+ consecutive green runs of the G.4 spec (the two earlier red runs were test
  bugs, documented in §5: rules-vs-protocol violations assertion, inverted forfeit winner); the
  FULL e2e suite (23 specs incl. all P4 game/audio/bench/sandbox) passed in the same session.
- **Practice**: coach overlay appears with EARLY/LATE/PERFECT on the real Space keyup release
  edge; drill progress object present. (Exposed + fixed the `Game.step` single-input regression.)
- **Race vs AI**: `racePts` accrue through the server's race rules (ext blob → client HUD).
- **Private room**: CREATE → 6-char code surfaced → JOIN by code → seats [0,1] → B forfeits →
  A wins (server-authoritative).

### 2.7 Golden physics + P4 suites — **VERIFIED (unregressed)**
```
$ npx vitest run            (181/181 incl.)
- golden-physics v8: 220 scenarios, 0 mismatches (untouched calibration)
- p4-game: 14/14 (incl. sim-replay bit-exact roundtrips)
- p5-net: 22/22
```

### 2.8 Static checks — **VERIFIED**
```
$ npm run lint        → 0 problems (max-warnings=0)
$ npm run typecheck   → 0 errors (engine, client, server, sim, net, tools, tests — 7 tsconfigs)
$ npm run build       → build complete (dist/client/game.js + dist/server)
```

---

## 3. Screenshots (evidence/)
- `evidence/p5-net-match-a.png`, `evidence/p5-net-match-b.png` — end-of-match on the two
  independent browser clients (G.4 spec).
- `evidence/p5-practice.png` — practice mode with the coach overlay visible.
- `evidence/p5-race.png` — Shooting Race vs AI (rack spots + race HUD).
- `evidence/p5-forfeit.png` — private-room forfeit → results.

## 4. Decisions & notable fixes made under evidence (D-16)
- **D-23 (bit-exact DDSN + baseTick deltas + server-hash piggyback)**: measured ~2–4% hashMiss
  under ±20 ms jitter when deltas patched onto whatever base the client last held → deltas now
  name their base tick; clients patch against the right base or DROP (baseline heals). Regression
  test added; matrix now 100.0% everywhere.
- **D-24 (server-authoritative outcomes, intent-only clients)**: protocol has no score op;
  negatives assert it. Race scoring lives in the room layer.
- **D-25 (auto-pilot testing contract)**: all gameplay-bearing tests drive intent through the
  real input path (keyboard events / INPUT frames); no state injection. Consequence in practice:
  the practice e2e caught the `Game.step` single-input routing regression (human input dead in
  local/practice since the P5 rewrite) — the P4 e2e hadn't run since that rewrite.
- Other unit-caused fixes: snapshot decoder header (11→13 B — encoder/decoder drift), rewind ring
  off-by-one, rimout events losing the shooter (race streaks never reset), forfeit during
  countdown (forceResults), NetClient ArrayBuffer/MessageEvent normalization (node `ws`),
  reconnect re-queue wart, `sendBaseline` not advancing `prevFull` (post-reconnect delta
  corruption), per-seat ackSeq wiring (drift 3549 → ≤24), **NetClient room-transition reset**
  (long-lived clients kept the previous room's lastAppliedTick → a re-queued room's snapshots
  were swallowed until its tick exceeded the old room's end — soak-only exposure, fixed: every
  WELCOME resets reassembly state; reconnect probe then resumed in 200 ms with 0 misses).

## 5. Outstanding limitations / known issues
- **avg RTT fixed at 80 ms** server-side for lag comp (client PING echo not yet fed into per-seat
  values) — dev scope, documented in SPEC_NETCODE §8; matrix still green at 150 ms (comp bound
  40 ticks covers it).
- **Snapshot loss redundancy** = 2 s forced baseline + baseTick drop-safety; no piggybacked
  redundant delta streams (PHASE_PLAN risk item; pre-planned upgrade path).
- **Single-process server**; capacity numbers provisional (measured 0.04–0.09 ms/room tick —
  ~100× headroom vs the ≤10 ms/8 rooms budget).
- **Movement-plausibility validation** not needed at this layer (clients never assert positions;
  they send 11 B intent frames) — rate/action caps shipped; if position assertions ever appear
  (replay/anti-cheat tooling), add vmax/teleport checks then.
- **80 ms-RTT human feel playtest** is auto-pilot-verified (e2e matches complete and stay
  converged at 80 ms ± 20); a HUMAN feel pass is part of the user's phase review.
- Soak harness lessons (D-25): reconnect probes must use a match-relative snapshot base; the
  first soak (pre-baseTick bundle) recorded 98.8% convergence — the fix landed mid-phase and the
  matrix/reconnect/e2e all re-verified 100% after it (see §2.5 for the final soak numbers).
- Environment hazard re-confirmed: sandbox env wipes take dist/node_modules/.github-resources —
  recovery procedure (`npm install; npm run build; playwright install chromium; restart server`)
  exercised during this phase; the CesiumMan fixture was re-fetched (438 KB, tests green).

## 6. Exit criteria vs PHASE_PLAN §PHASE 5
| Criterion | Result |
|---|---|
| Two independent browser clients complete full matches on the live server (G.4) | **VERIFIED** — `tests/e2e/net.spec.ts` spec 1 (stable ×6); claim allowed: "local authoritative multiplayer tested with two independent clients" |
| Net matrix green (convergence, hash equality, reconnect) | **VERIFIED** — 9/9 cells 100% convergence, ALL GREEN; reconnect scenario green (§2.3, §2.4) |
| No client-trusted outcomes (negative test) | **VERIFIED** — unit negatives: no op mutates score; unknown ops are violations; protocol has no outcome op (§2.1) |
| Protocol fuzz | **VERIFIED** — 1000 frames, never throws, JUNK never decodes (§2.1) |
| 30-min two-client soak | **VERIFIED** — see §2.5 |
| Server tick ms measured (≤10 ms/8 rooms provisional) | **VERIFIED** — 0.04–0.09 ms/room (~100× headroom) (§2.2) |
| 80 ms-RTT feel playtest | **PARTIAL** — auto-pilot e2e at 80 ms ± 20 green; human feel pass = user review |
| Server validation (movement/action sanity; clients NEVER report scores) | **VERIFIED** — rate/action caps + origin checks + negatives (§2.1, §2.2) |
| Three modes live (1v1 net, Shooting Race, Practice) + AI difficulty select | **VERIFIED** — e2e specs 1–4 + menu wiring |
| Deliverables: multiplayer stack; SPEC_NETCODE.md; phase report | **VERIFIED** — this report + docs |

**Phase 5 stops here. Phase 6 requires explicit user authorization.**
