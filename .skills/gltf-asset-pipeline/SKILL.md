---
name: gltf-asset-pipeline
description: GLB/meshopt import pipeline recipes, QC gates, manifest generation and missing-asset handling for all Dunk Dynasty 3D content. Use when importing or validating any model.
---

# glTF Asset Pipeline

## Purpose
Every binary asset enters the game through the scripted pipeline: `assets-src/ → tools/asset-pipeline → assets/ + manifest.json`. No hand-copied files, ever.

## Sources (verified Stage 0)
- `.github-resources/gltf-transform` (MIT, SHA 8e2a94a2) — CLI (`@gltf-transform/cli`) recipes in
  `packages/cli`; we npm-install in P2, source here is for verifying exact behavior.
- `.github-resources/meshoptimizer` (MIT, SHA f0a684f1) — meshopt codec; runtime decoder npm `meshoptimizer`.
- `.github-resources/gltf-sample-assets` (per-asset CC0/CC-BY, SHA e124e8d8) — parser conformance fixtures.

## Recipes
- Standard optimization chain: `gltf-transform prune → weld → join → quantize → meshopt` (order matters).
- Textures: WebP/PNG ≤2048²; metallic-roughness packed into ORM; sRGB flags verified per channel.
- Characters: verify skin joints ≤ 128 (our uniform budget), 4 influences max, normalize weights.
- Manifest: hash (SHA-256), size, loader hints per file; regenerate deterministically; CI diffs it.
- QC gate (scripted, must pass before acceptance): triangle budgets (player ≤30k, court ≤100k, ball ≤5k,
  hoop ≤15k), UV sanity, material count ≤4/mesh, bounds normalized (player 1.9–2.1 m),
  rim torus radius within tolerance of sim constant (0.2286 m), animation ≤60 fps + loop flags,
  license recorded BEFORE file accepted.

## Guardrails
- Loader fails loudly-but-gracefully: missing asset → magenta placeholder + error surface + log line.
- Never trust file names for semantic meaning; manifest metadata is the contract.
- Meshopt-decoded buffers must be bounds-checked; a corrupt file may not crash the frame loop.

## Phase mapping
P1 (GLB v1: static meshes+textures; conformance tests vs sample-assets) → P2 (v2: skins, anims,
meshopt decode, full QC gate in CI) → P7 (texture budget audit, KTX2 decision point if VRAM demands).
