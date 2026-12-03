# Asset Inventory — Stage 0 Research (2026-11-21)

**Status: RESEARCH ONLY. No production assets have been downloaded or integrated.** Everything
below is a researched candidate with license notes to verify at download time (Stage "acquired"
columns show: not yet). Acquisition happens in Phase 2 (visuals) and Phase 6 (audio/UI) via the
pipeline QC gate (`.skills/asset-sourcing-licensing`). License protocol: record source URL +
license + verbatim note + date + SHA256 BEFORE acceptance.

Legend: Decision = SHORTLIST (candidate winner) / BACKUP / REJECTED / LEAD (needs verification).

## 1. Player characters — **#1 project risk (R2)**

| Candidate | Source / License | Format | Technical | Quality read | Decision |
|---|---|---|---|---|---|
| Mixamo character (e.g. "X Bot"/"Y Bot"/"Leonard"/"Claire" class) + custom kit retopology | Mixamo (Adobe) — free, commercial OK, **in-project only, no standalone redistribution**; no attribution req.; Adobe account; terms may change | FBX→GLB | Auto-rigged humanoid, Mixamo skeleton = animation ecosystem key | Professional humanoid base; faces/hair decent; needs basketball kit clothing to avoid "robot" look | **SHORTLIST (primary)** |
| Quaternius "Universal Animation Library" char + Quaternius character packs | quaternius.com — **CC0**, GLB/FBX/Blend | GLB | Universal humanoid rig, retarget-friendly (explicit Mixamo compatibility) | Stylized low-poly; clean topology; NOT photoreal — game needs material/lighting uplift to hit art bar | **BACKUP (CC0 floor)** + **SHORTLIST for animation library** |
| Sketchfab "Man Player" (RiverofCreative, 44.6k tris) | Sketchfab **CC-BY** (verify badge at download) | FBX/GLB | Character-Creator-based, rig compatibility unknown | Realistic-ish; texture quality varies; re-rigging risk | LEAD for bake-off |
| Sketchfab "Basketball player" (3DDomino, 843k tris) | Sketchfab **CC-BY** | FBX | Ultra-heavy scan-like mesh, likely needs full retopo+re-rig (days of work, no Blender here) | High detail | **REJECTED** (budget/R2: too heavy for pipeline without DCC tools) |
| CGTrader "Basketball Player" (700k poly, OBJ) | CGTrader Royalty-Free (no-AI terms — verify full EULA) | OBJ | Poly-heavy, "intended for rigging" = not rigged | High | **REJECTED** (unrigged + heavy) |
| NBA player models (3dpassion: LeBron/Simmons/CP3) | Paid Sketchfab Store + **real-person likeness rights** | FBX | Rigged | High | **REJECTED** (likeness/personality rights + paid + identity conflict with original-IP requirement) |
| KayKit/other CC0 sports characters | (not found for basketball) | — | — | — | **REJECTED** (no basketball-appropriate CC0 character found — recorded gap) |

**Character strategy (R2 mitigation, P2 week-1 bake-off):**
1. Primary: Mixamo base character → custom basketball kit (jersey/shorts/shoes) as separate
   skinned clothing meshes we author from CC0 texture/base meshes; 4+ kit colorways for customization.
2. Secondary: Quaternius CC0 rig + universal rig retarget as the guaranteed-license floor.
3. Bake-off gate: top-2 candidates through the QC gate + bench render side-by-side → user approval.
   Honest note: without Blender in the sandbox, deep retopology is NOT possible — candidates must
   arrive game-ready or be kit-swapped (strategy 1), which is why Mixamo-first is primary.

## 2. Animations — **#2 risk (R3)**

| Candidate | Source / License | Content | Decision |
|---|---|---|---|
| Mixamo motion library (locomotion, jumps, landings, idle, celebrations, humanoid emotes) | Mixamo — free w/ account, in-project use | 100s of clips on Mixamo skeleton | **SHORTLIST** (locomotion/jump/celebration base) |
| Quaternius Universal Animation Library | **CC0** (verified listing) | 120+ clips: 8-dir locomotion, jog/sprint, push, emotes; universal rig retargetable to Mixamo-compatible rigs | **SHORTLIST** (CC0 locomotion base — avoids Mixamo single-source risk) |
| Basketball-specific clips (dribble/crossover/stepback/dunk/steal/block) | Mixamo has only a few sports-adjacent clips; Fab "Basketball Animation Pack" (Ailive mocap, 5 clips) exists — Fab EULA, license terms need verification; Roblox-format packs exist but wrong format/paid | — | **LEAD** — expect to hand-author most basketball-specific motion procedurally: dribble/crossover ball path + upper-body layers + IK. This is designed-in (procedural ball handling decouples gameplay from clip availability) but remains honest top risk |
| Animo "Basic Basketball + Dunk" packs (seen in community project usage) | Unverified (possibly paid/unclear) | Basketball mocap set | **LEAD only** — verify license before any consideration |

## 3. Basketball

| Candidate | Source / License | Technical | Decision |
|---|---|---|---|
| Sketchfab "Basketball Ball" (Pitchforkone, 480 tris, 4k PBR) | Sketchfab **CC-BY** (verify) | GLB, game-ready, PBR | **SHORTLIST (hero ball)** |
| Sketchfab "Basketball" (Mauro3D, 12.1k tris) | Sketchfab **CC-BY** | GLB | BACKUP (higher detail variant) |
| Sketchfab "Basketball Ball Model" (ihArts, 1.8k tris) | Sketchfab **CC-BY** | GLB | BACKUP (cosmetic variants) |
| Khronos sample assets (CC0 subset cloned) | glTF-Sample-Assets sparse clone | — | Parser fixtures only, not game content |

## 4. Hoop assembly (rim/backboard/net/pole)

| Candidate | Source / License | Technical | Decision |
|---|---|---|---|
| Sketchfab "Basketball hoop" (KidBi-Gaming, 5.2k tris) | Sketchfab **CC-BY** (verify) | Separate meshes for rim/net/backboard/pole, correct scale/pivots, clean UVs — exactly our QC shape | **SHORTLIST** |
| Sketchfab "Basketball Hoop" (Alec Huxley, 38k tris) | Sketchfab **CC-BY** | Prop-grade | BACKUP |
| Rim/net authored by us to sim constants (torus r=0.2286 m) if QC tolerance fails | n/a | — | FALLBACK (QC gate decides in P2) |

## 5. Courts & environments

| Candidate | Source / License | Technical | Decision |
|---|---|---|---|
| Sketchfab "BasketBall Court" (Stew004, 172k tris) | Sketchfab **CC-BY** | Full court scene; heavy → prune/decimate via pipeline | LEAD (street court base) |
| Sketchfab "BASKET BALL COURT" (Shayan4321, 35.3k tris) | Sketchfab **CC-BY** | Low-poly court | **SHORTLIST** (within tri budget after QC) |
| Sketchfab "Low Poly Basketball Court" (Waven, 11.2k tris incl. 7-bone players) | Sketchfab **CC-BY** | Court + props; toy players = discard, court/props usable | LEAD (props) |
| Sketchfab "Basketball Court" (LazySakana, 81.6k tris) | Sketchfab **CC-BY-NC** | — | **REJECTED** (NonCommercial license) |
| Textures: ambientCG (CC0), PolyHaven (CC0) — asphalt, concrete, hardwood, painted lines, plaster, metal | ambientcg.com / polyhaven.com — **CC0** | PBR sets, 2–4k | **SHORTLIST** (court materials) |
| PolyHaven HDRIs (CC0) for environment tint per court | **CC0** | EXR | SHORTLIST |
| Crowd: billboard impostors from PolyHaven people scans (CC0) or authored sprites + VFX textures (Kenney Particle Pack, CC0) | **CC0** | PNG | SHORTLIST (arena court, P7) |

**Court plan:** 4 courts — (1) street dusk, (2) urban neighborhood, (3) indoor arena, (4) premium
night. Bases from shortlisted CC-BY models + our material/lighting work; every court passes the QC
gate; attribution recorded. Original identity comes from lighting/props/UI, not copied layouts.

## 6. Audio

| Category | Candidate | Source / License | Decision |
|---|---|---|---|
| UI SFX | Kenney "Interface Sounds" (100 clicks/feedback) | kenney.nl — **CC0**, OGG | **SHORTLIST** |
| VFX sprites | Kenney "Particle Pack" (80+ sprites) | **CC0** | **SHORTLIST** |
| Music | FreePD (freepd.com, **CC0**) "Upbeat/Electronic" categories; OpenGameArt CC0 upbeat/electronic collections | CC0 | **SHORTLIST** (2 tracks: menu + match energy) |
| Ambience/crowd | freesound.org CC0-filtered searches (crowd loops, court ambience); Sonniss GDC bundles (royalty-free, verify per-bundle terms) | CC0 / royalty-free | LEAD — verify per-item |
| Gameplay SFX | dribble/bounce, rim clang, swish, sneaker squeaks, whistle, buzzer | freesound CC0 filter; record-substitute policy if quality insufficient | LEAD — verify per-item |
| Music licensing risk | — | — | Mitigation: CC0-only candidates pre-vetted in P6; attribution even when unrequired |

## 7. UI resources
- Fonts: OFL display face (condensed/impact class for scoreboard feel) + OFL text face (UI body) —
  bundled WOFF2; candidates evaluated at P6 acquisition (e.g., Archivo/Oswald/Inter class, all OFL).
- Icons: inline SVG authored for the game (original), ISC-licensed icon libraries as reference only.

## 8. Explicitly excluded categories (with reasons)
- Any CC-BY-NC/ND or "personal use only" asset (LazySakana court — example above).
- Real-person likeness models (NBA players) — personality rights + original-IP requirement.
- Unverified-"license unclear" sources (Animo packs, Telegram-sold models).
- Asset packs requiring redistributing Mixamo content standalone (license violation).

## 9. Format & integration requirements (all content must satisfy)
GLB (meshopt-compressed by pipeline), skins ≤128 joints / 4 influences, ≤60 fps clips with correct
loop flags, real-world scale, textures ≤2048² WebP/PNG, PBR metallic-roughness, audio OGG/MP3,
fonts WOFF2. Everything via `tools/asset-pipeline` (QC gate: tri budgets, UV sanity, material count,
bounds, rim-torus tolerance) — see `.skills/gltf-asset-pipeline`.

## 10. Acquisition ledger (Phase 2 complete — 23 runtime assets + 1 evidence artifact)
| Asset | Acquired? | Date | License file ref | SHA256 |
|---|---|---|---|---|
| DamagedHelmet.glb (ENGINE TEST FIXTURE — not game content) | YES (dev fixture) | 2026-11-21 | Models/DamagedHelmet/README.md — © ctxwing, CC-BY 4.0 | (see assets/manifest.json) |
| Box.glb (ENGINE TEST FIXTURE — not game content) | YES (dev fixture) | 2026-11-21 | Models/Box/README.md — © 2017, Cesium, CC-BY 4.0 (corrected from initial CC0 assumption after README verification) | (see assets/manifest.json) |
| beep.wav (GENERATED fixture, sine wave) | YES (generated) | 2026-11-21 | n/a — generated by tools/gen-audio-fixture.mjs | (see assets/manifest.json) |
| models/ual-mannequin.glb (RIGGED CHARACTER, bake-off #1 + bench cast) | YES (P2) | 2026-11-21 | Quaternius UAL Standard — CC0 1.0 (License.txt in source zip, assets-src/animations/quaternius-ual) | (see assets/manifest.json) |
| models/cesium-man.glb (RIGGED CHARACTER, bake-off #2) | YES (P2) | 2026-11-21 | © Cesium, CC-BY 4.0 (attribution preserved in licenses.json) | (see assets/manifest.json) |
| textures/Asphalt007_{Color,NormalGL,Roughness}.png (court surface) | YES (P2) | 2026-11-21 | ambientCG — CC0 1.0 | (see assets/manifest.json) |
| textures/Concrete016_{Color,NormalGL,Roughness}.png (buildings/walls) | YES (P2) | 2026-11-21 | ambientCG — CC0 1.0 | (see assets/manifest.json) |
| textures/WoodFloor053_{Color,NormalGL,Roughness}.png (indoor court base, P6-ready) | YES (P2) | 2026-11-21 | ambientCG — CC0 1.0 | (see assets/manifest.json) |
| textures/Metal049B_{Color,NormalGL,Roughness}.png (steel hoop) | YES (P2) | 2026-11-21 | ambientCG — CC0 1.0 | (see assets/manifest.json) |
| textures/PaintedMetal005_{Color,NormalGL}.png (backboard) | YES (P2) | 2026-11-21 | ambientCG — CC0 1.0 | (see assets/manifest.json) |
| textures/Rubber004_{Color,NormalGL,Roughness}.png (court edging) | YES (P2) | 2026-11-21 | ambientCG — CC0 1.0 | (see assets/manifest.json) |
| artifacts/ual-mannequin-opt.glb (DERIVED evidence artifact — NOT a runtime asset) | derived (P2) | 2026-11-21 | same source/license as ual-mannequin.glb (CC0); gltf-transform optimize --compress meshopt output used for D-17 decode-timing evidence | (not in manifest — outside assets/) |

Ledger of record: `assets/licenses.json` (23 entries, machine-checked by
`packages/tools/src/asset-pipeline.mjs` `checkLicenseLedger`, tested in `tests/unit/pipeline.test.ts`).
All P2 acquisitions verified CC0 or CC-BY 4.0 with attribution preserved. Acquisition endpoints
verified: ambientCG `get?file=<Asset>_<N>K-PNG.zip` (200). Mixamo (primary character path per §1)
NOT acquired this phase — UAL CC0 covers the bench/bake-off; Mixamo remains the P6 production path
(license terms permit incorporated-in-project use, never standalone redistribution).
