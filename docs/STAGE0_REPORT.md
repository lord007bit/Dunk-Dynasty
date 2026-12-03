# STAGE 0 REPORT — Skills, Repositories, Asset Research & Documentation

| | |
|---|---|
| **Project** | Dunk Dynasty — custom-engine 3D multiplayer arcade basketball |
| **Stage** | 0 — Skills, repositories, asset research & documentation (authorized scope only) |
| **Executed** | 2026-11-21 |
| **Project root** | `/home/user` (this workspace root holds `docs/`, `.skills/`, `.github-resources/`) |
| **Next action** | Await approval → Phase 1 (Custom Engine Core, scope-bounded per D-11); first act = G1 WebGPU-preview verification spike |

---

## 1. Completed work

### 1.1 Repositories cloned — `.github-resources/` (9, pinned & licensed; full provenance in `PROVENANCE.md`)

| Repo | SHA (pinned) | License | Use |
|---|---|---|---|
| webgpu/webgpu-samples (sparse) | `e040ec1a` | BSD-3-Clause | RHI/WGSL patterns (P1, P7) |
| donmccurdy/glTF-Transform (sparse→packages) | `8e2a94a2` | MIT | Asset pipeline tooling (P2) |
| zeux/meshoptimizer | `f0a684f1` | MIT | meshopt codec + gltfpack (P1/P2) |
| guillaumeblanc/ozz-animation (sparse) | `744eb9d9` | MIT | Animation math oracle (P2/P3) |
| NateTheGreatt/bitECS | `1585cdb4` | MPL-2.0 | ECS patterns (P1) |
| websockets/ws (sparse→lib) | `0cc91857` | MIT | WS transport (P1 spike, P5) |
| erincatto/box2d | `2b14ae3f` | MIT | Solver/contact math reference (P3) |
| KhronosGroup/glTF-Sample-Assets (sparse: Box, DamagedHelmet) | `e124e8d8` | per-asset | Loader conformance fixtures (P1/P2) |
| anthropics/skills → `agent-skills-reference/` | `e4bb5d96` | Apache-2.0 (per README) | Agent Skills spec/template — format authority for `.skills/` |

Total footprint 59 MB / 1,295 files (sparse+blob filters deliberately keep the workspace lean;
full repos are ~2.1 GB — recorded, not downloaded). Every clone: license file verified, SHA pinned,
read (READMEs/skims), mapped to phases in `docs/SKILL_INVENTORY.md`.

### 1.2 Skills installed — `.skills/` (12, Agent Skills format verified against spec/template)

`webgpu-rendering` · `gltf-asset-pipeline` · `ecs-game-loop-determinism` · `basketball-physics-sim`
· `animation-runtime-ik` · `netcode-authoritative` · `webaudio-mixing` · `qa-testing-evidence` ·
`game-ui-design` · `asset-sourcing-licensing` · `perf-profiling` · `release-readiness-security`

Each SKILL.md: purpose, verified sources (with SHAs/licenses), recipes, guardrails, phase mapping.
Brief-discipline coverage is complete or explicitly documented (SKILL_INVENTORY §4) — gameplay
design intentionally has no third-party repo authority; it is covered by the gameplay spec +
playtest evidence protocol.

### 1.3 Asset research — `docs/ASSET_INVENTORY.md` (research only; NOTHING downloaded)

- **Characters (#1 risk R2):** realistic free basketball players are heavy/unrigged/likeness-risky.
  Primary path = Mixamo base character (commercial-OK, embedded-only) + custom kit meshes;
  CC0 floor = Quaternius rigs; Sketchfab CC-BY leads for the bake-off. NBA-lookalike models
  REJECTED (likeness rights + original-IP requirement).
- **Animations (#2 risk R3):** Quaternius Universal Animation Library (CC0, 120+ clips,
  Mixamo-compatible universal rig) + Mixamo locomotion/jump/celebration set = base layer;
  basketball-specific motion (dribble/crossover/stepback/dunk/steal/block) expected to be largely
  procedural (designed-in: ball handling decoupled from clips). Fab/Animo basketball packs = leads,
  license unverified → excluded until clarified.
- **Ball:** Pitchforkone 480-tri 4k-PBR CC-BY hero ball + 2 backups (all Sketchfab CC-BY).
- **Hoop:** KidBi-Gaming 5.2k-tri CC-BY (separate rim/net/backboard/pole, correct pivots — matches
  QC shape); authored-to-sim-constants fallback if torus tolerance fails.
- **Courts:** CC-BY bases (35k/11k/172k tri candidates) + CC0 textures (ambientCG/PolyHaven) +
  CC0 HDRIs; CC-BY-NC court REJECTED. 4-court plan (street dusk / urban / arena / premium night).
- **Audio/UI:** Kenney CC0 (interface sounds, particle sprites), FreePD + OpenGameArt CC0 music,
  freesound CC0-filtered SFX leads, OFL fonts. All per-item verification happens at acquisition.

### 1.4 Documentation created (all cross-referenced, consistent)

`docs/MASTER_PLAN.md` (v1.1, corrected) · `ARCHITECTURE.md` · `PHASE_PLAN.md` ·
`TECHNICAL_DECISIONS.md` · `SKILL_INVENTORY.md` · `ASSET_INVENTORY.md` · `QA_STRATEGY.md` ·
this report.

## 2. Corrections applied to the master plan (Section 3 of the authorization)

| Correction | Where applied |
|---|---|
| Phase 1 scope-bounded (foundations + interfaces; no production anim/phys/sim/networking in P1) | PHASE_PLAN P1 + explicit out-of-scope list; MASTER_PLAN §H; D-11 |
| Phase ladder: foundations w/ typed facades for later systems | PHASE_PLAN P1 item 10; ARCHITECTURE §3 |
| Engine stays project-owned; specialist libs for bounded infra | D-15 (new); MASTER_PLAN §A.2 unchanged; ARCHITECTURE §1 |
| WebGPU verified against browser/preview/iframe reality before being a guaranteed foundation | MASTER_PLAN §A.3 + PHASE_PLAN **Gate G1**; D-03 hard gate; status UNVERIFIED until spike |
| Performance targets provisional until measured on identified device | D-12; PHASE_PLAN every phase; QA_STRATEGY §6 |
| Physics/determinism validated experimentally; no premature lock-in | D-13; PHASE_PLAN P3 validation experiments; TECHNICAL_DECISIONS Q2/Q3 |
| Physics alternatives documented with revisit triggers | D-04 sharpened (specific rim-contact trigger) |
| Character/animation/feel = major gated risks | D-14; PHASE_PLAN G2 + tuning checkpoints |
| Rules/tuning adjustable via playtesting | D-08 annotated; PHASE_PLAN P4 |
| Acceptance = verified implementation + evidence | D-16; QA_STRATEGY honest-reporting contract |
| No other contradictions found; ambition/visual bar untouched (streetball direction, quality gates, all 8 phases retained) | — |

## 3. Findings & decisions of note

1. **bitECS correct source is `NateTheGreatt/bitECS`** (MPL-2.0) — not the guessed URL in the plan;
   corrected in provenance/skill. MPL-2.0 is fine as a pattern reference (we do not ship its code).
2. **`glTF-Sample-Assets` (1.79 GB) and `ozz-animation` (128 MB)** → sparse filtered clones; noted.
3. **Node 20.20.2 lacks `node:sqlite`** → better-sqlite3 confirmed as persistence choice (D-07).
4. **Sandbox has no GPU/browsers** → visual verification is user-preview gated (QA_STRATEGY §2);
   Playwright Chromium is the only sanctioned automated-browser install (Phase 1).
5. **Skill format** verified against `agent-skills-reference/spec` (Agent Skills spec, YAML
   frontmatter name/description).

## 4. Unresolved risks / open questions (tracked in TECHNICAL_DECISIONS)

Q1 WebGPU-in-preview (P1 spike, gate G1) · Q2 sim/snapshot rates (P5 net-sim) · Q3 fixed-point need
(P3/P5 hashes) · Q4 character bake-off winner (P2 G2) · Q5 KTX2 need (P7) · Q6 net gameplay-relevance
(P3 spike). Plus standing risks R1–R10 (MASTER_PLAN §J) — R2 character sourcing and R3 basketball
animation remain the largest, now with concrete candidate paths and gates.

## 5. Verification evidence (actual commands/results from this stage)

- Clone verification: per-repo `git rev-parse HEAD` captured (table §1.1); footprint
  `du -sh` = 59 MB / 1,295 files; license files read (`LICENSE`/`LICENSE.md`/`LICENSE.txt` heads).
- Skill install: 12 folders × SKILL.md = 12 files verified (`find .skills -name SKILL.md | wc -l`).
- Docs: created + section-checked (grep for required headings; MASTER_PLAN structural check shows
  sections A–K intact post-edit).
- Asset research: 12 web searches executed with per-candidate license notes recorded above.
- **Not claimed:** any Phase-1 capability, any download of production assets, any benchmark,
  any deployed multiplayer. Per QA_STRATEGY §8, claims match reality.

## 6. Exact recommended next action

**Await approval. On approval, begin Phase 1 exactly as scoped in `docs/PHASE_PLAN.md`:**
toolchain → engine core/math (tested) → WebGPU RHI forward pass → GLB v1 → input/audio-min →
capability screen → dev-server/WS spike → **G1 preview verification** → E2E smoke → diagnostics HUD
→ `npm run ci` green → Phase 1 report. Nothing beyond that scope in Phase 1.
