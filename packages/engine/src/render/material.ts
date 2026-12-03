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
  texture: GPUTexture | null;
  sampler: GPUSampler | null;
  normalTexture: GPUTexture | null;
  roughnessTexture: GPUTexture | null;
  /** static Mat uniform buffer (64 B) */
  paramsBuffer: GPUBuffer | null;
  /** group(1) bind group referencing the frame ring (dynamic offset for Obj) */
  bindGroup: GPUBindGroup | null;
}

const MAT_UNIFORM_SIZE = 64;

export function defaultMaterialParams(): MaterialParams {
  return { baseColor: [1, 1, 1, 1], metallic: 0, roughness: 0.8, uvScale: 1, hasTexture: false };
}

export class MaterialFactory {
  private sampler: GPUSampler | null = null;
  private whiteTexture: GPUTexture | null = null;
  private counter = 0;

  constructor(private device: GPUDevice) {}

  private ensureSampler(): GPUSampler {
    this.sampler ??= this.device.createSampler({
      magFilter: 'linear', minFilter: 'linear', mipmapFilter: 'linear',
      addressModeU: 'repeat', addressModeV: 'repeat',
    });
    return this.sampler;
  }
  private ensureWhite(): GPUTexture {
    if (this.whiteTexture) return this.whiteTexture;
    this.whiteTexture = this.device.createTexture({ size: [1, 1, 1], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
    this.device.queue.writeTexture({ texture: this.whiteTexture }, new Uint8Array([255, 255, 255, 255]), { bytesPerRow: 4, rowsPerImage: 1 }, [1, 1, 1]);
    return this.whiteTexture;
  }

  /** ImageBitmap path (browser-decoded GLB image / composited canvas). Defaults hasTexture=true. */
  fromBitmap(id: string, bitmap: ImageBitmap, params: Partial<MaterialParams> = {}): MaterialInstance {
    const tex = this.device.createTexture({
      size: [bitmap.width, bitmap.height, 1],
      format: 'rgba8unorm',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
    });
    this.device.queue.copyExternalImageToTexture({ source: bitmap }, { texture: tex }, [bitmap.width, bitmap.height]);
    return this.finish(id, tex, { hasTexture: true, ...params });
  }

  /** ImageData path (procedural textures, e.g. checker). */
  fromImageData(id: string, data: ImageData, params: Partial<MaterialParams> = {}): MaterialInstance {
    const tex = this.device.createTexture({
      size: [data.width, data.height, 1],
      format: 'rgba8unorm',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
    });
    this.device.queue.writeTexture({ texture: tex }, data.data, { bytesPerRow: data.width * 4, rowsPerImage: data.height }, [data.width, data.height, 1]);
    return this.finish(id, tex, params);
  }

  /** Flat-color material (no texture). */
  fromParams(id: string, params: Partial<MaterialParams> = {}): MaterialInstance {
    return this.finish(id, this.ensureWhite(), { ...params, hasTexture: params.hasTexture ?? false });
  }

  private finish(id: string, tex: GPUTexture, params: Partial<MaterialParams>): MaterialInstance {
    const p: MaterialParams = { ...defaultMaterialParams(), ...params };
    void this.ensureSampler();
    const buf = this.device.createBuffer({ size: MAT_UNIFORM_SIZE, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.writeParams(buf, p);
    let normalTexture: GPUTexture | null = null;
    let roughnessTexture: GPUTexture | null = null;
    if (p.hasNormalMap) { normalTexture = this.ensureFlatNormal(); }
    if (p.hasRoughnessMap) { roughnessTexture = this.ensureGray(); }
    return { id, params: p, texture: tex, sampler: this.sampler, normalTexture, roughnessTexture, paramsBuffer: buf, bindGroup: null };
  }

  /** 1×1 neutral tangent-space normal (128,128,255). */
  private flatNormal: GPUTexture | null = null;
  private ensureFlatNormal(): GPUTexture {
    if (this.flatNormal) return this.flatNormal;
    this.flatNormal = this.device.createTexture({ size: [1, 1, 1], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
    this.device.queue.writeTexture({ texture: this.flatNormal }, new Uint8Array([128, 128, 255, 255]), { bytesPerRow: 4, rowsPerImage: 1 }, [1, 1, 1]);
    return this.flatNormal;
  }
  /** 1×1 mid-gray roughness fallback (0.8). */
  private grayTexture: GPUTexture | null = null;
  private ensureGray(): GPUTexture {
    if (this.grayTexture) return this.grayTexture;
    this.grayTexture = this.device.createTexture({ size: [1, 1, 1], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
    this.device.queue.writeTexture({ texture: this.grayTexture }, new Uint8Array([204, 204, 204, 255]), { bytesPerRow: 4, rowsPerImage: 1 }, [1, 1, 1]);
    return this.grayTexture;
  }

  /** explicit normal/roughness texture upload (e.g. PBR sets from the asset pipeline). */
  fromBitmaps(id: string, base: ImageBitmap, params: Partial<MaterialParams> = {}, normal?: ImageBitmap, roughness?: ImageBitmap): MaterialInstance {
    const inst = this.fromBitmap(id, base, params);
    if (normal) {
      const t = this.device.createTexture({ size: [normal.width, normal.height, 1], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT });
      this.device.queue.copyExternalImageToTexture({ source: normal }, { texture: t }, [normal.width, normal.height]);
      inst.normalTexture = t;
    }
    if (roughness) {
      const t = this.device.createTexture({ size: [roughness.width, roughness.height, 1], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT });
      this.device.queue.copyExternalImageToTexture({ source: roughness }, { texture: t }, [roughness.width, roughness.height]);
      inst.roughnessTexture = t;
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
}

/** Upload CPU geometry → GPU vertex/index buffers. */
export interface GPUMesh {
  id: string;
  vertexBuffer: GPUBuffer;
  indexBuffer: GPUBuffer;
  indexCount: number;
  vertexCount: number;
  /** skinned: interleaved joints (uint32x4 @0) + weights (float32x4 @16), stride 32 B */
  skinBuffer?: GPUBuffer;
}

export class MeshFactory {
  constructor(private device: GPUDevice) {}
  create(id: string, vertices: Float32Array<ArrayBuffer>, indices: Uint32Array<ArrayBuffer>): GPUMesh {
    const vbuf = this.device.createBuffer({ size: vertices.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST, label: id + '-v' });
    this.device.queue.writeBuffer(vbuf, 0, vertices);
    const ibuf = this.device.createBuffer({ size: indices.byteLength, usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST, label: id + '-i' });
    this.device.queue.writeBuffer(ibuf, 0, indices);
    return { id, vertexBuffer: vbuf, indexBuffer: ibuf, indexCount: indices.length, vertexCount: vertices.length / 8 };
  }

  /**
   * Skinned variant: standard 32 B vertex buffer + a skin input buffer.
   * `skinPacked` layout per vertex: 4×uint32 joint indices, then 4×float32 weights (stride 32 B).
   */
  createSkinned(id: string, vertices: Float32Array<ArrayBuffer>, indices: Uint32Array<ArrayBuffer>, skinPacked: Uint32Array<ArrayBuffer>): GPUMesh {
    const m = this.create(id, vertices, indices);
    const sbuf = this.device.createBuffer({ size: skinPacked.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC, label: id + '-skin' });
    this.device.queue.writeBuffer(sbuf, 0, skinPacked);
    m.skinBuffer = sbuf;
    return m;
  }

  /** dynamic vertex rewrite (Phase-3 verlet net); all vertex buffers are created with COPY_DST */
  updateVertices(mesh: GPUMesh, vertices: Float32Array<ArrayBuffer>, byteOffset = 0): void {
    this.device.queue.writeBuffer(mesh.vertexBuffer, byteOffset, vertices);
  }
  destroy(m: GPUMesh): void { m.vertexBuffer.destroy(); m.indexBuffer.destroy(); m.skinBuffer?.destroy(); }
}
