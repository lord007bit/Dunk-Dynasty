---
name: release-readiness-security
description: Production packaging, server hardening, deployment guide standards and final-audit honesty rules. Use in P5 hardening, P8 audit and any deployment step.
---

# Release Readiness & Security

## Purpose
Ship a verifiable release: hard build, hardened server, honest documentation of what works where.

## Sources (verified Stage 0)
- OWASP cheat-sheet basics for WebSockets (auth, origin checks, rate limiting, input validation).
- esbuild (MIT) release flags (minify, sourcemaps, target) — npm dep.

## Recipes
- Server hardening: origin/host allowlist for WS upgrade, auth tokens on join, per-IP room caps,
  action-rate validation (netcode skill), structured logs, graceful shutdown, DB (SQLite) init + backups note.
- Client release: minified bundles + source maps retained privately, cache-busted manifest, CSP header
  (self-only), no eval, no external requests (verified by test asserting zero cross-origin calls).
- Deployment guide: env vars, TLS termination, single-origin static+WS, DB path, health endpoint,
  scale limits (rooms per process measured, not guessed).
- Final audit: claim matrix — every feature × {VERIFIED w/ evidence | PARTIAL | NOT VERIFIED}.

## Guardrails
- "Deployed online multiplayer" is claimed ONLY after an actual deployment + 2-client internet test (A4).
- Never ship dev resources (.github-resources, .skills) inside the production build.

## Phase mapping
P5 (hardening + validation) → P8 (release candidate + audit + deployment guide).
