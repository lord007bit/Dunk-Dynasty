---
name: animation-runtime-ik
description: Custom skeletal animation runtime — clip sampling, blend trees, layers, two-bone IK, foot placement, GPU skinning. Use in packages/engine/anim and character work.
---

# Animation Runtime & IK

## Purpose
Own animation system: sampling glTF clips, blend trees, upper/lower body layers, crossfades,
additive lean, two-bone IK (arms/legs), foot placement, look-at, animation events, GPU skinning.

## Sources (verified Stage 0)
- `.github-resources/ozz-animation` (MIT, SHA 744eb9d9) — canonical math for sampling/blending/IK
  (src/animation/runtime, include/ozz/animation). We implement our own TS runtime; ozz is the oracle.
- glTF 2.0 spec skin/animation chapters (weights, joint matrices, inverse bind matrices).

## Recipes
- Sample at sim rate, interpolate at render rate (prev/curr pose buffers).
- Blend tree: 1D locomotion param (idle→walk→jog→sprint), directional 2D variants, crossfade 150–250 ms.
- Layers: lower-body (locomotion) + upper-body (dribble/shoot/steal) via joint masks; additive lean layer.
- Two-bone IK for hand→ball contact corrections and foot placement; clamp knee/elbow hint angles.
- Animation events fire at clip normalized time; only gameplay-safe events allowed in sim (deterministic).
- GPU skinning: joint matrices in storage buffer, 4 influences/vertex, ≤128 joints per skin.

## Guardrails
- No pose allocations per frame (pre-allocated pose buffers per skeleton).
- Foot-sliding check: projected foot velocity vs ground velocity on planned paths (test).
- Clip continuity test: consecutive clips in a blend must not pop (max joint delta per ms threshold).

## Phase mapping
P2 (playback, skinning, retarget map) → P3 (blend trees, IK, game-feel) → P7 (polish pass).
