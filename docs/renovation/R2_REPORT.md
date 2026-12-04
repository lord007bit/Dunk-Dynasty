# R2 — Server Security & Lifecycle

**Status:** implementation complete for owner review; R3 has not been started. R1 is owner-approved, including its documented missing-browser limitation. This report records local tests, not a deployment or a release security audit.

## Acceptance assessment

The R2 implementation and focused acceptance checks are complete **for the tested single-process server configuration**: actual WebSocket clients exercise malformed traffic, unrelated concurrent matches, matchmaking, cancellation, capacity, reconnect/replay/expiry, forfeit/timeout across phases, finalization and resource limits. An actual separately spawned production-mode server is also tested. The focused suite and existing Phase 5 networking tests pass. Historical Phase 6–7 failures remain intentionally unresolved and browser E2E remains unverified, as authorized.

This is not proof against all attacks, a public deployment, authenticated accounts, durable exactly-once database transactions, or browser compatibility. The existing gameplay/client debug hooks and 2D match are not a production-ready game. See limitations below; acceptance is subject to owner review.

## Changes made

### Wire protocol and per-connection isolation

- `packages/net/src/protocol.ts`: `decodeFrame` now requires exactly one complete frame per WebSocket message, rejecting trailing bytes as well as truncation and oversized frames. `encodeFrame` uses the correct three-byte header in its 1,400-byte ceiling. HELLO strings use strict UTF-8 decoding.
- `packages/server/src/net/manager.ts`: accepts only binary messages; validates direction, state and payload length **before** dispatch or reading. Client ops are HELLO (structural length/code/name checks), INPUT (11 bytes, axes within ±1000), FORFEIT (0), RECONNECT (16), PING/PONG (4 each), and DISCONNECT (0); all server-only/unknown opcodes are rejected. HELLO checks protocol version, mode, difficulty, room-code alphabet, name length and control characters. The original encoder emits up to six trailing zero padding bytes; precisely that legacy padding is accepted. PONG is safely ignored pending R4's server RTT probe.
- Empty/truncated PING no longer reaches an unchecked `getUint32`; `Room.handleFrame` also checks PING length defensively. Client `PONG` and `DISCONNECT` handlers check their payload lengths before reading. Malformed messages close only their connection, and socket errors are consumed. The room loop isolates an unexpected room-update failure from other rooms; outbound sends guard closed/failing sockets.
- The actual `/net` transport uses `maxPayload: 1400` **before message dispatch** and disables compression. Connections are capped at 100 globally and 30 per direct socket address; rooms at 40; per-connection traffic at 240 messages/s; outbound buffering at 256 KiB. New handshakes time out at 10 s, queued connections at 120 s and inactive room connections at 60 s. Dev `/ws` has a 1 KiB payload ceiling, a 50-connection cap and a 120 messages/s cap. These are fixed initial limits, not load-tested capacity recommendations.

### Handshake, queue, rooms and reconnection

- Connection state is explicitly `new`, `queued`, `room` or `closing`. A socket gets one HELLO; repeated HELLO and RECONNECT outside the new state are rejected. DISCONNECT closes cleanly and removes queued connections. Queue pairing no longer removes the last unrelated waiter with `splice(-1, 1)`; stale entries are pruned and names retained. Private joining only takes an unoccupied, never-assigned seat before the match begins; connected human seats, rather than placeholder seats, determine when to start. Room codes use cryptographic randomness and collision checking.
- Seat tokens are 16 bytes from `crypto.randomBytes`, matched with constant-time comparison. Reconnect is allowed only for a disconnected, non-AI seat within 30 seconds, never for a currently occupied seat or finalized room. A successful reconnect rotates the token **before** returning WELCOME; an old token cannot replay or reclaim the seat. Disconnect clears stale human input. Tokens remain bearer credentials, not authenticated identity; a valid stolen token can still be used during its window if the seat is disconnected.
- Tokens and room state are in memory only. Server restart, reconnect-while-connected, old tokens after rotation and expired windows do not restore a seat. Existing clients using WELCOME tokens remain wire-compatible, but clients must use a fresh socket for a new HELLO and retain the newly rotated WELCOME token. Production clients must send an allowlisted Origin.

### Match termination

- `packages/server/src/net/room.ts`: forfeit and disconnect timeout traverse legal FSM edges from `intro`, `countdown`, `play` and `beat` to `results`. A single idempotent finalization path locks the result, emits a snapshot, optionally invokes one frozen in-memory `onFinalized` record with mode, seats, score, stats and race points, and schedules room closure. Natural game/race completion uses the same finalization path. Repeated forfeit, timeout or update cannot change the winner or invoke that hook twice; a hook exception does not prevent result delivery. Results snapshots are paced to one per second rather than one per 2 ms manager iteration.
- The callback is an integration boundary only: it is **not** a durable transaction, profile update, XP/ELO calculation, database write, or retry mechanism. If a future persistence callback fails or the process crashes, durable exactly-once recording still needs R6 design and tests.

### Production-facing boundaries

- `packages/server/src/index.ts`: development is the default and continues to bind `0.0.0.0` for development previews. `NODE_ENV=production` defaults to loopback `127.0.0.1` for a TLS-terminating reverse proxy; `DD_BIND_HOST` can explicitly override the bind address. The server itself does **not** implement TLS.
- Production startup fails closed unless `DD_ALLOWED_HOSTS` contains comma-separated exact Host header values and `DD_NET_ALLOW_ORIGIN` contains comma-separated exact HTTPS origins. All HTTP and WebSocket requests require an allowed Host; `/net` requires an allowed Origin, and missing/non-allowlisted origins are rejected. No `X-Forwarded-For` or forwarded host is trusted. Configure the proxy to preserve an allowed Host, use TLS/WSS end-to-end at the edge, and restrict direct access to the backend. The per-address cap sees the **direct peer**, so an unconfigured proxy/NAT can make multiple users share the 30-connection limit; do not blindly trust forwarded headers.
- Production disables `/ws`, `/net/stats`, `/api/client-log`, the bench/sandbox/decode-probe HTML routes and source-map responses; production `/health` returns only `{ "ok": true }`. Static file containment checks now require a path boundary, and stream errors are isolated. Development continues to allow same-host WebSocket origins and no-Origin headless clients; extra development origins may be provided as exact origin or host values in `DD_NET_ALLOW_ORIGIN`.
- Example configuration shape (replace with the actual trusted deployment values):

```sh
NODE_ENV=production \
DD_ALLOWED_HOSTS=game.example.test \
DD_NET_ALLOW_ORIGIN=https://game.example.test \
PORT=4173 npm run server
```

No production host, TLS endpoint, external proxy or actual deployment was configured or verified. The current game's debug hooks and broader production packaging still require later-stage work; hiding development endpoints does not make the current client release-ready.

## Test execution and actual results

Node 22.22.3 / npm 10.9.8. Pinned lockfile dependencies were installed using `npm_config_nodedir=/usr/local npm ci --no-audit --no-fund` (exit 0; local matching Node headers as in R1). No dependency or lockfile version changed. Builds and test output use R1's ignored/disposable locations.

| Command | Result |
|---|---|
| `npx vitest run tests/unit/r2-security.test.ts tests/unit/r2-production.test.ts tests/unit/p5-net.test.ts` | **Exit 0: 3 files, 54 tests passed** (28 R2 lifecycle/security, 4 production, 22 existing Phase 5). |
| `npm run lint` | **Exit 0.** |
| `npm run build` | **Exit 0.** |
| `npm run typecheck` | **Exit 2:** six package project checks pass; test project reports the same 30 Phase 6/7 missing module/export, dependent type and `Room.rttProbe` diagnostics recorded in R1. |
| `npm run test` | **Exit 1:** 29 passed, 4 failed files (33); 216 passed and 4 failed tests (220). Three failing files cannot collect because Phase 6/7 modules are absent; four executing `p7-netfeel` tests fail because the RTT probe is absent. Uncollected tests are not in the 220 count. |
| `git diff --check` and protected SHA-256 comparison | Passed; see preservation section. |

Focused test details:

- Real `ws` clients connect to a real `WebSocketServer` and `NetManager`: empty and truncated PING, invalid lengths and direction for every listed opcode, text frames, trailing bytes, out-of-range input, malformed HELLO padding, and transport oversize. All **256 opcode values** are also sent as truncated wire frames on actual connections; a separate healthy match remains responsive.
- Two simultaneous matches survive one malformed participant; three or more matchmaking participants pair without losing a waiter; queue cancellation, repeated HELLO and a full private room are exercised.
- Real sockets verify live-seat takeover rejection, reconnect, new token issuance, old-token replay rejection, expiry and another seat's continued connection. To avoid waiting 30 seconds, the expiry/timeout tests adjust the in-memory disconnect timestamp; the reconnect frame and subsequent server response use real sockets.
- Real socket forfeits and timeout-triggered final snapshots cover `intro`, `countdown`, `play` and `beat`; both clients' decoded authoritative snapshots agree in the explicit two-client result test. Direct room tests cover those phases plus already-`results`, repeated calls, a stable winner, legal transitions and one callback invocation. Phase and timeout setup in these tests is controlled directly; this is not a browser-driven full match.
- Flooding tests exercise the message-rate ceiling, 30-per-address connection limit, 10-second handshake and 60-second idle policy, with clock fields adjusted for timeout tests. A separately spawned **actual server entry point** tests production Host and Origin behavior, startup failure without allowlists, disabled dev routes, dev quick-match override being ignored, and the actual WebSocket transport payload ceiling.

The missing Playwright Chromium browser from R1 was not installed or re-tested, per authorization. Browser E2E, long-duration load/soak, internet latency/jitter, external TLS/proxy deployment, authentication/identity and a final vulnerability audit were not run. `npm run ci` was not run because it stops at the known typecheck failure; the individual commands above were actually run.

## Evidence and scope verification

Before installation and testing, SHA-256 hashes were recorded for 2,107 tracked paths under `data/`, `docs/phase-reports/`, `logs/`, `evidence/`, `test-results/`, `assets/`, `assets-src/`, `artifacts/`, `.github-resources/` and `.skills/`. The final comparison passed for **all 2,107 files**, including each of the six protected SQLite main/WAL/SHM files. No historical database was opened, migrated, deleted, overwritten or modified, and the destructive Phase 6 smoke script was not run. `package-lock.json` remains SHA-256 `3991a5c2ace1f53bd7829dafe454b341238b78932cdc1013cddb0f8158e48ae9`. No simulation, gameplay, 3D, asset or profile/progression/customization/audio implementation was changed.

Modified source: `packages/net/src/{protocol,client}.ts`, `packages/server/src/index.ts`, `packages/server/src/net/{manager,room}.ts`. New tests: `tests/unit/r2-security.test.ts`, `tests/unit/r2-production.test.ts`. Documentation: this report and a progress-only update to `plan.md`.

## Deferred work and remaining risks

- **R3:** usable game entry/shell, playable controls, UI and gameplay fundamentals. Current client debug hooks remain and must not be treated as a production UX or trusted integrity mechanism.
- **R4:** original Phase 7 measured RTT/adaptive interpolation, lag-compensation units, exact-once input edges, reconciliation, browser reconnect UX and authoritative race semantics. The known `p7-netfeel` failures remain; R2 does not assert fair or stable gameplay under impairment.
- **R5:** integrate the existing engine into a full authoritative 3D multiplayer match.
- **R6:** missing Phase 6–7 modules, identity/profile policy and persistence, transactional durable exactly-once outcome recording, rewards, settings, UI/audio and 3D polish. Existing historical SQLite groups remain protected.
- **R7 / suitable earlier test environment:** matching Chromium, real browser/E2E coverage, device/GPU verification, security/privacy audit, deployment, TLS/proxy review and measured capacity/soak. The current tests are local; origin checks are not authentication and IP limits are not a DDoS defense. A shared reverse proxy requires a deliberate trusted-client-address design before production scale.

**Stop:** await owner review and explicit authorization for R3. No automatic next stage or original Phase 8 work.
