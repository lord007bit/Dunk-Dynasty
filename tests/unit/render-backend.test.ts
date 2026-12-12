import { afterEach, describe, expect, it, vi } from 'vitest';
import { m4, m4OrthoZ01, m4PerspectiveGL, m4PerspectiveZ01, m4TransformPoint, v3 } from '../../packages/engine/src/math';
import { boundedRenderableCount, MAX_RENDERABLE_OBJECTS, UNIFORM_RING_BLOCK_BYTES, uniformBytesForPasses } from '../../packages/engine/src/render/capacity';
import { createSolidColorTexture } from '../../packages/engine/src/render/texture';

afterEach(() => vi.unstubAllGlobals());

describe('renderer backend contracts', () => {
  it('uses OpenGL NDC depth while the primary projection stays WebGPU 0..1', () => {
    const gl = m4();
    const gpu = m4();
    m4PerspectiveGL(gl, Math.PI / 2, 1, 1, 11);
    m4PerspectiveZ01(gpu, Math.PI / 2, 1, 1, 11);

    expect(m4TransformPoint(v3(), gl, v3(0, 0, -1))[2]).toBeCloseTo(-1, 5);
    expect(m4TransformPoint(v3(), gl, v3(0, 0, -11))[2]).toBeCloseTo(1, 5);
    expect(m4TransformPoint(v3(), gpu, v3(0, 0, -1))[2]).toBeCloseTo(0, 5);
    expect(m4TransformPoint(v3(), gpu, v3(0, 0, -11))[2]).toBeCloseTo(1, 5);

    // DirectionalLight's orthographic shadow projection remains WebGPU-only; the WebGL2
    // fallback intentionally has no shadow map and must not consume this 0..1 matrix.
    const shadow = m4OrthoZ01(m4(), -1, 1, -1, 1, 1, 11);
    expect(m4TransformPoint(v3(), shadow, v3(0, 0, -1))[2]).toBeCloseTo(0, 5);
    expect(m4TransformPoint(v3(), shadow, v3(0, 0, -11))[2]).toBeCloseTo(1, 5);
  });

  it('bounds rendered object counts and reserves enough uniform slices for both passes', () => {
    expect(boundedRenderableCount(0)).toBe(0);
    expect(boundedRenderableCount(MAX_RENDERABLE_OBJECTS)).toBe(MAX_RENDERABLE_OBJECTS);
    expect(boundedRenderableCount(MAX_RENDERABLE_OBJECTS + 8)).toBe(MAX_RENDERABLE_OBJECTS);
    expect(uniformBytesForPasses(MAX_RENDERABLE_OBJECTS, MAX_RENDERABLE_OBJECTS)).toBeLessThanOrEqual(UNIFORM_RING_BLOCK_BYTES);
    expect(() => boundedRenderableCount(-1)).toThrow(RangeError);
  });

  it('creates writeable fallback textures with the texture COPY_DST flag, not buffer usage flags', () => {
    vi.stubGlobal('GPUTextureUsage', { TEXTURE_BINDING: 0x04, COPY_DST: 0x02 });
    vi.stubGlobal('GPUBufferUsage', { COPY_DST: 0x08 });
    const captured: { descriptor: GPUTextureDescriptor | null; written: Uint8Array | null } = { descriptor: null, written: null };
    const texture = { destroy: vi.fn() } as unknown as GPUTexture;
    const device = {
      createTexture: (value: GPUTextureDescriptor) => { captured.descriptor = value; return texture; },
      queue: { writeTexture: (_destination: unknown, data: Uint8Array) => { captured.written = data; } },
    } as unknown as GPUDevice;

    expect(createSolidColorTexture(device, [255, 255, 255, 255], 'test-fallback')).toBe(texture);
    expect(captured.descriptor?.usage).toBe(0x06);
    expect(captured.descriptor?.usage).not.toBe(0x0c);
    expect([...captured.written ?? []]).toEqual([255, 255, 255, 255]);
  });
});
