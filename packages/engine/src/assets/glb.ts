/**
 * GLB v2 parser — glTF 2.0 binary containers: static + skinned meshes, materials, embedded images,
 * animation clips (LINEAR / STEP / CUBICSPLINE), node TRS hierarchy, EXT_meshopt_compression.
 * Isomorphic: meshopt decoding via an injectable MeshoptDecoder (meshoptimizer npm works in
 * browser + Node). Platform-agnostic tests run against real fixtures.
 */

const MAGIC = 0x46546c67; // 'glTF'
const CHUNK_JSON = 0x4e4f534a;
const CHUNK_BIN = 0x004e4942;

export interface GlbAccessor {
  componentType: number; count: number; type: string; bufferView?: number; byteOffset?: number;
  normalized?: boolean;
  sparse?: { count: number; indices: { bufferView: number; componentType: number }; values: { bufferView: number } };
  min?: number[];
  max?: number[];
}
export interface GlbBufferView { buffer: number; byteOffset?: number; byteLength: number; byteStride?: number }

export interface GlbTexture { source?: number; sampler?: number }
export interface GlbMaterialDef {
  name?: string;
  baseColorFactor?: [number, number, number, number];
  baseColorTexture?: number;
  metallicRoughnessTexture?: number;
  metallicFactor?: number;
  roughnessFactor?: number;
  emissiveFactor?: [number, number, number];
  emissiveTexture?: number;
  normalTexture?: number;
  doubleSided?: boolean;
}

export type AnimInterpolation = 'LINEAR' | 'STEP' | 'CUBICSPLINE';
export type AnimProperty = 'translation' | 'rotation' | 'scale';

export interface AnimSampler {
  interpolation: AnimInterpolation;
  /** keyframe times (seconds, ascending) */
  times: Float32Array;
  /** LINEAR/STEP: n × dim; CUBICSPLINE: n × 3 × dim (in-tangent, value, out-tangent per key) */
  values: Float32Array;
  /** components per key value: 3 (t/s) or 4 (rot) */
  dim: number;
}
export interface AnimChannel { node: number; property: AnimProperty; sampler: AnimSampler }
export interface AnimClip { name: string; duration: number; channels: AnimChannel[] }

export interface GlbSkin {
  joints: number[];
  inverseBindMatrices: Float32Array; // 16 × joints.length
  skeletonRoot?: number;
}

export interface GlbPrimitive {
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  indices: Uint32Array;
  materialIndex: number;
  /** skinned: joint indices (n×4) and weights (n×4) */
  joints?: Uint16Array;
  weights?: Float32Array;
}
export interface GlbMesh { name?: string; primitives: GlbPrimitive[] }
export interface GlbNode {
  name?: string;
  localMatrix: Float32Array;
  children: number[];
  mesh?: number;
  skin?: number;
  /** original TRS (animation targets); present even for matrix-defined nodes (decomposed) */
  trs?: { translation: Float32Array; rotation: Float32Array; scale: Float32Array };
}
export interface GlbScene { nodes: number[] }
export interface GlbDocument {
  meshes: GlbMesh[];
  materials: GlbMaterialDef[];
  nodes: GlbNode[];
  scenes: GlbScene[];
  images: Array<{ bytes: Uint8Array; mimeType: string }>;
  textures: GlbTexture[];
  skins: GlbSkin[];
  clips: AnimClip[];
  boundsMin: Float32Array;
  boundsMax: Float32Array;
}

export interface MeshoptDecoderLike {
  ready: Promise<unknown>;
  decodeGltfBuffer(target: Uint8Array, count: number, size: number, source: Uint8Array, mode: string, filter?: string): void;
}

const COMPONENT_ARRAY: Record<number, Float32ArrayConstructor | Uint32ArrayConstructor | Uint16ArrayConstructor | Int16ArrayConstructor | Int8ArrayConstructor | Uint8ArrayConstructor> = {
  5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array,
  5125: Uint32Array, 5126: Float32Array,
};
const TYPE_SIZE: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };

type TypedArray = Float32Array | Uint32Array | Uint16Array;
type TypedReader = (av: GlbAccessor) => TypedArray;

interface RawJson {
  meshes: Array<{ name?: string; primitives: Array<{ attributes: Record<string, number>; indices?: number; material?: number }> }>;
  accessors: GlbAccessor[];
  bufferViews: Array<GlbBufferView & { extensions?: { EXT_meshopt_compression?: { mode: string; filter?: string; buffer?: number; byteOffset?: number; byteLength?: number; count?: number; byteStride?: number } } }>;
  materials?: Array<{
    name?: string;
    pbrMetallicRoughness?: { baseColorFactor?: [number,number,number,number]; baseColorTexture?: { index: number }; metallicRoughnessTexture?: { index: number }; metallicFactor?: number; roughnessFactor?: number };
    emissiveFactor?: [number,number,number];
    emissiveTexture?: { index: number };
    normalTexture?: { index: number };
    doubleSided?: boolean;
  }>;
  nodes?: Array<{ name?: string; mesh?: number; skin?: number; children?: number[]; translation?: number[]; rotation?: number[]; scale?: number[]; matrix?: number[] }>;
  scenes?: Array<{ nodes?: number[] }>;
  images?: Array<{ bufferView?: number; mimeType?: string }>;
  textures?: GlbTexture[];
  skins?: Array<{ joints: number[]; inverseBindMatrices?: number; skeleton?: number }>;
  animations?: Array<{
    name?: string;
    samplers: Array<{ input: number; output: number; interpolation?: string }>;
    channels: Array<{ sampler: number; target: { node: number; path: string } }>;
  }>;
  extensionsUsed?: string[];
}

function quatToMatRaw(t: ArrayLike<number>, q: ArrayLike<number>, s: ArrayLike<number>): Float32Array {
  const x = q[0], y = q[1], z = q[2], w = q[3];
  const x2=x+x, y2=y+y, z2=z+z;
  const xx=x*x2, xy=x*y2, xz=x*z2, yy=y*y2, yz=y*z2, zz=z*z2, wx=w*x2, wy=w*y2, wz=w*z2;
  const m = new Float32Array(16);
  m[0]=(1-(yy+zz))*s[0]; m[1]=(xy+wz)*s[0]; m[2]=(xz-wy)*s[0]; m[3]=0;
  m[4]=(xy-wz)*s[1]; m[5]=(1-(xx+zz))*s[1]; m[6]=(yz+wx)*s[1]; m[7]=0;
  m[8]=(xz+wy)*s[2]; m[9]=(yz-wx)*s[2]; m[10]=(1-(xx+yy))*s[2]; m[11]=0;
  m[12]=t[0]; m[13]=t[1]; m[14]=t[2]; m[15]=1;
  return m;
}

/** decompose a column-major TRS matrix (no shear/skew; uniform-sign handling) */
function matToTRS(m: Float32Array): { translation: Float32Array<ArrayBufferLike>; rotation: Float32Array<ArrayBufferLike>; scale: Float32Array<ArrayBufferLike> } {
  const t = new Float32Array([m[12], m[13], m[14]]);
  const sx = Math.hypot(m[0], m[1], m[2]);
  const sy = Math.hypot(m[4], m[5], m[6]);
  const sz = Math.hypot(m[8], m[9], m[10]);
  const s = new Float32Array([sx, sy, sz]);
  const det = m[0]*(m[5]*m[10]-m[6]*m[9]) - m[4]*(m[1]*m[10]-m[2]*m[9]) + m[8]*(m[1]*m[6]-m[2]*m[5]);
  const sign = det < 0 ? -1 : 1;
  const r0 = m[0]/sx, r1 = m[1]/sx, r2 = m[2]/sx;
  const r4 = m[4]/sy*sign, r5 = m[5]/sy*sign, r6 = m[6]/sy*sign;
  const r8 = m[8]/sz, r9 = m[9]/sz, r10 = m[10]/sz;
  const q = new Float32Array(4);
  const tr = r0 + r5 + r10;
  if (tr > 0) {
    const r = Math.sqrt(1 + tr) * 0.5;
    q[3] = r; q[0] = (r6 - r9) / (4*r); q[1] = (r8 - r2) / (4*r); q[2] = (r1 - r4) / (4*r);
  } else if (r0 > r5 && r0 > r10) {
    const r = Math.sqrt(1 + r0 - r5 - r10) * 0.5;
    q[0] = r; q[1] = (r1 + r4) / (4*r); q[2] = (r8 + r2) / (4*r); q[3] = (r6 - r9) / (4*r);
  } else if (r5 > r10) {
    const r = Math.sqrt(1 + r5 - r0 - r10) * 0.5;
    q[1] = r; q[0] = (r1 + r4) / (4*r); q[2] = (r6 + r9) / (4*r); q[3] = (r8 - r2) / (4*r);
  } else {
    const r = Math.sqrt(1 + r10 - r0 - r5) * 0.5;
    q[2] = r; q[0] = (r8 + r2) / (4*r); q[1] = (r6 + r9) / (4*r); q[3] = (r1 - r4) / (4*r);
  }
  return { translation: t, rotation: q, scale: s };
}

export interface ParseOptions { meshopt?: MeshoptDecoderLike }

function splitGlb(bytes: Uint8Array): { json: RawJson; bin: Uint8Array } {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = dv.getUint32(0, true);
  if (magic !== MAGIC) throw new Error(`not a GLB (magic 0x${magic.toString(16)})`);
  const version = dv.getUint32(4, true);
  if (version !== 2) throw new Error(`unsupported glTF container version ${version}`);
  let jsonBytes: Uint8Array | null = null;
  let bin: Uint8Array | null = null;
  let off = 12;
  while (off < bytes.length) {
    const len = dv.getUint32(off, true);
    const type = dv.getUint32(off + 4, true);
    const body = bytes.subarray(off + 8, off + 8 + len);
    if (type === CHUNK_JSON) jsonBytes = body;
    else if (type === CHUNK_BIN) bin = body;
    off += 8 + len;
  }
  if (!jsonBytes) throw new Error('GLB missing JSON chunk');
  const json = JSON.parse(new TextDecoder().decode(jsonBytes)) as RawJson;
  if (!bin) bin = new Uint8Array(0);
  return { json, bin };
}

const INT_COMPONENT_TYPES = new Set([5120, 5121, 5122, 5123]);

/**
 * KHR_mesh_quantization dequantization for float-domain attributes.
 * - normalized=true → pure GPU-style snorm/unorm mapping. gltfpack quantization stores mesh-local
 *   positions this way (scale is baked into the node transform; accessor.min/max stay in the
 *   quantized integer domain and are intentionally NOT applied — matches three.js/Babylon).
 * - normalized=false + min/max → float-domain range dequantization (quantization idiom used by
 *   quantized ANIMATION accessors where there is no node transform to carry the scale).
 * - otherwise → integers as-is (JOINTS_0 etc.).
 */
function dequantizedFloat(av: GlbAccessor, raw: TypedArray): Float32Array {
  const isInt = INT_COMPONENT_TYPES.has(av.componentType);
  if (!isInt) return raw instanceof Float32Array ? raw : Float32Array.from(raw);
  const n = raw.length;
  const out = new Float32Array(n);
  const hasRange = !av.normalized && Array.isArray(av.min) && Array.isArray(av.max) && av.min.length > 0 && av.min.length === av.max!.length;
  const dim = TYPE_SIZE[av.type] ?? 1;
  for (let i = 0; i < n; i++) {
    let v = raw[i];
    if (av.normalized) {
      switch (av.componentType) {
        case 5120: v = Math.max(v / 127, -1); break;   // int8 snorm
        case 5121: v = v / 255; break;                 // uint8 unorm
        case 5122: v = Math.max(v / 32767, -1); break; // int16 snorm
        case 5123: v = v / 65535; break;               // uint16 unorm
      }
    } else if (hasRange) {
      switch (av.componentType) {
        case 5120: v = v / 127; break;
        case 5121: v = v / 255; break;
        case 5122: v = v / 32767; break;
        case 5123: v = v / 65535; break;
      }
      const c = i % dim;
      v = av.min![c] + v * (av.max![c] - av.min![c]);
    }
    out[i] = v;
  }
  return out;
}

interface ResolvedView { bytes: Uint8Array; byteStride?: number }

/**
 * Shared accessor reader. Honors bufferView.byteStride (padded/strided vertex attributes are the
 * norm in quantized GLBs — e.g. VEC3 short16 at stride 8 or VEC3 byte octahedral at stride 4):
 * elements are gathered at i*byteStride instead of tightly packed offsets.
 */
function makeAccessorReader(getView: (index: number) => ResolvedView): TypedReader {
  return (av) => {
    if (av.bufferView === undefined) {
      // glTF 2.0 spec §3.6.2.4: accessor without bufferView is zero-initialized.
      // gltf-transform emits such bounds-only accessors on meshopt-optimized files.
      if (av.sparse) throw new Error('sparse accessors unsupported');
      const Ctor = COMPONENT_ARRAY[av.componentType] as new (n: number) => TypedArray;
      return new Ctor(av.count * TYPE_SIZE[av.type]);
    }
    const bv = getView(av.bufferView);
    const nComp = TYPE_SIZE[av.type];
    const bytesPerComp = COMPONENT_ARRAY[av.componentType].BYTES_PER_ELEMENT;
    const elem = nComp * bytesPerComp;
    const start = av.byteOffset ?? 0;
    const stride = bv.byteStride && bv.byteStride > elem ? bv.byteStride : elem;
    const end = start + (av.count - 1) * stride + elem;
    if (end > bv.bytes.length) throw new Error(`accessor read out of bounds (need ${end}, view has ${bv.bytes.length})`);
    const Ctor = COMPONENT_ARRAY[av.componentType] as new (b: ArrayBuffer, o: number, n: number) => TypedArray;
    if (stride === elem) {
      if ((bv.bytes.byteOffset + start) % bytesPerComp !== 0) throw new Error('misaligned accessor data unsupported');
      return new Ctor(bv.bytes.buffer as unknown as ArrayBuffer, bv.bytes.byteOffset + start, av.count * nComp);
    }
    if (start % bytesPerComp !== 0 || stride % bytesPerComp !== 0) throw new Error('misaligned strided accessor unsupported');
    const out = new Ctor(new ArrayBuffer(av.count * nComp * bytesPerComp), 0, av.count * nComp) as TypedArray;
    // same-component-type view of the whole view buffer, then slice element i
    const flat = new Ctor(bv.bytes.buffer as unknown as ArrayBuffer, bv.bytes.byteOffset, bv.bytes.byteLength / bytesPerComp) as TypedArray;
    const first = start / bytesPerComp;
    const step = stride / bytesPerComp;
    for (let i = 0; i < av.count; i++) {
      out.set(flat.subarray(first + i * step, first + i * step + nComp), i * nComp);
    }
    return out;
  };
}

function rawReader(json: RawJson, bin: Uint8Array): TypedReader {
  const views: ResolvedView[] = (json.bufferViews ?? []).map((bv) => {
    if (bv.extensions?.EXT_meshopt_compression) throw new Error('meshopt view reached raw reader (use parseGlbAsync)');
    const start = bv.byteOffset ?? 0;
    return { bytes: bin.subarray(start, start + bv.byteLength), byteStride: bv.byteStride };
  });
  return makeAccessorReader((i) => views[i]);
}

/** Core builder with pluggable accessor reader (meshopt path injects a decompressed reader). */
function buildDocument(json: RawJson, read: TypedReader, imagesBin: Uint8Array): GlbDocument {
  const meshes: GlbMesh[] = (json.meshes ?? []).map((m) => ({
    name: m.name,
    primitives: m.primitives.map((p) => {
      const pos = dequantizedFloat(json.accessors[p.attributes.POSITION], read(json.accessors[p.attributes.POSITION]));
      const nrm = p.attributes.NORMAL !== undefined ? dequantizedFloat(json.accessors[p.attributes.NORMAL], read(json.accessors[p.attributes.NORMAL])) : null;
      const uv = p.attributes.TEXCOORD_0 !== undefined ? dequantizedFloat(json.accessors[p.attributes.TEXCOORD_0], read(json.accessors[p.attributes.TEXCOORD_0])) : null;
      // JOINTS_0 arrives as ubyte or ushort per glTF spec — normalize to Uint16Array
      let jnt: Uint16Array | undefined = undefined;
      if (p.attributes.JOINTS_0 !== undefined) {
        const raw = read(json.accessors[p.attributes.JOINTS_0]);
        const nJ = raw.length;
        jnt = new Uint16Array(nJ);
        for (let i = 0; i < nJ; i++) jnt[i] = raw[i];
      }
      const wgt = p.attributes.WEIGHTS_0 !== undefined ? dequantizedFloat(json.accessors[p.attributes.WEIGHTS_0], read(json.accessors[p.attributes.WEIGHTS_0])) : undefined;
      const idxCount = p.indices !== undefined ? json.accessors[p.indices].count : pos.length / 3;
      const indices = new Uint32Array(idxCount);
      if (p.indices !== undefined) {
        const tmp = read(json.accessors[p.indices]);
        for (let i = 0; i < idxCount; i++) indices[i] = tmp[i];
      } else {
        for (let i = 0; i < idxCount; i++) indices[i] = i;
      }
      return {
        positions: pos,
        normals: nrm ?? (() => { const n = new Float32Array(pos.length); for (let i = 0; i < pos.length; i += 3) n[i+1] = 1; return n; })(),
        uvs: uv ?? new Float32Array((pos.length / 3) * 2),
        indices,
        materialIndex: p.material ?? 0,
        joints: jnt as Uint16Array | undefined,
        weights: wgt,
      };
    }),
  }));

  const materials: GlbMaterialDef[] = (json.materials ?? []).map((m) => ({
    name: m.name,
    baseColorFactor: m.pbrMetallicRoughness?.baseColorFactor ?? [1, 1, 1, 1],
    baseColorTexture: m.pbrMetallicRoughness?.baseColorTexture !== undefined ? json.textures![m.pbrMetallicRoughness.baseColorTexture.index]?.source : undefined,
    metallicRoughnessTexture: m.pbrMetallicRoughness?.metallicRoughnessTexture !== undefined ? json.textures![m.pbrMetallicRoughness.metallicRoughnessTexture.index]?.source : undefined,
    metallicFactor: m.pbrMetallicRoughness?.metallicFactor ?? 1,
    roughnessFactor: m.pbrMetallicRoughness?.roughnessFactor ?? 1,
    emissiveFactor: m.emissiveFactor ?? [0, 0, 0],
    emissiveTexture: m.emissiveTexture !== undefined ? json.textures![m.emissiveTexture.index]?.source : undefined,
    normalTexture: m.normalTexture !== undefined ? json.textures![m.normalTexture.index]?.source : undefined,
    doubleSided: m.doubleSided ?? false,
  }));

  const images = (json.images ?? []).map((img) => {
    if (img.bufferView === undefined) throw new Error('GLB supports embedded images only (bufferView)');
    const bv = json.bufferViews[img.bufferView];
    if (bv.extensions?.EXT_meshopt_compression) throw new Error('compressed image views unsupported');
    const start = bv.byteOffset ?? 0;
    return { bytes: imagesBin.slice(start, start + bv.byteLength), mimeType: img.mimeType ?? 'image/png' };
  });

  const nodes: GlbNode[] = (json.nodes ?? []).map((n) => {
    if (n.matrix) {
      const m = new Float32Array(n.matrix);
      return { name: n.name, localMatrix: m, children: n.children ?? [], mesh: n.mesh, skin: n.skin, trs: matToTRS(m) };
    }
    const trs = {
      translation: new Float32Array(n.translation ?? [0, 0, 0]),
      rotation: new Float32Array(n.rotation ?? [0, 0, 0, 1]),
      scale: new Float32Array(n.scale ?? [1, 1, 1]),
    };
    return { name: n.name, localMatrix: quatToMatRaw(trs.translation, trs.rotation, trs.scale), children: n.children ?? [], mesh: n.mesh, skin: n.skin, trs };
  });
  const scenes: GlbScene[] = (json.scenes ?? [{ nodes: [] }]).map((s) => ({ nodes: s.nodes ?? [] }));

  const skins: GlbSkin[] = (json.skins ?? []).map((sk) => {
    let ibm: Float32Array = new Float32Array(sk.joints.length * 16);
    if (sk.inverseBindMatrices !== undefined) {
      ibm = dequantizedFloat(json.accessors[sk.inverseBindMatrices], read(json.accessors[sk.inverseBindMatrices]));
    } else {
      for (let i = 0; i < sk.joints.length; i++) {
        const j = i * 16;
        ibm[j] = 1; ibm[j+5] = 1; ibm[j+10] = 1; ibm[j+15] = 1;
      }
    }
    return { joints: sk.joints, inverseBindMatrices: ibm, skeletonRoot: sk.skeleton };
  });

  const clips: AnimClip[] = (json.animations ?? []).map((an, ai) => {
    const channels: AnimChannel[] = an.channels.map((ch) => {
      const sd = an.samplers[ch.sampler];
      const interp = (sd.interpolation as AnimInterpolation | undefined) ?? 'LINEAR';
      const inAv = json.accessors[sd.input];
      const times = dequantizedFloat(inAv, read(inAv));
      const outAv = json.accessors[sd.output];
      const values = dequantizedFloat(outAv, read(outAv));
      const dim = TYPE_SIZE[outAv.type];
      return { node: ch.target.node, property: ch.target.path as AnimProperty, sampler: { interpolation: interp, times, values, dim } };
    });
    let duration = 0;
    for (const c of channels) duration = Math.max(duration, c.sampler.times[c.sampler.times.length - 1] ?? 0);
    return { name: an.name ?? `clip-${ai}`, duration, channels };
  });

  const min = new Float32Array([Infinity, Infinity, Infinity]);
  const max = new Float32Array([-Infinity, -Infinity, -Infinity]);
  for (const mesh of meshes) for (const prim of mesh.primitives) {
    for (let i = 0; i < prim.positions.length; i += 3) {
      min[0] = Math.min(min[0], prim.positions[i]); min[1] = Math.min(min[1], prim.positions[i+1]); min[2] = Math.min(min[2], prim.positions[i+2]);
      max[0] = Math.max(max[0], prim.positions[i]); max[1] = Math.max(max[1], prim.positions[i+1]); max[2] = Math.max(max[2], prim.positions[i+2]);
    }
  }
  return { meshes, materials, nodes, scenes, images, textures: json.textures ?? [], skins, clips, boundsMin: min, boundsMax: max };
}

/** Sync parse (no meshopt). Throws if the document requires EXT_meshopt_compression. */
export function parseGlb(bytes: Uint8Array): GlbDocument {
  const { json, bin } = splitGlb(bytes);
  if ((json.extensionsUsed ?? []).includes('EXT_meshopt_compression')) {
    throw new Error('GLB is meshopt-compressed — use parseGlbAsync with a MeshoptDecoder');
  }
  return buildDocument(json, rawReader(json, bin), bin);
}

interface RawJsonBuffers { buffers?: Array<{ byteLength: number; extensions?: { EXT_meshopt_compression?: { fallback?: boolean } } }> }

/**
 * Async parse supporting EXT_meshopt_compression.
 * Spec-correct: compressed sources live in real buffers (bin chunk); each compressed bufferView
 * decodes into its place in a VIRTUAL decoded buffer (allocated at buffers[i].byteLength).
 * Accessor reads then work with normal (bufferView.byteOffset + accessor.byteOffset) semantics.
 */
export async function parseGlbAsync(bytes: Uint8Array, opts: ParseOptions): Promise<GlbDocument> {
  const { json, bin } = splitGlb(bytes);
  if (!(json.extensionsUsed ?? []).includes('EXT_meshopt_compression')) {
    return buildDocument(json, rawReader(json, bin), bin);
  }
  if (!opts?.meshopt) throw new Error('GLB requires EXT_meshopt_compression but no decoder was provided');
  await opts.meshopt.ready;

  const buffers = (json as RawJsonBuffers).buffers ?? [];
  // decoded images per buffer index; buffer 0 = the physical bin chunk, others = virtual decoded
  const decoded: Uint8Array[] = [];
  decoded[0] = bin;
  for (let b = 1; b < buffers.length; b++) decoded[b] = new Uint8Array(buffers[b].byteLength);

  for (const bv of json.bufferViews ?? []) {
    const mo = bv.extensions?.EXT_meshopt_compression;
    if (!mo) continue;
    const target = decoded[bv.buffer];
    if (!target) throw new Error(`meshopt view targets unknown buffer ${bv.buffer}`);
    const out = target.subarray(bv.byteOffset ?? 0, (bv.byteOffset ?? 0) + bv.byteLength);
    const srcBuf = decoded[mo.buffer ?? 0] ?? bin;
    const srcStart = mo.byteOffset ?? 0;
    const src = srcBuf.subarray(srcStart, srcStart + (mo.byteLength ?? 0));
    opts.meshopt.decodeGltfBuffer(out, mo.count ?? 0, mo.byteStride ?? 1, src, mo.mode, mo.filter);
  }

  const resolvedViews: ResolvedView[] = (json.bufferViews ?? []).map((bv) => ({
    bytes: decoded[bv.buffer].subarray(bv.byteOffset ?? 0, (bv.byteOffset ?? 0) + bv.byteLength),
    byteStride: bv.byteStride,
  }));
  const read = makeAccessorReader((i) => resolvedViews[i]);
  // images: only from uncompressed views (slice out of the physical buffer)
  return buildDocument(json, read, bin);
}

export function quatToMat(t: ArrayLike<number>, q: ArrayLike<number>, s: ArrayLike<number>): Float32Array {
  return quatToMatRaw(t, q, s);
}
