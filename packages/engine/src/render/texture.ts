/** Small WebGPU texture helpers shared by fallback materials and renderer-owned defaults. */

export function createSolidColorTexture(device: GPUDevice, rgba: readonly [number, number, number, number], label: string): GPUTexture {
  const texture = device.createTexture({
    size: [1, 1, 1],
    format: 'rgba8unorm',
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    label,
  });
  try {
    device.queue.writeTexture(
      { texture },
      new Uint8Array(rgba),
      { bytesPerRow: 4, rowsPerImage: 1 },
      [1, 1, 1],
    );
  } catch (error) {
    texture.destroy();
    throw error;
  }
  return texture;
}
