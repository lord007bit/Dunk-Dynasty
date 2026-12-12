/** Materials: PBR-lite params + texture; GPU resources created by MaterialFactory. */

export interface MaterialParams {
  baseColor: [number, number, number, number];
  metallic: number;
  roughness: number;
  uvScale: number;
  emissive?: [number, number, number];
  hasTexture: boolean;
  /** tangent-space normal map (binding 5) */
  hasNormalMap?: boolean;
  normalScale?: number;
  /** roughness map (binding 6; red channel × factor) */
  hasRoughnessMap?: boolean;
}

export interface MaterialInstance {
  id: string;
  params: MaterialParams;
  /** WebGPU resources; null for CPU-created materials consumed by the WebGL2 fallback. */
  texture: GPUTexture | null;
  sampler: GPUSampler | null;
  normalTexture: GPUTexture | null;
  roughnessTexture: GPUTexture | null;
  /** Retained source pixels allow context/device recovery and WebGL2 texture upload. */
  sourceImage: ImageBitmap | ImageData | null;
  normalSourceImage: ImageBitmap | ImageData | null;
  roughnessSourceImage: ImageBitmap | ImageData | null;
  /** static Mat uniform buffer (64 B) */
  paramsBuffer: GPUBuffer | null;
  /** group(1) bind group referencing the frame ring (dynamic offset for Obj) */
  bindGroup: GPUBindGroup | null;
}

export interface MaterialFactoryLike {
  fromBitmap(id: string, bitmap: ImageBitmap, params?: Partial<MaterialParams>): MaterialInstance;
  fromImageData(id: string, data: ImageData, params?: Partial<MaterialParams>): MaterialInstance;
  fromParams(id: string, params?: Partial<MaterialParams>): MaterialInstance;
  fromBitmaps(id: string, base: ImageBitmap, params?: Partial<MaterialParams>, normal?: ImageBitmap, roughness?: ImageBitmap): MaterialInstance;
  makeChecker(w?: number, h?: number, cells?: number, c1?: [number, number, number], c2?: [number, number, number]): ImageData;
  destroy(): void;
}

const MAT_UNIFORM_SIZE = 64;

export function defaultMaterialParams(): MaterialParams {
  return { baseColor: [1, 1, 1, 1], metallic: 0, roughness: 0.8, uvScale: 1, hasTexture: false };
}

export class MaterialFactory implements MaterialFactoryLike {
  private sampler: GPUSampler | null = null;
  private whiteTexture: GPUTexture | null = null;
  private counter = 0;
  private readonly textures = new Set<GPUTexture>();
  private readonly buffers = new Set<GPUBuffer>();
  private destroyed = false;

  constructor(private device: GPUDevice) {}

  private assertAlive(): void {
    if (this.destroyed) throw new Error('material factory has been destroyed');
  }

  private ensureSampler(): GPUSampler {
    this.sampler ??= this.device.createSampler({
      magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear',
      addressModeU: 'repeat', addressModeV: 'repeat',
    });
    return this.sampler;
  }
  private ensureWhite(): GPUTexture {
    this.assertAlive();
    if (this.whiteTexture) return this.whiteTexture;
    this.whiteTexture = this.device.createTexture({ size: [1, 1, 1], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
    this.textures.add(this.whiteTexture);
    this.device.queue.writeTexture({ texture: this.whiteTexture }, new Uint8Array([255, 255, 255, 255]), { bytesPerRow: 4, rowsPerImage: 1 }, [1, 1, 1]);
    return this.whiteTexture;
  }

  /** ImageBitmap path (browser-decoded GLB image / composited canvas). Defaults hasTexture=true. */
  fromBitmap(id: string, bitmap: ImageBitmap, params: Partial<MaterialParams> = {}): MaterialInstance {
    this.assertAlive();
    const tex = this.device.createTexture({
      size: [bitmap.width, bitmap.height, 1],
      format: 'rgba8unorm',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
    });
    this.textures.add(tex);
    this.device.queue.copyExternalImageToTexture({ source: bitmap }, { texture: tex }, [bitmap.width, bitmap.height]);
    return this.finish(id, tex, { hasTexture: true, ...params }, bitmap);
  }

  /** ImageData path (procedural textures, e.g. checker). */
  fromImageData(id: string, data: ImageData, params: Partial<MaterialParams> = {}): MaterialInstance {
    this.assertAlive();
    const tex = this.device.createTexture({
      size: [data.width, data.height, 1],
      format: 'rgba8unorm',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
    this.textures.add(tex);
    this.device.queue.writeTexture({ texture: tex }, data.data, { bytesPerRow: data.width * 4, rowsPerImage: data.height }, [data.width, data.height, 1]);
    return this.finish(id, tex, { hasTexture: true, ...params }, data);
  }

  /** Flat-color material (no texture). */
  fromParams(id: string, params: Partial<MaterialParams> = {}): MaterialInstance {
    return this.finish(id, this.ensureWhite(), { ...params, hasTexture: params.hasTexture ?? false });
  }

  private finish(id: string, tex: GPUTexture, params: Partial<MaterialParams>, sourceImage: ImageBitmap | ImageData | null = null): MaterialInstance {
    this.assertAlive();
    const p: MaterialParams = { ...defaultMaterialParams(), ...params };
    void this.ensureSampler();
    const buf = this.device.createBuffer({ size: MAT_UNIFORM_SIZE, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.buffers.add(buf);
    this.writeParams(buf, p);
    let normalTexture: GPUTexture | null = null;
    let roughnessTexture: GPUTexture | null = null;
    if (p.hasNormalMap) { normalTexture = this.ensureFlatNormal(); }
    if (p.hasRoughnessMap) { roughnessTexture = this.ensureGray(); }
    return {
      id, params: p, texture: tex, sampler: this.sampler, normalTexture, roughnessTexture,
      sourceImage, normalSourceImage: null, roughnessSourceImage: null,
      paramsBuffer: buf, bindGroup: null,
    };
  }

  /** 1×1 neutral tangent-space normal (128,128,255). */
  private flatNormal: GPUTexture | null = null;
  private ensureFlatNormal(): GPUTexture {
    if (this.flatNormal) return this.flatNormal;
    this.flatNormal = this.device.createTexture({ size: [1, 1, 1], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
    this.textures.add(this.flatNormal);
    this.device.queue.writeTexture({ texture: this.flatNormal }, new Uint8Array([128, 128, 255, 255]), { bytesPerRow: 4, rowsPerImage: 1 }, [1, 1, 1]);
    return this.flatNormal;
  }
  /** 1×1 mid-gray roughness fallback (0.8). */
  private grayTexture: GPUTexture | null = null;
  private ensureGray(): GPUTexture {
    if (this.grayTexture) return this.grayTexture;
    this.grayTexture = this.device.createTexture({ size: [1, 1, 1], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
    this.textures.add(this.grayTexture);
    this.device.queue.writeTexture({ texture: this.grayTexture }, new Uint8Array([204, 204, 204, 255]), { bytesPerRow: 4, rowsPerImage: 1 }, [1, 1, 1]);
    return this.grayTexture;
  }

  /** explicit normal/roughness texture upload (e.g. PBR sets from the asset pipeline). */
  fromBitmaps(id: string, base: ImageBitmap, params: Partial<MaterialParams> = {}, normal?: ImageBitmap, roughness?: ImageBitmap): MaterialInstance {
    const inst = this.fromBitmap(id, base, {
      ...params,
      hasNormalMap: normal ? true : params.hasNormalMap,
      hasRoughnessMap: roughness ? true : params.hasRoughnessMap,
    });
    if (normal) {
      const t = this.device.createTexture({ size: [normal.width, normal.height, 1], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT });
      this.textures.add(t);
      this.device.queue.copyExternalImageToTexture({ source: normal }, { texture: t }, [normal.width, normal.height]);
      inst.normalTexture = t;
      inst.normalSourceImage = normal;
    }
    if (roughness) {
      const t = this.device.createTexture({ size: [roughness.width, roughness.height, 1], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT });
      this.textures.add(t);
      this.device.queue.copyExternalImageToTexture({ source: roughness }, { texture: t }, [roughness.width, roughness.height]);
      inst.roughnessTexture = t;
      inst.roughnessSourceImage = roughness;
    }
    return inst;
  }

  writeParams(buf: GPUBuffer, p: MaterialParams): void {
    // Mat { baseColor: vec4, params: vec4, emissive: vec4, maps: vec4 } = 64 B
    const f = new Float32Array(16);
    f[0] = p.baseColor[0]; f[1] = p.baseColor[1]; f[2] = p.baseColor[2]; f[3] = p.baseColor[3];
    f[4] = p.hasTexture ? 1 : 0; f[5] = p.metallic; f[6] = p.roughness; f[7] = p.uvScale;
    const em = p.emissive ?? [0, 0, 0];
    f[8] = em[0]; f[9] = em[1]; f[10] = em[2]; f[11] = 0;
    f[12] = p.hasNormalMap ? 1 : 0; f[13] = p.normalScale ?? 1; f[14] = p.hasRoughnessMap ? 1 : 0; f[15] = 0;
    this.device.queue.writeBuffer(buf, 0, f);
  }

  makeChecker(w = 256, h = 256, cells = 8, c1: [number,number,number] = [0.82,0.82,0.8], c2: [number,number,number] = [0.35,0.37,0.4]): ImageData {
    const data = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const cell = ((Math.floor(x / (w / cells)) + Math.floor(y / (h / cells))) % 2) === 0;
        const c = cell ? c1 : c2;
        const i = (y * w + x) * 4;
        data[i] = c[0] * 255; data[i+1] = c[1] * 255; data[i+2] = c[2] * 255; data[i+3] = 255;
      }
    }
    return new ImageData(data, w, h);
  }

  nextId(prefix: string): string { return `${prefix}-${this.counter++}`; }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    for (const texture of this.textures) texture.destroy();
    for (const buffer of this.buffers) buffer.destroy();
    this.textures.clear();
    this.buffers.clear();
    this.sampler = null;
    this.whiteTexture = null;
    this.flatNormal = null;
    this.grayTexture = null;
  }
}

/** CPU-only material factory used by the WebGL2 fallback. */
export class WebGLMaterialFactory implements MaterialFactoryLike {
  private counter = 0;
  private destroyed = false;

  private assertAlive(): void {
    if (this.destroyed) throw new Error('material factory has been destroyed');
  }

  fromBitmap(id: string, bitmap: ImageBitmap, params: Partial<MaterialParams> = {}): MaterialInstance {
    this.assertAlive();
    return this.finish(id, { hasTexture: true, ...params }, bitmap);
  }

  fromImageData(id: string, data: ImageData, params: Partial<MaterialParams> = {}): MaterialInstance {
    this.assertAlive();
    return this.finish(id, { hasTexture: true, ...params }, data);
  }

  fromParams(id: string, params: Partial<MaterialParams> = {}): MaterialInstance {
    this.assertAlive();
    return this.finish(id, { ...params, hasTexture: params.hasTexture ?? false }, null);
  }

  fromBitmaps(id: string, base: ImageBitmap, params: Partial<MaterialParams> = {}, normal?: ImageBitmap, roughness?: ImageBitmap): MaterialInstance {
    const material = this.fromBitmap(id, base, {
      ...params,
      hasNormalMap: normal ? true : params.hasNormalMap,
      hasRoughnessMap: roughness ? true : params.hasRoughnessMap,
    });
    material.normalSourceImage = normal ?? null;
    material.roughnessSourceImage = roughness ?? null;
    return material;
  }

  private finish(id: string, params: Partial<MaterialParams>, sourceImage: ImageBitmap | ImageData | null): MaterialInstance {
    const p = { ...defaultMaterialParams(), ...params };
    return {
      id, params: p, texture: null, sampler: null, normalTexture: null, roughnessTexture: null,
      sourceImage, normalSourceImage: null, roughnessSourceImage: null, paramsBuffer: null, bindGroup: null,
    };
  }

  makeChecker(w = 256, h = 256, cells = 8, c1: [number, number, number] = [0.82, 0.82, 0.8], c2: [number, number, number] = [0.35, 0.37, 0.4]): ImageData {
    const data = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const cell = ((Math.floor(x / (w / cells)) + Math.floor(y / (h / cells))) % 2) === 0;
        const color = cell ? c1 : c2;
        const i = (y * w + x) * 4;
        data[i] = color[0] * 255; data[i + 1] = color[1] * 255; data[i + 2] = color[2] * 255; data[i + 3] = 255;
      }
    }
    return new ImageData(data, w, h);
  }

  nextId(prefix: string): string { return `${prefix}-${this.counter++}`; }
  destroy(): void { this.destroyed = true; }
}

/** Upload CPU geometry → GPU vertex/index buffers. */
export interface GPUMesh {
  id: string;
  vertexBuffer: GPUBuffer;
  indexBuffer: GPUBuffer;
  indexCount: number;
  vertexCount: number;
  /** retained CPU geometry supports renderer recreation/device fallback */
  cpuVertices: Float32Array<ArrayBuffer>;
  cpuIndices: Uint32Array<ArrayBuffer>;
  /** skinned: interleaved joints (uint32x4 @0) + weights (float32x4 @16), stride 32 B */
  skinBuffer?: GPUBuffer;
  cpuSkinPacked?: Uint32Array<ArrayBuffer>;
}

export class MeshFactory {
  private readonly meshes = new Set<GPUMesh>();
  private destroyed = false;

  constructor(private device: GPUDevice) {}

  private assertAlive(): void {
    if (this.destroyed) throw new Error('mesh factory has been destroyed');
  }

  create(id: string, vertices: Float32Array<ArrayBuffer>, indices: Uint32Array<ArrayBuffer>): GPUMesh {
    this.assertAlive();
    if (vertices.length === 0 || indices.length === 0 || vertices.length % 8 !== 0) throw new Error(`invalid geometry for mesh ${id}`);
    const cpuVertices = vertices.slice() as Float32Array<ArrayBuffer>;
    const cpuIndices = indices.slice() as Uint32Array<ArrayBuffer>;
    const vbuf = this.device.createBuffer({ size: vertices.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST, label: id + '-v' });
    this.device.queue.writeBuffer(vbuf, 0, vertices);
    const ibuf = this.device.createBuffer({ size: indices.byteLength, usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST, label: id + '-i' });
    this.device.queue.writeBuffer(ibuf, 0, indices);
    const mesh: GPUMesh = { id, vertexBuffer: vbuf, indexBuffer: ibuf, indexCount: indices.length, vertexCount: vertices.length / 8, cpuVertices, cpuIndices };
    this.meshes.add(mesh);
    return mesh;
  }

  /**
   * Skinned variant: standard 32 B vertex buffer + a skin input buffer.
   * `skinPacked` layout per vertex: 4×uint32 joint indices, then 4×float32 weights (stride 32 B).
   */
  createSkinned(id: string, vertices: Float32Array<ArrayBuffer>, indices: Uint32Array<ArrayBuffer>, skinPacked: Uint32Array<ArrayBuffer>): GPUMesh {
    if (skinPacked.length !== vertices.length) throw new Error(`skin data size does not match mesh ${id}`);
    const m = this.create(id, vertices, indices);
    const sbuf = this.device.createBuffer({ size: skinPacked.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC, label: id + '-skin' });
    this.device.queue.writeBuffer(sbuf, 0, skinPacked);
    m.skinBuffer = sbuf;
    m.cpuSkinPacked = skinPacked.slice() as Uint32Array<ArrayBuffer>;
    return m;
  }

  /** dynamic vertex rewrite (Phase-3 verlet net); all vertex buffers are created with COPY_DST */
  updateVertices(mesh: GPUMesh, vertices: Float32Array<ArrayBuffer>, byteOffset = 0): void {
    this.assertAlive();
    if (byteOffset < 0 || byteOffset % Float32Array.BYTES_PER_ELEMENT !== 0 || byteOffset + vertices.byteLength > mesh.cpuVertices.byteLength) {
      throw new RangeError(`vertex update exceeds mesh ${mesh.id} CPU/GPU buffer`);
    }
    this.device.queue.writeBuffer(mesh.vertexBuffer, byteOffset, vertices);
    mesh.cpuVertices.set(vertices, byteOffset / Float32Array.BYTES_PER_ELEMENT);
  }

  destroy(m: GPUMesh): void {
    if (!this.meshes.delete(m)) return;
    m.vertexBuffer.destroy(); m.indexBuffer.destroy(); m.skinBuffer?.destroy();
  }

  destroyAll(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    for (const mesh of this.meshes) {
      mesh.vertexBuffer.destroy(); mesh.indexBuffer.destroy(); mesh.skinBuffer?.destroy();
    }
    this.meshes.clear();
  }
}
