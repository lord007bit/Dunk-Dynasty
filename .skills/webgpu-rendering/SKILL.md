---
name: webgpu-rendering
description: Patterns and guardrails for the DD Engine WebGPU RHI, WGSL pipelines, buffer/pipeline caching and draw submission. Use when building or debugging anything in packages/engine/render.
---

# WebGPU Rendering (DD Engine RHI)

## Purpose
Implement and maintain the custom WebGPU renderer: device/swapchain management, pipeline
cache, frame ring buffer allocator, forward pass, shadow map, post chain, debug primitives.

## Sources (verified Stage 0)
- `.github-resources/webgpu-samples` — official patterns (BSD-3-Clause, SHA e040ec1a).
  Read: `src/samples/*` for pipeline/bind-group idioms, `src/utils` for helpers.
- WebGPU spec (https://www.w3.org/TR/webgpu/) and MDN for API reference.
- Compatibility matrix (2026-11): Chrome/Edge ≥113, Safari ≥26, Firefox ≥141(Win)/≥147(macOS-AS).
  Linux/Android Firefox partial; mobile inconsistent → capability detect + honest fallback screen.

## Recipes
- Device init: request adapter with `powerPreference:"high-performance"`; log adapter info to diagnostics.
- Pipelines are created ONCE at load (never mid-frame). Cache by (shader, layout, format, state) key.
- Per-frame: never call createBuffer/createBindGroup; use frame ring allocator for uniforms.
- WGSL: one vertex+fragment module per material class; uniforms via struct mirroring TS types
  (validate with size checks — alignment bugs are the #1 WGSL/TS mismatch source).
- Shadow: 2048² depth texture, single cascade, PCF 3×3; camera-fit ortho box around court.
- MSAA 4× on gameplay render target; resolve before post.

## Guardrails
- **WGSL uniform control flow (learned Phase 1):** `textureSampleCompare`/`textureSample*` are
  forbidden inside non-uniform control flow (early returns, data-dependent ifs). Always run the
  sampling loop, then mask with `select()` — see WGSL_PBR.shadowFactor for the pattern that
  actually compiles after a real pipeline failure.
- **Binding visibility must match usage stages** (learned Phase 1): a uniform read in the vertex
  stage needs VERTEX|FRAGMENT visibility even if primarily a material param.
- **Canvas swapchain cannot present in headless Linux** (G1 finding): verify pixels via
  offscreen render target + `copyTextureToBuffer` readback; canvas presentation needs a real
  (or preview-hosted) browser session.
- **Headless Linux SwiftShader launch flags (G1-verified):** `--enable-unsafe-webgpu
  --enable-features=Vulkan --use-vulkan=swiftshader --use-angle=swiftshader
  --enable-unsafe-swiftshader --no-sandbox --disable-dev-shm-usage`. Without the Vulkan-swiftshader
  pair, adapter/device exist but the first frame kills the instance.
- Always handle `requestAdapter()`/`requestDevice()` failure → capability screen, not a crash.
- Canvas context config: match `canvas.width/height` × devicePixelRatio (clamped ≤2), reconfigure on resize.
- No per-frame allocations in submit path (GC discipline; stats overlay monitors).
- If a feature is unsupported (e.g. timestamp queries), degrade gracefully — never assume.

## Phase mapping
P1 (RHI, forward pass, basic shadow, debug prims) → P2 (materials, skinning pipelines, env tint)
→ P7 (post chain completion, perf tuning). Post-processing beyond FXAA is P7, not P1.
