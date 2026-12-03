/** RHI: device/swapchain init, pipeline cache, uniform ring allocator. */

export interface DeviceInitResult {
  device: GPUDevice;
  context: GPUCanvasContext;
  format: GPUTextureFormat;
  adapterInfo: { vendor: string; architecture: string; description: string };
}

export const PBR_UNIFORM_ALIGN = 256;

/** Frame-ring uniform allocator: N frames × block; objects get dynamic offsets into one big buffer. */
export class UniformRing {
  readonly buffer: GPUBuffer;
  private base = 0;
  private cursor = 0;
  constructor(device: GPUDevice, readonly frames: number, readonly blockBytes: number, label = 'ring') {
    this.buffer = device.createBuffer({
      size: frames * blockBytes,
      usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
      label,
    });
  }
  beginFrame(frameIndex: number): void { this.base = (frameIndex % this.frames) * this.blockBytes; this.cursor = this.base; }
  /** allocate aligned slice; returns offset (must fit in this frame's block) */
  alloc(bytes: number): number {
    const aligned = Math.ceil(bytes / PBR_UNIFORM_ALIGN) * PBR_UNIFORM_ALIGN;
    const off = this.cursor;
    if (off + aligned > this.base + this.blockBytes) throw new Error(`uniform ring exhausted (block ${this.blockBytes})`);
    this.cursor += aligned;
    return off;
  }
  get frameBase(): number { return this.base; }
  destroy(): void { this.buffer.destroy(); }
}

export async function initDevice(canvas: HTMLCanvasElement): Promise<DeviceInitResult> {
  if (!('gpu' in navigator)) throw new Error('WebGPU not available (navigator.gpu missing)');
  let adapter: GPUAdapter | null = null;
  for (let i = 0; i < 3 && !adapter; i++) {
    adapter = await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
    if (!adapter) await new Promise((r) => setTimeout(r, 300));
  }
  if (!adapter) throw new Error('requestAdapter returned null');
  const device = await adapter.requestDevice();
  const info = adapter.info ?? { vendor: '?', architecture: '?', description: '?' };
  const context = canvas.getContext('webgpu') as GPUCanvasContext | null;
  if (!context) throw new Error('webgpu canvas context unavailable');
  const format = navigator.gpu.getPreferredCanvasFormat();
  context.configure({ device, format, alphaMode: 'opaque' });
  return { device, context, format, adapterInfo: { vendor: info.vendor ?? '?', architecture: info.architecture ?? '?', description: info.description ?? '' } };
}
