---
name: asset-sourcing-licensing
description: Asset sourcing strategy, license verification protocol, QC bake-offs and attribution rules for all Dunk Dynasty content. Use in Stage 0 research, Phase 2 acquisition and any new asset.
---

# Asset Sourcing & Licensing

## Purpose
Get production-quality assets legally and verifiably; avoid licensing landmines and toy-quality characters.

## Sources (verified Stage 0 — see docs/ASSET_INVENTORY.md for full candidate tables)
- Mixamo (Adobe): characters/animations free for commercial use, MUST be incorporated into the project,
  NEVER redistributed standalone; no attribution required; Adobe account needed; terms may change.
- Quaternius packs (CC0): Universal Animation Library 120+ clips, retarget-friendly rig; GLB/FBX.
- Sketchfab: CC-BY/CC0 filter; verify per-model license badge at download time; attribute in ASSET_LICENSES.md.
- ambientCG / PolyHaven (CC0): PBR textures, HDRIs. Kenney (CC0): UI sfx, particle sprites.
- FreePD / OpenGameArt CC0 collections / Sonniss GDC bundles: music & ambience candidates.
- REJECTED on principle: NBA player likenesses (paid + personality rights), CC-BY-NC anything (non-commercial).

## Recipes
- License verification protocol per asset: record source URL + license name + verbatim license note +
  screenshot/date + SHA256 into docs/ASSET_LICENSES.md BEFORE the file is accepted by the pipeline.
- CC0-first policy; CC-BY acceptable with attribution; NC/ND/always-violating sources excluded.
- Character bake-off (P2 week 1): import top candidates → QC gate → side-by-side bench renders → pick.
- Attribution bundle ships inside the game (credits screen + docs file) regardless of requirement.

## Guardrails
- No asset enters `assets/` without a license record — pipeline hard-fails otherwise.
- Mixamo-derived exports stay embedded in the project build; never re-shared as standalone assets.
- If a candidate's license is ambiguous, treat it as rejected until clarified.

## Phase mapping
Stage 0 (research) → P2 (character/court acquisition + bake-off) → P6 (audio/fonts) → any phase adding content.
