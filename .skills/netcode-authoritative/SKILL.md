---
name: netcode-authoritative
description: Authoritative server architecture, binary protocol, prediction/reconciliation, interpolation, lag compensation and validation for Dunk Dynasty multiplayer. Use in packages/server and engine/net.
---

# Authoritative Multiplayer Netcode

## Purpose
Real client–server 1v1: server runs the shared sim authoritatively at 30 Hz; clients predict
their own entities and reconcile; remote entities interpolate.

## Sources (verified Stage 0)
- `.github-resources/ws` (MIT, SHA 0cc91857) — transport npm dep; README patterns (binary frames, external HTTP server upgrade).
- Gaffer on Games — Networked Physics series (determinism, snapshots, lag compensation concepts).
- Glenn Fiedler "What every programmer needs to know about game networking" — model selection rationale.

## Recipes
- Protocol: JSON handshake/lobby; in-match binary LE frames — INPUT {seq u32, axes 2×i16, buttons bitmask, tick u32} ≈ 11 B;
  SNAPSHOT {tick u32, ackSeq u32, per-entity: id + comp bitmask + quantized fields (vec3 @1 mm, quat 16-bit)}.
- Prediction: client re-simulates own player + held ball from last acked snapshot with pending inputs;
  mismatch → replay pending inputs; error > snap threshold → snap (camera-side smoothing).
- Interpolation: remote entities 100 ms behind (tunable per measured latency).
- Lag comp: steal/block/contest checks rewind defender state by RTT/2 bounded 250 ms.
- Validation: speed ≤ vmax×1.2, teleport ≤ 3 m/tick, action-rate caps; violations logged → disconnect on repeat.
- Client CANNOT report scores/results — server sim is the only source of match truth.

## Guardrails
- Rate limit 120 pkt/s per client; oversized packets dropped.
- Sim determinism makes client/server divergence structural-minimized; net-sim harness (tools/net-sim)
  runs headless two-client tests: latency {30,80,150} ms × loss {0,2,5}% × jitter ±20 ms → convergence + hash equality.
- Reconnect: session token + 30 s rejoin window + snapshot resend; abandoned → forfeit.

## Phase mapping
P1 (WS heartbeat spike — preview verification ONLY, not production networking) → P5 (full stack) → P8 (disconnect-storm audit).
