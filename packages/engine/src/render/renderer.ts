/**
 * Renderer — forward pass with MSAA4, 2048² PCF shadow map, debug line pass.
 * Pipelines are created once at init; per-frame uniforms and shadow-object lists reuse scratch
 * storage. Camera/light math helpers still have some temporary allocations. See .skills/webgpu-rendering.
 * GPU skinning: skinned pipeline variants + read-only joint-matrix storage buffer per character
 * (65 joints × 64 B = 4160 B — uploaded once per dirty frame).
 */

import { Camera } from './camera';
import { DirectionalLight } from './light';
import { DebugDraw } from './debug';
import { MaterialFactory, MeshFactory, GPUMesh, MaterialInstance } from './material';
import { MeshHandle, Scene, Renderable, SkinBinding } from './scene';
import { UniformRing, initDevice, DeviceInitResult } from './device';
import { WGSL_PBR, WGSL_PBR_SKINNED, WGSL_SHADOW, WGSL_SHADOW_SKINNED, WGSL_DEBUG } from './shaders';
import { GeometryData } from '../assets/procedural';
import { Stats } from '../core/stats';
import { Logger } from '../core/log';
import { RenderBackend, RendererLossInfo } from './backend';
import { createSolidColorTexture } from './texture';
import { boundedRenderableCount, MAX_RENDERABLE_OBJECTS, UNIFORM_RING_BLOCK_BYTES } from './capacity';

const RING_FRAMES = 4;
const RING_BLOCK = UNIFORM_RING_BLOCK_BYTES; // 128 KB/frame → 512 aligned object slices (240 shadow + 240 forward)
const SHADOW_SIZE = 2048;
const CAMERA_UNIFORM_SIZE = 80; // viewProj 64 + camPos 16
const LIGHT_UNIFORM_SIZE = 128;
const OBJ_UNIFORM_SIZE = 64;

export interface RendererOptions {
  scene: Scene;
  camera: Camera;
  light: DirectionalLight;
  stats?: Stats;
  logger?: Logger;
}

export class Renderer implements RenderBackend {
  readonly device: GPUDevice;
  readonly deviceLost: Promise<RendererLossInfo>;
  private destroyed = false;
  private deviceIsLost = false;
  readonly context: GPUCanvasContext;
  readonly format: GPUTextureFormat;
  readonly adapterInfo: DeviceInitResult['adapterInfo'];
  readonly materials: MaterialFactory;
  readonly meshes: MeshFactory;
  readonly debug: DebugDraw;

  private scene: Scene;
  private camera: Camera;
  private light: DirectionalLight;
  private stats?: Stats;
  private logger?: Logger;

  private ring: UniformRing;
  private cameraBuffer: GPUBuffer;
  private lightBuffer: GPUBuffer;
  private shadowTexture: GPUTexture;
  private shadowView: GPUTextureView;
  private compSampler: GPUSampler;
  private group0: GPUBindGroup;

  private msaaTexture: GPUTexture | null = null;
  private depthTexture: GPUTexture | null = null;
  private width = 0;
  private height = 0;

  private pbrPipeline: GPURenderPipeline;
  private pbrOffscreenPipeline: GPURenderPipeline;
  private shadowPipeline: GPURenderPipeline;
  private debugPipeline: GPURenderPipeline;
  private skinnedPbrPipeline: GPURenderPipeline;
  private skinnedPbrOffscreenPipeline: GPURenderPipeline;
  private skinnedShadowPipeline: GPURenderPipeline;
  private pipelineCount = 7;

  private frameIndex = 0;
  private objCount = 0;
  private warnedCapacity = false;
  private scratchCamera = new Float32Array(CAMERA_UNIFORM_SIZE / 4);
  private scratchLight = new Float32Array(LIGHT_UNIFORM_SIZE / 4);
  private shadowObjects: Array<{ r: Renderable; off: number }> = [];
  private readonly skinBuffers = new Set<GPUBuffer>();

  private init: DeviceInitResult;

  private constructor(init: DeviceInitResult, opts: RendererOptions) {
    this.init = init;
    this.device = init.device;
    this.deviceLost = this.device.lost.then((info) => {
      this.deviceIsLost = true;
      return { backend: 'webgpu' as const, reason: String(info.reason), message: info.message };
    });
    this.context = init.context;
    this.format = init.format;
    this.adapterInfo = init.adapterInfo;
    this.scene = opts.scene;
    this.camera = opts.camera;
    this.light = opts.light;
    this.stats = opts.stats;
    this.logger = opts.logger;
    this.materials = new MaterialFactory(this.device);
    this.meshes = new MeshFactory(this.device);
    this.debug = new DebugDraw(this.device);

    const dev = this.device;
    dev.onuncapturederror = (e) => this.logger?.error('GPU uncaptured error', String((e as GPUUncapturedErrorEvent).error?.message ?? e));

    // uniform ring + dedicated frame uniforms
    this.ring = new UniformRing(dev, RING_FRAMES, RING_BLOCK);
    this.cameraBuffer = dev.createBuffer({ size: CAMERA_UNIFORM_SIZE, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, label: 'camera' });
    this.lightBuffer = dev.createBuffer({ size: LIGHT_UNIFORM_SIZE, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, label: 'light' });

    // shadow map
    this.shadowTexture = dev.createTexture({
      size: [SHADOW_SIZE, SHADOW_SIZE, 1],
      format: 'depth24plus',
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
      label: 'shadow-map',
    });
    this.shadowView = this.shadowTexture.createView();
    this.compSampler = dev.createSampler({ compare: 'less' });

    // layouts
    const pbrLayout0 = dev.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
        { binding: 1, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
        { binding: 2, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'depth' } },
        { binding: 3, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'comparison' } },
      ],
    });
    const pbrLayout1 = dev.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform', hasDynamicOffset: true } },
        { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
        { binding: 2, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } },
        { binding: 3, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
        { binding: 5, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
        { binding: 6, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
      ],
    });
    // skinned group(1): PBR bindings + joint-matrix read-only storage (vertex stage)
    const pbrSkinnedLayout1 = dev.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform', hasDynamicOffset: true } },
        { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
        { binding: 2, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } },
        { binding: 3, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
        { binding: 4, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } },
        { binding: 5, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
        { binding: 6, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },
      ],
    });
    const shadowLayout0 = dev.createBindGroupLayout({
      entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX, buffer: { type: 'uniform' } }],
    });
    const shadowLayout1 = dev.createBindGroupLayout({
      entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX, buffer: { type: 'uniform', hasDynamicOffset: true } }],
    });
    const shadowSkinnedLayout1 = dev.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.VERTEX, buffer: { type: 'uniform', hasDynamicOffset: true } },
        { binding: 1, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } },
      ],
    });
    const debugLayout0 = dev.createBindGroupLayout({
      entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } }],
    });

    const checkModule = async (label: string, module: GPUShaderModule): Promise<void> => {
      const info = await module.getCompilationInfo();
      for (const m of info.messages) {
        if (m.type === 'error' || m.type === 'warning') this.logger?.error(`wgsl ${label} ${m.type} @${m.lineNum}:${m.linePos}`, m.message);
      }
    };
    const pbrModule = dev.createShaderModule({ code: WGSL_PBR, label: 'pbr' });
    const pbrSkinnedModule = dev.createShaderModule({ code: WGSL_PBR_SKINNED, label: 'pbr-skinned' });
    const shadowModule = dev.createShaderModule({ code: WGSL_SHADOW, label: 'shadow' });
    const shadowSkinnedModule = dev.createShaderModule({ code: WGSL_SHADOW_SKINNED, label: 'shadow-skinned' });
    const debugModule = dev.createShaderModule({ code: WGSL_DEBUG, label: 'debug' });
    void checkModule('pbr', pbrModule);
    void checkModule('pbr-skinned', pbrSkinnedModule);
    void checkModule('shadow', shadowModule);
    void checkModule('shadow-skinned', shadowSkinnedModule);
    void checkModule('debug', debugModule);

    const vertexMeshLayout: GPUVertexBufferLayout = {
      arrayStride: 32,
      attributes: [
        { shaderLocation: 0, offset: 0, format: 'float32x3' },
        { shaderLocation: 1, offset: 12, format: 'float32x3' },
        { shaderLocation: 2, offset: 24, format: 'float32x2' },
      ],
    };
    // skin input buffer: joints uint32x4 @0, weights float32x4 @16 (stride 32 B)
    const vertexSkinLayoutPbr: GPUVertexBufferLayout = {
      arrayStride: 32,
      attributes: [
        { shaderLocation: 3, offset: 0, format: 'uint32x4' },
        { shaderLocation: 4, offset: 16, format: 'float32x4' },
      ],
    };
    const vertexSkinLayoutShadow: GPUVertexBufferLayout = {
      arrayStride: 32,
      attributes: [
        { shaderLocation: 1, offset: 0, format: 'uint32x4' },
        { shaderLocation: 2, offset: 16, format: 'float32x4' },
      ],
    };
    const vertexMeshPosOnlyLayout: GPUVertexBufferLayout = {
      arrayStride: 32,
      attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x3' }],
    };
    const vertexDebugLayout: GPUVertexBufferLayout = {
      arrayStride: 24,
      attributes: [
        { shaderLocation: 0, offset: 0, format: 'float32x3' },
        { shaderLocation: 1, offset: 12, format: 'float32x3' },
      ],
    };
    const depthWrite: GPUDepthStencilState = {
      format: 'depth24plus', depthWriteEnabled: true, depthCompare: 'less',
      stencilFront: {}, stencilBack: {},
    };
    const depthRead: GPUDepthStencilState = {
      format: 'depth24plus', depthWriteEnabled: false, depthCompare: 'less',
      stencilFront: {}, stencilBack: {},
    };

    const mkPbr = (sampleCount: number, targetFormat: GPUTextureFormat, skinned: boolean): GPURenderPipeline =>
      dev.createRenderPipeline({
        layout: dev.createPipelineLayout({
          bindGroupLayouts: [pbrLayout0, skinned ? pbrSkinnedLayout1 : pbrLayout1],
        }),
        vertex: {
          module: skinned ? pbrSkinnedModule : pbrModule,
          entryPoint: 'vs',
          buffers: skinned ? [vertexMeshLayout, vertexSkinLayoutPbr] : [vertexMeshLayout],
        },
        fragment: {
          module: skinned ? pbrSkinnedModule : pbrModule,
          entryPoint: 'fs',
          targets: [{ format: targetFormat }],
        },
        primitive: { topology: 'triangle-list', cullMode: 'back' },
        depthStencil: depthWrite,
        multisample: { count: sampleCount },
      });
    this.pbrPipeline = mkPbr(4, this.format, false);
    this.pbrOffscreenPipeline = mkPbr(1, 'rgba8unorm', false);
    this.skinnedPbrPipeline = mkPbr(4, this.format, true);
    this.skinnedPbrOffscreenPipeline = mkPbr(1, 'rgba8unorm', true);

    const mkShadow = (skinned: boolean): GPURenderPipeline =>
      dev.createRenderPipeline({
        layout: dev.createPipelineLayout({
          bindGroupLayouts: [shadowLayout0, skinned ? shadowSkinnedLayout1 : shadowLayout1],
        }),
        vertex: {
          module: skinned ? shadowSkinnedModule : shadowModule,
          entryPoint: 'vs',
          buffers: skinned ? [vertexMeshPosOnlyLayout, vertexSkinLayoutShadow] : [vertexMeshLayout],
        },
        fragment: {
          module: skinned ? shadowSkinnedModule : shadowModule,
          entryPoint: 'fs',
          targets: [],
        },
        primitive: { topology: 'triangle-list', cullMode: 'none' },
        depthStencil: depthWrite,
      });
    this.shadowPipeline = mkShadow(false);
    this.skinnedShadowPipeline = mkShadow(true);

    this.debugPipeline = dev.createRenderPipeline({
      layout: dev.createPipelineLayout({ bindGroupLayouts: [debugLayout0] }),
      vertex: { module: debugModule, entryPoint: 'vs', buffers: [vertexDebugLayout] },
      fragment: { module: debugModule, entryPoint: 'fs', targets: [{ format: this.format }] },
      primitive: { topology: 'line-list' },
      depthStencil: depthRead,
      multisample: { count: 4 },
    });

    this.group0 = dev.createBindGroup({
      layout: pbrLayout0,
      entries: [
        { binding: 0, resource: { buffer: this.cameraBuffer } },
        { binding: 1, resource: { buffer: this.lightBuffer } },
        { binding: 2, resource: this.shadowView },
        { binding: 3, resource: this.compSampler },
      ],
    });

    // debug group0 (camera only) — reuse a dedicated bind group
    this.debugGroup0 = dev.createBindGroup({
      layout: debugLayout0,
      entries: [{ binding: 0, resource: { buffer: this.cameraBuffer } }],
    });

    // shadow-pass bind groups: light buffer + ring (dynamic)
    this.shadowGroup0 = dev.createBindGroup({
      layout: shadowLayout0,
      entries: [{ binding: 0, resource: { buffer: this.lightBuffer } }],
    });

    if (this.stats) this.stats.pipelines = this.pipelineCount;
  }

  private debugGroup0: GPUBindGroup;
  private shadowGroup0: GPUBindGroup;

  static async create(canvas: HTMLCanvasElement, opts: RendererOptions): Promise<Renderer> {
    const init = await initDevice(canvas);
    return new Renderer(init, opts);
  }

  get deviceLabel(): string { return `${this.adapterInfo.vendor} ${this.adapterInfo.architecture}`; }
  get isDestroyed(): boolean { return this.destroyed; }

  /** Materials must bind against the ring; call after ring exists. */
  attachMaterial(mat: MaterialInstance): void {
    const paramsBuffer = mat.paramsBuffer;
    if (!paramsBuffer) throw new Error(`material ${mat.id} missing params buffer (create via MaterialFactory)`);
    const texture = mat.texture ?? this.debugFallbackTexture();
    const sampler = mat.sampler ?? this.fallbackSampler();
    mat.bindGroup = this.device.createBindGroup({
      layout: this.pbrPipeline.getBindGroupLayout(1),
      entries: [
        { binding: 0, resource: { buffer: this.ring.buffer, size: OBJ_UNIFORM_SIZE } },
        { binding: 1, resource: texture },
        { binding: 2, resource: sampler },
        { binding: 3, resource: paramsBuffer },
        { binding: 5, resource: mat.normalTexture ?? this.flatNormalTexture() },
        { binding: 6, resource: mat.roughnessTexture ?? this.grayTexture() },
      ],
    });
  }

  /** Skinned forward bind group (layout includes the joint storage binding). */
  private skinnedForwardGroups = new Map<GPUBuffer, Map<MaterialInstance, GPUBindGroup>>();
  private skinnedForwardGroup(mat: MaterialInstance, skinBuffer: GPUBuffer): GPUBindGroup {
    let perSkin = this.skinnedForwardGroups.get(skinBuffer);
    if (!perSkin) { perSkin = new Map(); this.skinnedForwardGroups.set(skinBuffer, perSkin); }
    let bg = perSkin.get(mat);
    if (!bg) {
      bg = this.device.createBindGroup({
        layout: this.skinnedPbrPipeline.getBindGroupLayout(1),
        entries: [
          { binding: 0, resource: { buffer: this.ring.buffer, size: OBJ_UNIFORM_SIZE } },
          { binding: 1, resource: mat.texture ?? this.debugFallbackTexture() },
          { binding: 2, resource: mat.sampler ?? this.fallbackSampler() },
          { binding: 3, resource: mat.paramsBuffer! },
          { binding: 4, resource: { buffer: skinBuffer } },
          { binding: 5, resource: mat.normalTexture ?? this.flatNormalTexture() },
          { binding: 6, resource: mat.roughnessTexture ?? this.grayTexture() },
        ],
      });
      perSkin.set(mat, bg);
    }
    return bg;
  }

  private skinnedShadowGroups = new Map<GPUBuffer, GPUBindGroup>();
  private skinnedShadowGroup(skinBuffer: GPUBuffer): GPUBindGroup {
    let bg = this.skinnedShadowGroups.get(skinBuffer);
    if (!bg) {
      bg = this.device.createBindGroup({
        layout: this.skinnedShadowPipeline.getBindGroupLayout(1),
        entries: [
          { binding: 0, resource: { buffer: this.ring.buffer, size: OBJ_UNIFORM_SIZE } },
          { binding: 1, resource: { buffer: skinBuffer } },
        ],
      });
      this.skinnedShadowGroups.set(skinBuffer, bg);
    }
    return bg;
  }

  private whiteFallback: GPUTexture | null = null;
  private flatNormalFallback: GPUTexture | null = null;
  private grayFallback: GPUTexture | null = null;
  private flatNormalTexture(): GPUTexture {
    this.flatNormalFallback ??= createSolidColorTexture(this.device, [128, 128, 255, 255], 'fallback-flat-normal');
    return this.flatNormalFallback;
  }
  private grayTexture(): GPUTexture {
    this.grayFallback ??= createSolidColorTexture(this.device, [204, 204, 204, 255], 'fallback-gray-roughness');
    return this.grayFallback;
  }
  private debugFallbackTexture(): GPUTexture {
    this.whiteFallback ??= createSolidColorTexture(this.device, [255, 255, 255, 255], 'fallback-white');
    return this.whiteFallback;
  }
  private fallbackSampler(): GPUSampler {
    this.fbSampler ??= this.device.createSampler({ magFilter: 'linear', minFilter: 'linear' });
    return this.fbSampler;
  }
  private fbSampler: GPUSampler | null = null;

  createMesh(id: string, geom: GeometryData): GPUMesh {
    return this.meshes.create(id, geom.vertices as unknown as Float32Array<ArrayBuffer>, geom.indices as unknown as Uint32Array<ArrayBuffer>);
  }

  createSkinnedMesh(id: string, geom: GeometryData, skinPacked: Uint32Array<ArrayBuffer>): GPUMesh {
    return this.meshes.createSkinned(
      id,
      geom.vertices as unknown as Float32Array<ArrayBuffer>,
      geom.indices as unknown as Uint32Array<ArrayBuffer>,
      skinPacked,
    );
  }

  createSkinBinding(data: Float32Array<ArrayBuffer>, label = 'joints'): SkinBinding {
    if (data.byteLength === 0 || data.byteLength % (16 * Float32Array.BYTES_PER_ELEMENT) !== 0) throw new RangeError('skin matrices must contain complete 4×4 joint matrices');
    const buffer = this.device.createBuffer({
      size: data.byteLength,
      usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC,
      label,
    });
    this.skinBuffers.add(buffer);
    return { buffer, data, dirty: true };
  }

  updateVertices(mesh: MeshHandle, vertices: Float32Array<ArrayBuffer>, byteOffset = 0): void {
    this.meshes.updateVertices(mesh as GPUMesh, vertices, byteOffset);
  }

  resize(width: number, height: number): void {
    if (this.destroyed) throw new Error('renderer has been destroyed');
    if (this.deviceIsLost) throw new Error('WebGPU device is lost');
    if (!Number.isFinite(width) || !Number.isFinite(height)) throw new RangeError('renderer size must be finite');
    const w = Math.floor(width), h = Math.floor(height);
    if (w <= 0 || h <= 0) {
      this.width = 0; this.height = 0;
      this.msaaTexture?.destroy(); this.msaaTexture = null;
      this.depthTexture?.destroy(); this.depthTexture = null;
      return;
    }
    if (this.width === w && this.height === h) return;

    // Allocate first so a failed resize leaves the currently working targets intact.
    const nextMsaa = this.device.createTexture({
      size: [w, h, 1], format: this.format, sampleCount: 4,
      usage: GPUTextureUsage.RENDER_ATTACHMENT,
      label: 'msaa-color',
    });
    let nextDepth: GPUTexture;
    try {
      nextDepth = this.device.createTexture({
        size: [w, h, 1], format: 'depth24plus', sampleCount: 4,
        usage: GPUTextureUsage.RENDER_ATTACHMENT,
        label: 'depth',
      });
    } catch (error) {
      nextMsaa.destroy();
      throw error;
    }
    this.msaaTexture?.destroy(); this.depthTexture?.destroy();
    this.msaaTexture = nextMsaa; this.depthTexture = nextDepth;
    this.width = w; this.height = h;
  }

  /** Upload dirty joint-matrix buffers (once per frame, before both passes). */
  private uploadSkinData(renderables: Renderable[]): void {
    for (const r of renderables) {
      const skin = r.skinBinding;
      if (!skin?.buffer || !skin.dirty) continue;
      this.device.queue.writeBuffer(skin.buffer, 0, skin.data);
      skin.dirty = false;
    }
  }

  /** One rendered frame. Returns number of draws. */
  render(frameDt: number): number {
    if (this.destroyed || this.deviceIsLost || this.width === 0 || this.height === 0) return 0;
    const dev = this.device;
    this.frameIndex++;
    this.ring.beginFrame(this.frameIndex);
    const t0 = performance.now();

    this.camera.update(frameDt, this.width / this.height);
    this.light.updateShadowCamera();

    // write frame uniforms
    const cam = this.scratchCamera;
    cam.set(this.camera.viewProj, 0);
    cam[16] = this.camera.position[0]; cam[17] = this.camera.position[1]; cam[18] = this.camera.position[2]; cam[19] = 1;
    dev.queue.writeBuffer(this.cameraBuffer, 0, cam);
    this.light.pack(this.scratchLight);
    dev.queue.writeBuffer(this.lightBuffer, 0, this.scratchLight);

    this.scene.updateWorld();
    const renderables = this.scene.renderables;
    if (renderables.length > MAX_RENDERABLE_OBJECTS && !this.warnedCapacity) {
      this.warnedCapacity = true;
      this.logger?.warn('renderer object capacity reached; excess renderables are skipped', { limit: MAX_RENDERABLE_OBJECTS, count: renderables.length });
    }
    this.uploadSkinData(renderables);

    let draws = 0;
    let triangles = 0;

    // ---------- shadow pass ----------
    const shadowObjs = this.shadowObjects;
    shadowObjs.length = 0;
    const shadowPassEnc = dev.createCommandEncoder({ label: 'shadow-pass' });
    {
      const pass = shadowPassEnc.beginRenderPass({
        colorAttachments: [],
        depthStencilAttachment: {
          view: this.shadowView,
          depthClearValue: 1,
          depthLoadOp: 'clear',
          depthStoreOp: 'store',
        },
      });
      for (const r of renderables) {
        if (!r.castShadow) continue;
        if (shadowObjs.length >= MAX_RENDERABLE_OBJECTS) break;
        const off = this.ring.alloc(OBJ_UNIFORM_SIZE);
        dev.queue.writeBuffer(this.ring.buffer, off, r.node.worldMatrix);
        shadowObjs.push({ r, off });
      }
      pass.setPipeline(this.shadowPipeline);
      pass.setBindGroup(0, this.shadowGroup0);
      let activeSkinned: boolean | null = null;
      for (const { r, off } of shadowObjs) {
        const m = r.mesh as unknown as GPUMesh;
        const skinned = !!r.skinBinding?.buffer && !!m.skinBuffer;
        if (activeSkinned !== skinned) {
          pass.setPipeline(skinned ? this.skinnedShadowPipeline : this.shadowPipeline);
          activeSkinned = skinned;
        }
        if (skinned) {
          pass.setBindGroup(1, this.skinnedShadowGroup(r.skinBinding!.buffer!), [off]);
          pass.setVertexBuffer(0, m.vertexBuffer);
          pass.setVertexBuffer(1, m.skinBuffer!);
        } else {
          pass.setBindGroup(1, this.shadowObjBindGroup(r.material), [off]);
          pass.setVertexBuffer(0, m.vertexBuffer);
        }
        pass.setIndexBuffer(m.indexBuffer, 'uint32');
        pass.drawIndexed(m.indexCount);
        draws++; triangles += m.indexCount / 3;
      }
      pass.end();
    }
    dev.queue.submit([shadowPassEnc.finish()]);

    // ---------- forward + debug pass (MSAA → resolve) ----------
    const canvasView = this.context.getCurrentTexture().createView();
    const enc = dev.createCommandEncoder({ label: 'main-pass' });
    {
      const pass = enc.beginRenderPass({
        colorAttachments: [{
          view: this.msaaTexture!.createView(),
          resolveTarget: canvasView,
          loadOp: 'clear',
          storeOp: 'store',
          clearValue: { r: 0.043, g: 0.049, b: 0.062, a: 1 },
        }],
        depthStencilAttachment: {
          view: this.depthTexture!.createView(),
          depthClearValue: 1,
          depthLoadOp: 'clear',
          depthStoreOp: 'store',
        },
      });
      // group(0) layout is identical for rigid + skinned pipelines — one bind group serves both
      pass.setPipeline(this.pbrPipeline);
      pass.setBindGroup(0, this.group0);
      let activeSkinned = false;
      let forwardObjects = 0;
      for (const r of renderables) {
        if (forwardObjects >= MAX_RENDERABLE_OBJECTS) break;
        forwardObjects++;
        const m = r.mesh as unknown as GPUMesh;
        const skinned = !!r.skinBinding?.buffer && !!m.skinBuffer;
        const off = this.ring.alloc(OBJ_UNIFORM_SIZE);
        dev.queue.writeBuffer(this.ring.buffer, off, r.node.worldMatrix);
        if (activeSkinned !== skinned) {
          pass.setPipeline(skinned ? this.skinnedPbrPipeline : this.pbrPipeline);
          activeSkinned = skinned;
        }
        if (skinned) {
          pass.setBindGroup(1, this.skinnedForwardGroup(r.material, r.skinBinding!.buffer!), [off]);
          pass.setVertexBuffer(0, m.vertexBuffer);
          pass.setVertexBuffer(1, m.skinBuffer!);
        } else {
          pass.setBindGroup(1, r.material.bindGroup!, [off]);
          pass.setVertexBuffer(0, m.vertexBuffer);
        }
        pass.setIndexBuffer(m.indexBuffer, 'uint32');
        pass.drawIndexed(m.indexCount);
        draws++; triangles += m.indexCount / 3;
      }
      // debug lines
      if (this.debug.enabled && !this.debug.isEmpty) {
        this.debug.flush(dev);
        pass.setPipeline(this.debugPipeline);
        pass.setBindGroup(0, this.debugGroup0);
        pass.setVertexBuffer(0, this.debug.vertexBuffer!);
        pass.draw(this.debug.vertexCount);
        draws++;
      }
      pass.end();
    }
    dev.queue.submit([enc.finish()]);

    const t1 = performance.now();
    if (this.stats) {
      this.stats.renderMs = t1 - t0;
      this.stats.draws = draws;
      this.stats.triangles = Math.round(triangles);
    }
    this.objCount = boundedRenderableCount(renderables.length);
    return draws;
  }

  private shadowObjBindGroups = new Map<MaterialInstance, GPUBindGroup>();
  private shadowObjBindGroup(_mat: MaterialInstance): GPUBindGroup {
    // shadow pipeline group1 only needs the Obj uniform (ring buffer, dynamic)
    let bg = this.shadowObjBindGroups.get(_mat);
    if (!bg) {
      bg = this.device.createBindGroup({
        layout: this.shadowPipeline.getBindGroupLayout(1),
        entries: [{ binding: 0, resource: { buffer: this.ring.buffer, size: OBJ_UNIFORM_SIZE } }],
      });
      this.shadowObjBindGroups.set(_mat, bg);
    }
    return bg;
  }

  get objectCount(): number { return this.objCount; }

  /** Render current scene into an offscreen target and read pixels back (automated visual tests). */
  async readback(width = 320, height = 200): Promise<{ mean: number; sd: number; width: number; height: number }> {
    if (this.destroyed || this.deviceIsLost) throw new Error('renderer is unavailable');
    if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) throw new RangeError('readback size must be positive integers');
    this.ring.beginFrame(++this.frameIndex);
    this.scene.updateWorld();
    const dev = this.device;
    const tex = dev.createTexture({
      size: [width, height, 1], format: 'rgba8unorm',
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
      label: 'offscreen-test',
    });
    const renderables = this.scene.renderables;
    this.uploadSkinData(renderables);
    const enc = dev.createCommandEncoder({ label: 'offscreen-pass' });
    {
      const pass = enc.beginRenderPass({
        colorAttachments: [{ view: tex.createView(), loadOp: 'clear', storeOp: 'store', clearValue: { r: 0.02, g: 0.02, b: 0.04, a: 1 } }],
        depthStencilAttachment: {
          view: this.offscreenDepth(width, height).createView(),
          depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store',
        },
      });
      // group(0) layout is identical for rigid + skinned pipelines — one bind group serves both
      pass.setPipeline(this.pbrOffscreenPipeline);
      pass.setBindGroup(0, this.group0);
      let activeSkinned = false;
      let offscreenObjects = 0;
      for (const r of renderables) {
        if (offscreenObjects >= MAX_RENDERABLE_OBJECTS) break;
        offscreenObjects++;
        const m = r.mesh as unknown as GPUMesh;
        const skinned = !!r.skinBinding?.buffer && !!m.skinBuffer;
        const off = this.ring.alloc(OBJ_UNIFORM_SIZE);
        dev.queue.writeBuffer(this.ring.buffer, off, r.node.worldMatrix);
        if (activeSkinned !== skinned) {
          pass.setPipeline(skinned ? this.skinnedPbrOffscreenPipeline : this.pbrOffscreenPipeline);
          activeSkinned = skinned;
        }
        if (skinned) {
          pass.setBindGroup(1, this.skinnedForwardGroup(r.material, r.skinBinding!.buffer!), [off]);
          pass.setVertexBuffer(0, m.vertexBuffer);
          pass.setVertexBuffer(1, m.skinBuffer!);
        } else {
          pass.setBindGroup(1, r.material.bindGroup!, [off]);
          pass.setVertexBuffer(0, m.vertexBuffer);
        }
        pass.setIndexBuffer(m.indexBuffer, 'uint32');
        pass.drawIndexed(m.indexCount);
      }
      pass.end();
    }
    const BPR = Math.ceil((width * 4) / 256) * 256;
    const buf = dev.createBuffer({ size: BPR * height, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    enc.copyTextureToBuffer({ texture: tex }, { buffer: buf, bytesPerRow: BPR, rowsPerImage: height }, [width, height, 1]);
    dev.queue.submit([enc.finish()]);
    await buf.mapAsync(GPUMapMode.READ);
    const d = new Uint8Array(buf.getMappedRange());
    let sum = 0, sum2 = 0;
    const n = width * height;
    for (let i = 0; i < n; i++) {
      const o = i * 4;
      const v = (d[o] + d[o + 1] + d[o + 2]) / 3;
      sum += v; sum2 += v * v;
    }
    const mean = sum / n;
    const variance = Math.max(0, sum2 / n - mean * mean);
    const sd = Math.sqrt(variance);
    buf.unmap(); buf.destroy(); tex.destroy();
    return { mean: +mean.toFixed(2), sd: +sd.toFixed(2), width, height };
  }

  /** Raw RGBA pixels of an offscreen render (color-probe tests). */
  async readbackPixels(width = 64, height = 64): Promise<{ width: number; height: number; rgba: Uint8Array }> {
    if (this.destroyed || this.deviceIsLost) throw new Error('renderer is unavailable');
    if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) throw new RangeError('readback size must be positive integers');
    this.ring.beginFrame(++this.frameIndex);
    const dev = this.device;
    const tex = dev.createTexture({
      size: [width, height, 1], format: 'rgba8unorm',
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
      label: 'offscreen-pixels',
    });
    this.scene.updateWorld();
    this.uploadSkinData(this.scene.renderables);
    const enc = dev.createCommandEncoder({ label: 'offscreen-pixel-pass' });
    {
      const pass = enc.beginRenderPass({
        colorAttachments: [{ view: tex.createView(), loadOp: 'clear', storeOp: 'store', clearValue: { r: 0, g: 0, b: 0, a: 1 } }],
        depthStencilAttachment: {
          view: this.offscreenDepth(width, height).createView(),
          depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store',
        },
      });
      pass.setPipeline(this.pbrOffscreenPipeline);
      pass.setBindGroup(0, this.group0);
      let pixelObjects = 0;
      for (const r of this.scene.renderables) {
        if (pixelObjects >= MAX_RENDERABLE_OBJECTS) break;
        pixelObjects++;
        const m = r.mesh as unknown as GPUMesh;
        const off = this.ring.alloc(OBJ_UNIFORM_SIZE);
        dev.queue.writeBuffer(this.ring.buffer, off, r.node.worldMatrix);
        const skinned = !!r.skinBinding?.buffer && !!m.skinBuffer;
        if (skinned) {
          pass.setPipeline(this.skinnedPbrOffscreenPipeline);
          pass.setBindGroup(1, this.skinnedForwardGroup(r.material, r.skinBinding!.buffer!), [off]);
          pass.setVertexBuffer(0, m.vertexBuffer);
          pass.setVertexBuffer(1, m.skinBuffer!);
        } else {
          pass.setBindGroup(1, r.material.bindGroup!, [off]);
          pass.setVertexBuffer(0, m.vertexBuffer);
        }
        pass.setIndexBuffer(m.indexBuffer, 'uint32');
        pass.drawIndexed(m.indexCount);
      }
      pass.end();
    }
    const BPR = Math.ceil((width * 4) / 256) * 256;
    const buf = dev.createBuffer({ size: BPR * height, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    enc.copyTextureToBuffer({ texture: tex }, { buffer: buf, bytesPerRow: BPR, rowsPerImage: height }, [width, height, 1]);
    dev.queue.submit([enc.finish()]);
    await buf.mapAsync(GPUMapMode.READ);
    const raw = new Uint8Array(buf.getMappedRange());
    const rgba = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) {
      rgba.set(raw.subarray(y * BPR, y * BPR + width * 4), y * width * 4);
    }
    buf.unmap(); buf.destroy(); tex.destroy();
    return { width, height, rgba };
  }

  private offscreenDepthCache: GPUTexture | null = null;
  private offscreenDepth(w: number, h: number): GPUTexture {
    if (!this.offscreenDepthCache || this.offscreenDepthCache.width !== w || this.offscreenDepthCache.height !== h) {
      this.offscreenDepthCache?.destroy();
      this.offscreenDepthCache = this.device.createTexture({
        size: [w, h, 1], format: 'depth24plus',
        usage: GPUTextureUsage.RENDER_ATTACHMENT,
        label: 'offscreen-depth',
      });
    }
    return this.offscreenDepthCache;
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.offscreenDepthCache?.destroy();
    this.offscreenDepthCache = null;
    this.msaaTexture?.destroy(); this.msaaTexture = null;
    this.depthTexture?.destroy(); this.depthTexture = null;
    this.shadowTexture.destroy();
    this.whiteFallback?.destroy(); this.whiteFallback = null;
    this.flatNormalFallback?.destroy(); this.flatNormalFallback = null;
    this.grayFallback?.destroy(); this.grayFallback = null;
    this.cameraBuffer.destroy();
    this.lightBuffer.destroy();
    this.debug.destroy();
    this.meshes.destroyAll();
    for (const buffer of this.skinBuffers) buffer.destroy();
    this.skinBuffers.clear();
    this.materials.destroy();
    this.ring.destroy();
    this.context.unconfigure();
    this.device.destroy();
  }
}
