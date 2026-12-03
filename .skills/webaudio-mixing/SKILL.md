---
name: webaudio-mixing
description: Web Audio engine architecture — device unlock, buses, spatialization, buffer pools, RTPC. Use in packages/engine/audio and the audio design pass.
---

# Web Audio Mixing

## Purpose
Engine-owned audio: playback graph with buses (master/music/sfx/amb/ui), positional panners,
voice pooling/priority, real-time parameter control, autoplay-policy handling.

## Sources (verified Stage 0)
- Web Audio API spec + MDN (AudioContext, GainNode, PannerNode, decodeAudioData).
- howler.js (MIT) — evaluated, rejected as dependency (we need buses/RTPC); its unlock/pool
  patterns noted. Not cloned.

## Recipes
- Unlock: resume AudioContext on first user gesture; capability-guard everywhere; preview iframe is
  sandboxed — audio requires user interaction, menu plays after first click (accepted UX).
- Buses: master → {music, sfx, amb, ui}; per-bus gain + analyzer for the settings screen; duck music on score beats.
- Positional: PannerNode HRTF for court sounds (dribble, squeaks, rim clang) fed from sim event positions.
- Buffers: decodeAudioData once at load into pools; voice limit (e.g. 24) + priority steal; no allocation on trigger.
- RTPC: e.g. dribble intensity → playback rate + filter cutoff; streak meter → music filter energy.

## Guardrails
- Never create AudioNodes per frame in hot loops; reuse pools.
- All audio event triggers come from the event bus (same events drive VFX/HUD).

## Phase mapping
P1 (minimal: context, unlock, master bus, one-shots for diagnostics) → P6 (full design/mix pass) → P7 (polish/RTPC).
