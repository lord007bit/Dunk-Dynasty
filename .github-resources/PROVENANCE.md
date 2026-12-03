# .github-resources — Provenance & Acquisition Record

Acquired 2026-11-21 under Stage 0 authorization (DUNK DYNASTY project root: `/home/user`).
All clones are `--depth 1` shallow clones pinned to the SHA listed. Sparse/filtered clones
record their configuration. Repositories are development/reference resources ONLY — they are
never bundled into production builds (enforced by build config in Phase 1).

| # | Directory | Source | Pinned SHA | License (verified) | Clone type | Size/files | Purpose | Phase |
|---|-----------|--------|-----------|--------------------|------------|------------|---------|-------|
| 1 | `webgpu-samples/` | https://github.com/webgpu/webgpu-samples | `e040ec1a20dbbe01afed30c812e825b2639cfe5b` | BSD-3-Clause (LICENSE.txt) | shallow + blob:none + sparse(sample, meshes) | 17 MB | Official WebGPU patterns for our RHI: device init, pipeline layout, bind groups, WGSL idioms (NOTE: repo restructured upstream — samples live in `sample/`, procedural geometry in `meshes/`; sparse checkout corrected 2026-11-21 during Phase 1) | P1, P7 |
| 2 | `gltf-transform/` | https://github.com/donmccurdy/glTF-Transform | `8e2a94a2616d293c4b503d0fb6a4b42e6ec7c62f` | MIT (LICENSE.md) | shallow + blob:none + sparse(packages) | ~12 MB | Offline glTF optimizer CLI we will npm-install in P2 (prune/weld/meshopt); source for exact behavior verification | P2 |
| 3 | `meshoptimizer/` | https://github.com/zeux/meshoptimizer | `f0a684f11ead064e176775c9b796f82a55910e92` | MIT (LICENSE.md) | full shallow | 3.5 MB / 117 | meshopt encoder/decoder + gltfpack; decoder npm package used by runtime loader | P1, P2 |
| 4 | `ozz-animation/` | https://github.com/guillaumeblanc/ozz-animation | `744eb9d99f606eda849acb0b1204f7a3dc20bca1` | MIT (LICENSE.md, custom header note) | shallow + blob:none + sparse(src,include,docs) | 3.5 MB / 172 | Reference for blend math, sampling, two-bone IK, skinning (we implement our own runtime; ozz is reading material) | P2, P3 |
| 5 | `bitecs/` | https://github.com/NateTheGreatt/bitECS | `1585cdb4ae9a6586aef5e4d9d30d7039e22cd543` | MPL-2.0 (LICENSE) | full shallow | 2.7 MB / 126 | Sparse-set ECS patterns (SoA storage, queries); informs our custom ECS design | P1 |
| 6 | `ws/` | https://github.com/websockets/ws | `0cc9185755faa9b92b9efd566a8ee9f65fffd923` | MIT (LICENSE) | shallow + blob:none + sparse(lib) | 0.4 MB / 26 | WebSocket transport (npm dep) for authoritative server | P1 spike, P5 |
| 7 | `box2d/` | https://github.com/erincatto/box2d | `2b14ae3feebce864131e24799e3c1c5484b431bc` | MIT (LICENSE) | full shallow | 7.6 MB / 331 | Soft-step solver, contact/constraint math reference for our custom physics core | P3 |
| 8 | `gltf-sample-assets/` | https://github.com/KhronosGroup/glTF-Sample-Assets | `e124e8d8d7330a5372bc2b4d00d39a4a9d7997ea` | Per-asset (CC0/CC-BY stated per model README; subset used: Box, DamagedHelmet) | shallow + blob:none + sparse(Models/Box, Models/DamagedHelmet) | 24 MB / 46 | Conformance data for our GLB parser/loader tests | P1, P2 |
| 9 | `agent-skills-reference/` | https://github.com/anthropics/skills | `e4bb5d960d87126ff3b3a8af1a104b7db67560ba` | Apache-2.0 (per README; skills/spec) | full shallow | 17 MB / 448 | Agent Skills specification + template; format authority for our `.skills/` folders | Stage 0 |

Notes:
- SHA pinning: `git rev-parse HEAD` captured at clone time; re-pin deliberately if updated.
- `gltf-sample-assets` full repo is ~1.8 GB — only a 2-model sparse subset is checked out; the
  remaining content is intentionally not downloaded. License: each model directory declares its
  own license; verify per-model at acquisition time (see docs/ASSET_INVENTORY.md).
- `ozz-animation` full repo is ~130 MB — source/include/docs subset only.

## Evaluated — not cloned (documented decision)

| Repo | Reason |
|---|---|
| `dimforge/rapier` (Apache-2.0) | Documented physics fallback candidate; cloning its 83 MB source now would be premature. Revisit trigger defined in docs/TECHNICAL_DECISIONS.md (D4). |
| `uNetworking/uWebSockets` (Apache-2.0) | Evaluated transport alternative; unnecessary for ≤4 players/room. Re-evaluate only if server CPU budget fails in P5. |
| `evanw/esbuild` (MIT) | Consumed via npm; source reading not required. |
| `vitest-dev/vitest`, `microsoft/playwright` (MIT / Apache-2.0) | Consumed via npm; usage documented in docs/QA_STRATEGY.md. |
| `gl-matrix` (MIT) | Used as dev-test oracle only (math correctness); not a runtime dependency. |
| `goldfire/howler.js` (MIT) | Evaluated for audio; rejected (we need custom buses/RTPC; patterns noted in skill). |
| `mrdoob/stats.js` (MIT) | Idea only (stats overlay); trivial to implement ourselves. |

## Excluded on principle

| Category | Reason |
|---|---|
| three.js, Babylon.js, PlayCanvas, Unity, Unreal, Godot | Complete engines — prohibited by brief (C1); would replace, not assist, the custom engine. |
| cannon-es, ammo.js | Weaker fit than custom core + Rapier fallback path; unmaintained or WASM-heavy. |
| Socket.IO | Adds abstraction layer + custom protocol overhead we don't need over raw `ws`. |
