# SPEC_NETCODE.md — Multiplayer & netcode (Phase 5)

Status: IMPLEMENTED + VERIFIED (Phase 5). Claim licensed by G.4 evidence: **"local authoritative
multiplayer tested with two independent clients"** — nothing stronger (no public-internet
deployment, no dedicated-hosting story beyond the single-process dev server).

## 1. Architecture (G.1)

- **Authoritative server room** (`packages/server/src/net/room.ts`): owns the ONLY authoritative
  `Game` (packages/sim) with `humanSlot: 'both'` — both seats are fed by network input, no AI
  (unless an AI seat was requested). The room steps the sim at a fixed **120 Hz** accumulator
  (D-19), broadcasts **30 Hz snapshots** (every 4th tick), applies race-mode scoring, validates
  every frame, and owns disconnect/forfeit/timeout transitions.
- **Client** (`packages/client/src/game/game.ts` `NetGame`): predicts the local seat with the same
  sim (`createGame({ humanSlot: 'both' })` seeded from WELCOME), renders the remote seat from a
  100 ms interpolation buffer (40-record ring, 12-tick lookback), reconciles against snapshots
  (authoritative restore → replay unacked own inputs).
- **Transport** (`packages/server/src/index.ts`): WebSocket endpoint `/net` alongside the legacy
  `/ws`, routed by one explicit `server.on('upgrade')` handler (a per-server path-allowlist
  400-rejects foreign paths). Frames: `[op u8][len u16 LE][payload ≤1400 B]`.
- **Shared codec** (`packages/net`): one isomorphic package for protocol encoders/decoders and the
  `NetClient` state machine — the same code runs in the browser and in Node harnesses
  (tools/net-sim). `decodeFrame`/`decodeSnapshot`/payload decoders NEVER throw (fuzz contract).

### Lag compensation (steal/block)

Server stores a 40-entry per-tick position history ring (post-step captures: both players'
x/z/fx/fz + ball xyz) and `rewind(ticks)` exposes the world the defender SAW. On ticks where a
defender's steal/block edge fires, the reach check runs against `rewind(round(RTT/2/dt))`
(bounded 0..40 ticks = ≤333 ms; P5 dev scope uses a conservative fixed 80 ms avg RTT until the
client PING echo feeds per-seat values — documented limitation), while the defender's own
position stays live. Outcome applies to the LIVE state (possession hands off, ball impulse).

## 2. Wire protocol

| Op | Name | Dir | Payload |
|----|------|-----|---------|
| 0x01 | HELLO | c→s | ver u8, mode u8, codeLen+code ≤6, difficulty u8, nameLen+name ≤24 |
| 0x02 | WELCOME | s→c | ver u8, seat u8, token 16 B, seed u32, difficulty u8, targetScore u16, capS u16, mode u8, code 6 B (30 B) |
| 0x03 | GO | s→c | — (match starts; countdown drives the FSM) |
| 0x10 | INPUT | c→s | seq u32, clientTick u16, mx/mz i16 (1e-3, clamped ±1000), flags u8 — **11 B** |
| 0x11 | SNAPSHOT | s→c | see §3 |
| 0x12 | EVENT | s→c | kind u8, a i8, b i8, textLen+text |
| 0x13 | DISCONNECT | both | reason u8 |
| 0x14 | RECONNECT | c→s | session token 16 B (no HELLO — HELLO would re-queue) |
| 0x20/0x21 | PING/PONG | both | t u32 (echo) |

INPUT flags (bit order = DDRL): SPRINT 1, SHOOT_HELD 2, SHOOT_RELEASE 4, CROSSOVER 8, FAKE 16,
STEP_BACK 32, STEAL 64, BLOCK 128. Edge flags (release/steal/block/crossover/fake/stepBack) are
consumed server-side exactly once via `pendingEdges`; axes persist until the next INPUT.

HELLO modes: 0 QUEUE_1V1 (pairing queue → shared-seed room), 1 VS_AI_1V1, 2 CREATE_ROOM
(6-char code from a 32-symbol unambiguous alphabet), 3 JOIN_ROOM, 4 VS_AI_RACE, 5 PRACTICE
(client-local; room stub). Both queued clients get the SAME WELCOME seed → identical prediction
sim. WELCOME carries a random 16 B session token (reconnect credential).

## 3. Snapshots (DDSN)

`serializeMatchSnapshot({match, flow, stats}, ext?)` → one DDSN byte blob (magic 0x4e534444,
version 1, FLAG_EXT bit 0). Float64 state paths (bit-exact by construction); roundtrip must
reproduce `game.hash()` — asserted by unit test on a 300-tick live match and by the server-hash
piggyback on every frame. Layout: tick, possession (kind+arg), score u16×2, last event
(kind i8 + up to 2 args), dribblePhase, ball 9×f64, 2×21×f64 players, shotReleaseTick/Dist/style,
flow (phase, clocks, attacker, suddenDeath, winner, beat kind+by+points, illegalTransitions,
possessions), 2×12×u16 stats, optional ext blob. Beat text is presentation — rebuilt client-side.

**Frame layout** (per snapshot, per seat): `[tick u32][ackSeq u32][flags u8][mask u16]
[bodyLen u16][body][baseTick u32 (deltas only)][extLen u16+ext?][hashLen u8+serverHash?]`.
- **Baseline** (flags bit 0): body = full DDSN blob. Sent on room start, on reconnect, every 60th
  snapshot (2 s), and whenever the blob length changes or exceeds MAX_CHUNKS.
- **Delta** (flags bit 0 = 0): body = changed 64 B chunks (MAX_CHUNKS 16 → blobs ≤1024 B go
  delta-only; the DDSN blob is ~537 B → typically 1–4 chunks ≈ 128–256 B on the wire).
  **Deltas name their base tick** (the tick of the snapshot they were diffed against) so a client
  under jitter reordering patches against the right base — or drops the frame instead of
  corrupting state (drop is safe: the next baseline heals).
- **ackSeq** echoes the last INPUT seq the server consumed from THAT seat → the client replays
  only unacked pending inputs (rollback-reconciliation).
- **serverHash piggyback**: the room's own `game.hash()` rides every snapshot; any client (and
  the net-sim harness) can prove convergence per-frame: `applyMatchSnapshot(...); hash() === serverHash`.

## 4. Client prediction & reconciliation (client-side, non-authoritative)

1. WELCOME → create prediction sim with the room seed; GO → sim.start().
2. 60 Hz: autopilot/keyboard → `sendInput` (seq auto) → push to `pending` → prediction step (2×120 Hz).
3. Snapshot: capture remote position into the interpolation buffer (BEFORE restore), then
   `applyMatchSnapshot` (authoritative restore), record hashOk/hashMiss vs the piggyback, drop
   acked inputs from `pending`, replay the rest onto the restored state.
4. Remote player renders from the 100 ms interpolation buffer (never raw snapshot jitter).

Reconnect: client stores the WELCOME token; on a dropped socket it sends RECONNECT(token) within
the **30 s rejoin window** → room reattaches the seat, resends a full baseline, snapshots resume
(no GO resend — resumed snapshots are the live signal). After the window the room forfeits the
absent seat (opponent wins, results phase, room closes ~8 s later). FORFEIT from a client ends
the match immediately the same way.

## 5. Server validation & hardening (step 1, G.2)

- **Origin check**: browser Origin host must match the Host header, localhost/127.0.0.1, the
  `DD_NET_ALLOW_ORIGIN` env, or the `*.e2b.app` preview domain; headless Node clients (no Origin)
  are allowed (harness path). Rejections counted in `rejectedOrigin`.
- **Frame caps**: ≤1400 B payload (MAX_FRAME), ≤400 frames/s per socket (burst-tolerant above the
  60 Hz send budget), malformed/oversized frames → kick.
- **INPUT rate cap**: 300/s per seat (2.5× the 120 Hz tick budget) → violations; kick at 8
  violations within a 5 s window.
- **Action edge cap**: steal/block edges honored ≤3/s; beyond that the flag is STRIPPED (the
  attempt is dropped, a violation is counted, sim cooldowns still gate).
- **No client-trusted outcomes**: no protocol op can mutate score/winner/possession — clients
  send INTENT only (INPUT/FORFEIT). Negative-test asserted in `tests/unit/p5-net.test.ts`
  (every op value sent as a client frame → score unchanged; unknown ops are violations).
- **Capacity**: MAX_ROOMS 40, MAX_SOCKETS 100; room loop at 2 ms pacing with a per-room 120 Hz
  accumulator; `tickMs` telemetry (`avgTickMs` measured 0.04–0.09 ms/room, budget ≤10 ms/8 rooms).

## 6. Race-mode rules (server layer above the sim, D-24)

`RACE_SPOTS(rimX)` (packages/sim, single source): 5 rack spots at 4.5 m, angles 0/45/90/135/180°.
On a `score` event: on-spot make (release within 1.2 m of the CURRENT rack spot) → +2 and the rack
advances; rack complete (5) → +3 bonus and the rack wraps; off-spot make → +1 (no advance).
Any make extends the streak; streak ≥3 → +1 per make. Miss (`rimout`, carries the shooter since
the P5 `SimEvent` fix) or being blocked resets the streak. Win at 21 points (or `quick.targetScore`)
→ results. Race state travels in the 8 B ext blob `[v,rack0,streak0,pts0,rack1,streak1,pts1,0]`
piggybacked on every snapshot; the live opponent ticker renders from it.

## 7. Testing contract (G.4 / D-25)

- **Unit** (`tests/unit/p5-net.test.ts`, 22 tests): DDSN roundtrip hash equality on live matches
  (incl. ext blobs + typed error on garbage), protocol codec roundtrips, chunk-delta
  encode/decode (delta < baseline), REORDER drop-then-apply regression, 1000-frame fuzz (never
  throws, JUNK op never decodes), truncated/oversized → null, lag-comp resolveDefense contract
  (crafted geometry: live check fails at 1.4 m, rewound view at 0.7 m rescues the steal,
  outcome applies to live state), race rules table, room lifecycle (30 Hz streams through the
  REAL reassembly path + convergence proof into a fresh game), input-flood/action-spam/no-score-op
  negatives, disconnect → 30 s window → timeout forfeit, explicit forfeit (from countdown too —
  forceResults walks legal FSM edges), token reconnect baseline.
- **net-sim harness** (`packages/tools/src/net-sim.ts`, `npm run net:sim`): spawns the REAL
  dist/server, drives it with two headless NetClient+sim clients through per-direction
  latency/jitter/loss shims (loss applies to the SNAPSHOT stream only — control/input frames ride
  TCP semantics). Matrix latency 30/80/150 ms ±20 × loss 0/2/5%: convergence 100%/cell asserted
  via the serverHash piggyback, RTT ≈ 2×latency, drift ≤ RTT/2 backlog, full match per cell,
  0 violations. `--reconnect` mode: hard cut mid-match → token rejoin → baseline → match completes.
  `--soak 1800`: 30-minute two-client soak (consecutive matches; mid-soak disconnect/reconnect
  probe on a match-relative cut). Results → `logs/p5-netmatrix.json`.
- **E2E** (`tests/e2e/net.spec.ts`): the G.4 acceptance on the LIVE server — two INDEPENDENT
  browser contexts complete a full 1v1 match (results phase + winner on both, agreeing scores,
  hashMiss 0 through the real browser client, ackSeq/RTT live, server violationsTotal 0);
  practice mode coach feedback via REAL keyboard events; shooting race vs AI (racePts accrue);
  private room create → join by code → forfeit decides. Evidence: `evidence/p5-*.png`.
- **Auto-pilot contract (D-25)**: deterministic test driving — the e2e/harness set an autopilot
  flag that produces the SAME intent stream a human input device would (keyboard for local modes,
  NetClient INPUT for net modes); tests never inject sim state and never report outcomes.

## 8. Known limitations (P5 dev scope, documented)

- avg RTT fixed at 80 ms server-side (client PING echo not yet fed into per-seat lag comp).
- Snapshot loss redundancy is the 2 s forced baseline + baseTick drop-safety (no piggybacked
  redundant delta streams yet).
- Practice Mode AI difficulty uses the local `createAI` 'pro' profile; the difficulty-select UI
  is the menu's data-diff buttons (drives net rooms + local games).
- Server is single-process; capacity numbers are provisional (tick budget measured per room).
- No movement-plausibility check yet beyond rate/action caps (positions are server-simulated, so
  clients cannot assert positions at all — the attack surface is input rate only).
