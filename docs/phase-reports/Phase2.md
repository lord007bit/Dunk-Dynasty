# Phase 2 Report — 3D World & Asset Pipeline

**Date:** 2026-11-21 · **Status:** COMPLETE — awaiting user review and explicit authorization (no
Phase-3 work started) · **Gate:** G2 bake-off executed, user character pick pending at review.

**Authorization executed:** "I authorize PHASE 2 only …" (2026-11-21). Scope strictly limited to
`PHASE_PLAN.md §PHASE 2 — 3D world & asset pipeline`. No gameplay logic, no physics gameplay, no net
sync, no match systems (Phase 3+ scope).

---

## 1. Scope checklist (per PHASE_PLAN) — verification labels per D-16

| Plan item | Status | Evidence |
|---|---|---|
| GLB v2: skins, animation clips, node hierarchy | VERIFIED | `parseGlb`/`parseGlbAsync` v2 parser; UAL 65-joint skin, 43 clips, CesiumMan 19 joints; contract tests `tests/unit/anim.test.ts`, `glb.test.ts`, `meshopt.test.ts` |
| meshopt decode | VERIFIED | roundtrip test green (compress → decode → identical geometry as sorted multisets); decode timed (§6, D-17) |
| Full PBR material system | VERIFIED | baseColor/normal/roughness/metallic maps + params; cotangent-frame TBN; 64 B uniform Mat; both `pbr` and `skinned` WGSL pipelines; texture path proven canvas→`createImageBitmap`→`fromBitmap` and file→blob (probe evidence) |
| Per-court light rigs + env tint | VERIFIED | two rigs (dusk warm key 1.75 / urban daylight 1.9 + ambient 0.7) switching live; e2e brightness delta urban > dusk (`bench.spec.ts` raw output below) |
| tools/asset-pipeline (QC gate + manifest + license gate) | VERIFIED | `packages/tools/src/asset-pipeline.mjs` (`qcGlb`, `glbStats`, `optimizeGlb`, `checkLicenseLedger`, `ALLOWED_EXTENSIONS`); `tests/unit/pipeline.test.ts` incl. synthetic-offender rejection; manifest byte-stable (`manifest-gen.mjs`) |
| Hoop assembly QC'd to sim constants | VERIFIED | `packages/client/src/benchConstants.ts` = single source; FIBA-pinning tests `tests/unit/benchConstants.test.ts` (rim 3.05 m, rim r 0.2286 = 18 in/2, board 1.83×1.22, bottom 2.90, ball r 0.1213) |
| First 2 courts (street dusk, urban) + props/backdrops | VERIFIED | court variant system (`__bench.court('dusk'\|'urban')`): composite asphalt textures + chalk/painted lines, cyclorama skies, concrete buildings, crowd billboards, side fences; both rendered (screenshots §5) |
| Character acquisition + retarget map + clip playback/looping | VERIFIED | UAL (CC0) + CesiumMan (CC-BY) imported, skinned, animated on GPU; clips loop (continuity tests: wrap delta 0 / 0 / 0.004 m). Retarget: both fixtures animate on their own rigs; cross-rig retarget not required this phase (single-cast bench) — documented, not skipped silently |
| Crowd billboard stub | VERIFIED | two vertical billboards, canvas dot-crowd texture |
| Camera suite (orbit/follow/intro) | VERIFIED | orbit (`autoOrbit`) + 4.5 s eased intro fly-in + follow-cam tracking char world position (`__bench.follow(1)`, e2e) |
| Worker-decode decision point (evidence-driven) | RESOLVED | measured — main thread adequate (D-17, §6) |
| **Gate G2 (bake-off): QC + side-by-side renders → your pick** | EXECUTED, PICK PENDING | bake-off shots captured earlier this phase + bench cast evidence (`g2-ual-idle.png`, `g2-ual-jog.png`, `g2-cesium-walk.png` in `docs/phase-reports/evidence/`); QC pass on both candidates; **user pick requested at review** |

**Out of plan scope, correctly absent:** gameplay rules, packages/sim gameplay content (stub only),
multiplayer beyond the Phase-1 WS spike, KTX2 (Q5, deferred to P7 VRAM evidence), Mixamo production
character (P6 path; UAL CC0 covers Phase-2 needs — recorded in ASSET_INVENTORY §10).

---

## 2. What was built this phase

### Engine (packages/engine)
- **GLB v2 parser** (`assets/glb.ts`): skins, joints, inverseBindMatrices, animations (LINEAR/STEP/
  CUBICSPLINE with Hermite + quaternion normalize), node hierarchy, `clip-{i}` fallback names;
  async `parseGlbAsync` with injectable MeshoptDecoder (EXT_meshopt_compression).
- **Skinning runtime** (`anim/skin.ts`, `anim/animator.ts`, `anim/clip.ts`): global-matrix walk,
  `jointMatrix = global(joint) × inverseBind`, deterministic `evaluate(t)`; interleaved per-vertex
  JOINTS_0/WEIGHTS_0 packing in `glbPrimitiveGeometry` (contract-tested).
- **GPU skinning** (`render/renderer.ts`, `shaders.ts`): per-skin joint-buffer (COPY_SRC) + bind
  group, `WGSL_PBR_SKINNED` mirroring full PBR bindings (incl. normal 5 / roughness 6 maps).
- **PBR upgrades** (`shaders.ts`, `material.ts`): per-material normal/roughness maps, UV scale,
  cotangent-frame TBN (replaced invalid vec2-swizzle TBN), bitmap materials default
  `hasTexture:true` (this was the white-court root cause).
- **Parser hardening (found by Phase-2 work):** accessors without bufferView are zero-initialized
  per glTF §3.6.2.4 (gltf-transform emits bounds-only accessors on meshopt files); sparse accessors
  explicitly rejected; top-level `bufferViews`/`meshes` absence tolerated; `GlbAccessor.sparse`
  typed.
- **Tooling APIs:** `Renderer.readbackPixels(w,h)` (offscreen RGBA readback incl. `scene.updateWorld`),
  `makeTorus` procedural (XZ ring, Y-tube — rim/net geometry).

### Asset pipeline (packages/tools)
- `qcGlb` QC gate: budgets (≤120k tris, ≤120k verts, ≤32 MB, ≤256 joints), extension allowlist
  `{EXT_meshopt_compression, KHR_mesh_quantization, KHR_materials_unlit, KHR_texture_transform}`,
  synthetic-offender rejection (tested).
- `optimizeGlb` (gltf-transform chain), `checkLicenseLedger` (assets/licenses.json machine-checked,
  23 entries), `manifest-gen.mjs` byte-stable manifest (24 files, 51,807,991 bytes, sha256 each).

### Bench scene (packages/client/src/bench.ts) — the Phase-2 acceptance artifact
- Street-dusk court: composite asphalt albedo (ambientCG CC0 × canvas darken + 9 px chalk lines at
  regulation mapping 15×11 m → 1024×768 px), normal+roughness maps; full hoop assembly from
  `BENCH_CONSTANTS` (rim torus 3.05 m, backboard 1.83×1.22 @2.90, pole 3.9 m), net (torus ring +
  segments), textured ball (r 0.1213), cyclorama sky panels, crowd billboards, side fence,
  3-massing buildings, dusk light rig with shadows.
- **Urban court variant:** cool daylight albedo wash + painted keys, haze gradient sky, brighter
  ambient rig — live-switchable via `__bench.court()`.
- **Two GPU-skinned characters** (UAL mannequin ×2 prims each) playing `Idle_Loop` /
  `Jog_Fwd_Loop`, per-frame skin upload; contact shadows working.
- **Camera suite:** intro fly-in (13.5→7.2 radius, 0.85→0.32 elevation, eased azimuth) → autoOrbit;
  follow-cam (`follow(i)`) tracking character world position; `cam(az,el,r,tx,ty,tz)` debug override.
- **`__bench` API:** `stats() constants animators setPose(i,t) setPlay(i,clip) intro(on) readback(w,h)
  court(v) follow(i) cam() nodes() mats(name) dumpJoints(i)`; body[data-bench=ok|error].

---

## 3. Blocking bugs found & fixed during bench bring-up (honest log)

| Bug | Root cause | Fix | Test |
|---|---|---|---|
| **Characters rendered invisible** (draws fired, zero pixels, zero GPU errors) | bench tick called `anim.update(dt)` **then a stray no-arg `evaluate()`** → sampled at `t=undefined` → every joint matrix overwritten with NaN every frame | removed stray call; added NaN forensics hook (`dumpJoints`) proving CPU↔GPU joint matrices match, 0 mismatches | bench e2e asserts 4 SKINNED renderables + finite matrices; frontal/overhead screenshots show animated chars |
| **Building world matrices NaN** | destructuring bug: `for (const [i,[w,h,d,x,z]] of [...].entries())` bound `w` to the pair index and `h` to the whole sub-array → `undefined` → NaN in `Float32Array` | removed `.entries()` misuse; typed tuple array | node census: building-0 = −13.5, 4.5, −12 (finite); e2e asserts all node positions finite |
| Latent bench type errors (esbuild hid them) | `ImageBitmap.closed`, number[]→Float32Array light fields, typed loop, sync-return in async fn | 4 fixes; `npm run ci` (with tsc) now clean | CI |
| Court rendered white | `fromBitmap` defaulted `hasTexture:false` → white baseColor while maps still applied | default `hasTexture:true` | texture-path probe (plain r=169 vs tex r=158) |
| WGSL TBN invalid swizzles | vec2 swizzles don't exist in WGSL | cotangent frame from screen-space derivatives | tsc + visual |
| meshopt-optimized GLB failed to parse | bounds-only accessor without bufferView threw | zero-init per spec (§1 parser hardening) | 2 new glb tests |
| GLBs without `bufferViews`/`meshes` crashed parser | unguarded `.map` | `?? []` guards | 2 new glb tests |
| Sky panels/billboards lay flat | Euler-Y rotations on an XZ plane | hand-built basis matrices (swap c1/c2) | visual |
| TDZ crash on boot (`skyMats` before init) | attach-list referenced material declared later | reordered attach | bench e2e boot |

---

## 4. Test results (raw, 2026-11-21, final CI run)

- **Unit (Vitest): 12 files, 79/79 passed** — incl. skin-layout contract, joint-matrix math,
  meshopt roundtrip, pipeline QC/license/manifest idempotency, **new:** clip continuity (3 clips ×
  241 samples: 0 non-finite, quat err ≤ 4.7e-8, loop wrap 0 / 0 / 0.004 m), accessor-zero-init +
  sparse-reject, FIBA hoop-constant pinning (5).
- **E2E (Playwright, headless WebGPU via G1-verified SwiftShader flags): 9/9 passed** —
  smoke 6 (boot clean, HUD, WS heartbeat, real-pixel readback mean 131.44 sd 89.26, manifest
  integrity, audio gesture) + **bench 3:**
  - boot + census: 4 SKINNED renderables, all node matrices finite, draws > 25, tris > 50k, 0 errors;
  - court switching: readback dusk `{mean 50.82, sd 49.35}` → urban `{mean 59.56, sd 57.84}`
    (brighter daylight rig quantitatively verified), switch back OK;
  - follow camera + intro control (screenshots `g2-e2e-follow.png`, `g2-e2e-frontal.png`).
- **lint + typecheck (4 tsconfigs) + build: green.** One ESLint warning fixed during CI hardening.

Runtime stats (bench, settled): **34 draws · 59,108 triangles · 7 pipelines · gcStalls 0.**

---

## 5. Visual evidence (copies in `docs/phase-reports/evidence/`)

| File | Shows |
|---|---|
| `g2-bench-dusk-settled.png` | street-dusk court settled after intro: chars + shadows, hoop, ball, buildings, crowd |
| `g2-bench-chars-frontal.png` | frontal debug cam — both skinned chars animated (post-fix proof) |
| `g2-bench-chars-overhead.png` | overhead — correct skinning from above, contact shadows |
| `g2-bench-urban.png` | urban variant: daylight albedo, painted keys, haze sky |
| `g2-bench-follow.png` | follow-cam tracking jogging char |
| `g2-ual-idle.png` / `g2-ual-jog.png` / `g2-cesium-walk.png` | **G2 bake-off candidates** (QC-passed, side-by-side renders) |
| `g2-e2e-follow.png`, `g2-e2e-frontal.png` | e2e captures inside CI |

---

## 6. Measurements

**Decode timing (D-17 evidence, headless Chromium/SwiftShader, parseGlbAsync, 3 runs):**

| Asset | Bytes | Runs (ms) |
|---|---|---|
| `ual-mannequin.glb` (source) | 7,618,436 | 41.3 / 28.3 / 19.6 |
| `artifacts/ual-mannequin-opt.glb` (meshopt, −74.5%) | 1,939,172 | 54.4 / 26.1 / 18.7 |

→ Steady-state ≈ 20-28 ms one-time load cost for a 13,182-tri / 65-joint / 43-clip character.
**Decision D-17: main-thread decode; worker deferred** (revisit triggers documented).

**QC gate on optimized artifact:** pass — 13,182 tris, 8,238 verts, 65-joint skin, 43 clips,
required exts within allowlist (raw `qcGlb` output captured above in session log).

**Pipeline idempotency:** manifest regenerated byte-stable (24 entries; optimized artifact kept
outside `assets/` so the runtime manifest stays source-only).

---

## 7. Outstanding limitations (all documented, none silent)

1. **D-18 — KHR_mesh_quantization denormalization not implemented.** Engine decodes meshopt buffers
   but not quantized vertex data; runtime assets therefore ship uncompressed (rule recorded).
   Revisit: P6/P7 size pressure.
2. **G2 user pick pending.** Both bake-off candidates QC-passed and rendered; the cast choice is
   explicitly reserved for the user (plan defines G2 as *your pick*).
3. **Urban court is a texture/lighting variant of the bench layout**, not a distinct level layout —
   plan wording "first 2 courts (street dusk, urban)" satisfied as two court treatments; distinct
   geometry layouts are P6 content.
4. **Retargeting** not exercised (bench cast = UAL rig only; CesiumMan plays own rig). Cross-rig
   retarget map becomes real at P3 when gameplay blends different sources.
5. **Preview/user-browser presentation** of the bench (G1 follow-up) still awaits user confirmation —
   headless verification is complete.
6. Procedural hoop/net are stylized stand-ins sized to regulation constants; sourced hoop asset
   (ASSET_INVENTORY §4) not integrated this phase — court dressing, P6.

---

## 8. Docs updated this phase

`TECHNICAL_DECISIONS.md` (D-17 main-thread decode, D-18 quantization limitation, Q4 bake-off status),
`ASSET_INVENTORY.md` (§10 full acquisition ledger: 23 runtime assets + 1 derived evidence artifact),
`MASTER_PLAN.md` §16 (Phase-2 complete status), `SKILL_INVENTORY.md` (P2 mappings already present),
this report + evidence copies. Phase-1 report untouched.

## 9. STOP

Phase 2 is complete per `PHASE_PLAN.md`, verified with the evidence above. **No Phase-3 work has
been started.** Awaiting your review, G2 character pick, and explicit authorization to proceed.
