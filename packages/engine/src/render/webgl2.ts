/**
 * WebGL2/OpenGL ES 3 fallback renderer. It intentionally keeps a smaller feature set than
 * WebGPU (forward PBR-lite, no shadow map/MSAA pipeline variants), but uses the same scene,
 * mesh layout, material parameters, transforms and retained GLB pixels. Context restoration
 * rebuilds all GL objects from retained CPU-side mesh/material data.
 */

import { m4, m4Invert, m4Mul, m4PerspectiveGL, Mat4 } from '../math';
import type { GeometryData } from '../assets/procedural';
import type { Logger } from '../core/log';
import type { Stats } from '../core/stats';
import { Camera } from './camera';
import { DirectionalLight } from './light';
import { RenderBackend } from './backend';
import { MAX_RENDERABLE_OBJECTS, boundedRenderableCount } from './capacity';
import { DebugDraw } from './debug';
import { MaterialFactoryLike, MaterialInstance, WebGLMaterialFactory } from './material';
import { MeshHandle, Scene, SkinBinding } from './scene';

const VERTEX_STRIDE_BYTES = 8 * Float32Array.BYTES_PER_ELEMENT;
const DEBUG_STRIDE_BYTES = 6 * Float32Array.BYTES_PER_ELEMENT;

interface MeshRecord {
  vao: WebGLVertexArrayObject | null;
  vertexBuffer: WebGLBuffer | null;
  indexBuffer: WebGLBuffer | null;
  readonly vertices: Float32Array<ArrayBuffer>;
  readonly indices: Uint32Array<ArrayBuffer>;
  skinPacked: Uint32Array<ArrayBuffer> | null;
  skinnedVertices: Float32Array<ArrayBuffer> | null;
  readonly vertexCount: number;
  readonly indexCount: number;
}

interface MaterialTextures {
  base: WebGLTexture;
  normal: WebGLTexture;
  roughness: WebGLTexture;
}

export interface WebGL2RendererOptions {
  scene: Scene;
  camera: Camera;
  light: DirectionalLight;
  stats?: Stats;
  logger?: Logger;
}

const VERTEX_SHADER = `#version 300 es
precision highp float;
in vec3 aPosition;
in vec3 aNormal;
in vec2 aUv;
uniform mat4 uViewProj;
uniform mat4 uModel;
uniform mat3 uNormalMatrix;
uniform float uUvScale;
out vec3 vWorldPos;
out vec3 vNormal;
out vec2 vUv;
void main() {
  vec4 world = uModel * vec4(aPosition, 1.0);
  gl_Position = uViewProj * world;
  vWorldPos = world.xyz;
  vNormal = normalize(uNormalMatrix * aNormal);
  vUv = aUv * uUvScale;
}`;

const FRAGMENT_SHADER = `#version 300 es
precision highp float;
in vec3 vWorldPos;
in vec3 vNormal;
in vec2 vUv;
uniform vec4 uBaseColor;
uniform vec3 uEmissive;
uniform float uHasTexture;
uniform float uMetallic;
uniform float uRoughness;
uniform float uHasNormalMap;
uniform float uNormalScale;
uniform float uHasRoughnessMap;
uniform vec3 uCameraPosition;
uniform vec3 uLightDirection;
uniform vec3 uLightColor;
uniform float uLightIntensity;
uniform vec3 uSkyColor;
uniform vec3 uGroundColor;
uniform float uAmbientIntensity;
uniform sampler2D uBaseTexture;
uniform sampler2D uNormalTexture;
uniform sampler2D uRoughnessTexture;
out vec4 outColor;
vec3 mappedNormal(vec3 baseNormal) {
  vec3 dp1 = dFdx(vWorldPos);
  vec3 dp2 = dFdy(vWorldPos);
  vec2 duv1 = dFdx(vUv);
  vec2 duv2 = dFdy(vUv);
  vec3 dp1perp = cross(dp2, baseNormal);
  vec3 dp2perp = cross(baseNormal, dp1);
  vec3 tangent = dp2perp * duv1.x + dp1perp * duv2.x;
  vec3 bitangent = dp2perp * duv1.y + dp1perp * duv2.y;
  float invMax = 1.0 / max(max(length(tangent), length(bitangent)), 1e-8);
  mat3 tbn = mat3(tangent * invMax, bitangent * invMax, baseNormal);
  vec3 tangentNormal = texture(uNormalTexture, vUv).xyz * 2.0 - 1.0;
  tangentNormal.xy *= uNormalScale;
  return normalize(tbn * tangentNormal);
}
void main() {
  vec3 N = normalize(vNormal);
  if (uHasNormalMap > 0.5) N = mappedNormal(N);
  vec3 V = normalize(uCameraPosition - vWorldPos);
  vec3 L = normalize(-uLightDirection);
  float ndl = max(dot(N, L), 0.0);
  vec3 H = normalize(L + V);
  float rough = max(uRoughness, 0.05);
  if (uHasRoughnessMap > 0.5) rough = clamp(texture(uRoughnessTexture, vUv).r, 0.05, 1.0);
  float shininess = mix(8.0, 512.0, pow(1.0 - rough, 2.0));
  float specular = pow(max(dot(N, H), 0.0), shininess) * mix(0.04, 1.0, uMetallic);
  vec3 texColor = texture(uBaseTexture, vUv).rgb;
  vec3 base = mix(uBaseColor.rgb, texColor, uHasTexture) * (1.0 - uMetallic * 0.7);
  vec3 ambient = mix(uGroundColor, uSkyColor, N.y * 0.5 + 0.5) * uAmbientIntensity;
  vec3 direct = (ndl * base + specular * mix(vec3(1.0), base, uMetallic)) * uLightColor * uLightIntensity;
  vec3 color = direct + ambient * base + uEmissive;
  color = color / (color + vec3(1.0));
  color = pow(max(color, vec3(0.0)), vec3(1.0 / 2.2));
  outColor = vec4(color, 1.0);
}`;

const DEBUG_VERTEX_SHADER = `#version 300 es
precision highp float;
in vec3 aPosition;
in vec3 aColor;
uniform mat4 uViewProj;
out vec3 vColor;
void main() { gl_Position = uViewProj * vec4(aPosition, 1.0); vColor = aColor; }`;

const DEBUG_FRAGMENT_SHADER = `#version 300 es
precision highp float;
in vec3 vColor;
out vec4 outColor;
void main() { outColor = vec4(vColor, 1.0); }`;

function compileShader(gl: WebGL2RenderingContext, type: GLenum, source: string, label: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error(`WebGL2 could not allocate ${label} shader`);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const detail = gl.getShaderInfoLog(shader) ?? 'unknown compile error';
    gl.deleteShader(shader);
    throw new Error(`${label} shader compile failed: ${detail}`);
  }
  return shader;
}

function linkProgram(
  gl: WebGL2RenderingContext,
  vertex: string,
  fragment: string,
  label: string,
  attributes: ReadonlyArray<readonly [string, number]> = [['aPosition', 0], ['aNormal', 1], ['aUv', 2]],
): WebGLProgram {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vertex, `${label} vertex`);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fragment, `${label} fragment`);
  const program = gl.createProgram();
  if (!program) {
    gl.deleteShader(vs); gl.deleteShader(fs);
    throw new Error(`WebGL2 could not allocate ${label} program`);
  }
  gl.attachShader(program, vs); gl.attachShader(program, fs);
  for (const [name, location] of attributes) gl.bindAttribLocation(program, location, name);
  gl.linkProgram(program);
  gl.deleteShader(vs); gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const detail = gl.getProgramInfoLog(program) ?? 'unknown link error';
    gl.deleteProgram(program);
    throw new Error(`${label} program link failed: ${detail}`);
  }
  return program;
}

function requiredUniform(gl: WebGL2RenderingContext, program: WebGLProgram, name: string): WebGLUniformLocation {
  const location = gl.getUniformLocation(program, name);
  if (!location) throw new Error(`WebGL2 program is missing required uniform ${name}`);
  return location;
}

function inverseTranspose3(out: Float32Array<ArrayBuffer>, model: Mat4, inverse: Mat4): void {
  // m4Invert returns a column-major inverse. Transpose its upper-left 3×3 for normals.
  const det = model[0] * (model[5] * model[10] - model[9] * model[6])
    - model[4] * (model[1] * model[10] - model[9] * model[2])
    + model[8] * (model[1] * model[6] - model[5] * model[2]);
  if (Math.abs(det) < 1e-8) {
    out[0] = 1; out[1] = 0; out[2] = 0;
    out[3] = 0; out[4] = 1; out[5] = 0;
    out[6] = 0; out[7] = 0; out[8] = 1;
    return;
  }
  // Invert a 4×4 affine model through the shared math routine, then take transpose.
  m4Invert(inverse, model);
  out[0] = inverse[0]; out[1] = inverse[4]; out[2] = inverse[8];
  out[3] = inverse[1]; out[4] = inverse[5]; out[5] = inverse[9];
  out[6] = inverse[2]; out[7] = inverse[6]; out[8] = inverse[10];
}

/** WebGL2 renderer sharing the existing CPU scene/material/mesh model. */
export class WebGL2Renderer implements RenderBackend {
  readonly materials: MaterialFactoryLike;
  readonly debug: DebugDraw;
  readonly deviceLost = null;
  private readonly gl: WebGL2RenderingContext;
  private readonly scene: Scene;
  private readonly camera: Camera;
  private readonly light: DirectionalLight;
  private readonly stats?: Stats;
  private readonly logger?: Logger;
  private readonly meshes = new Map<MeshHandle, MeshRecord>();
  private readonly materialTextures = new Map<MaterialInstance, MaterialTextures>();
  private readonly viewProj = m4();
  private readonly glProjection = m4();
  private readonly inverseModel = m4();
  private readonly normalMatrix = new Float32Array(9);
  private readonly scratchLightDirection = new Float32Array(3);
  private debugVertexBuffer: WebGLBuffer;
  private debugVao: WebGLVertexArrayObject;
  private readonly listeners: Array<() => void> = [];
  private program: WebGLProgram;
  private debugProgram: WebGLProgram;
  private width = 0;
  private height = 0;
  private objectCountValue = 0;
  private destroyed = false;
  private contextLost = false;
  private warnedCapacity = false;

  private constructor(private canvas: HTMLCanvasElement, gl: WebGL2RenderingContext, opts: WebGL2RendererOptions) {
    this.gl = gl;
    this.scene = opts.scene;
    this.camera = opts.camera;
    this.light = opts.light;
    this.stats = opts.stats;
    this.logger = opts.logger;
    this.materials = new WebGLMaterialFactory();
    this.debug = new DebugDraw(null);
    this.program = linkProgram(gl, VERTEX_SHADER, FRAGMENT_SHADER, 'fallback-pbr');
    this.debugProgram = linkProgram(gl, DEBUG_VERTEX_SHADER, DEBUG_FRAGMENT_SHADER, 'fallback-debug', [['aPosition', 0], ['aColor', 1]]);
    const debugVertexBuffer = gl.createBuffer();
    const debugVao = gl.createVertexArray();
    if (!debugVertexBuffer || !debugVao) throw new Error('WebGL2 could not allocate debug buffers');
    this.debugVertexBuffer = debugVertexBuffer;
    this.debugVao = debugVao;
    gl.bindVertexArray(debugVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, debugVertexBuffer);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, DEBUG_STRIDE_BYTES, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, DEBUG_STRIDE_BYTES, 12);
    gl.bindVertexArray(null);
    this.configureState();
    this.installContextLifecycle();
    if (this.stats) this.stats.pipelines = 2;
  }

  static create(canvas: HTMLCanvasElement, opts: WebGL2RendererOptions): WebGL2Renderer {
    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: true,
      depth: true,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: true,
    });
    if (!gl) throw new Error('WebGL2 context unavailable (OpenGL ES 3 fallback not supported)');
    return new WebGL2Renderer(canvas, gl, opts);
  }

  get deviceLabel(): string {
    const version = String(this.gl.getParameter(this.gl.VERSION) ?? 'WebGL 2');
    const renderer = String(this.gl.getParameter(this.gl.RENDERER) ?? 'OpenGL ES 3');
    return `${version} · ${renderer}`;
  }
  get objectCount(): number { return this.objectCountValue; }
  get isDestroyed(): boolean { return this.destroyed; }

  private configureState(): void {
    const gl = this.gl;
    gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LESS); gl.depthMask(true);
    gl.enable(gl.CULL_FACE); gl.cullFace(gl.BACK); gl.frontFace(gl.CCW);
    gl.disable(gl.BLEND);
    gl.clearColor(0.043, 0.049, 0.062, 1);
  }

  private installContextLifecycle(): void {
    const onLost = (event: Event) => {
      event.preventDefault();
      this.contextLost = true;
      this.logger?.warn('WebGL2 context lost; waiting for browser restoration');
    };
    const onRestored = () => {
      try {
        this.rebuildContextResources();
        this.contextLost = false;
        this.logger?.info('WebGL2 context restored; GPU resources recreated');
      } catch (error) {
        this.contextLost = true;
        this.logger?.error('WebGL2 context restore failed', String((error as Error).message ?? error));
      }
    };
    this.canvas.addEventListener('webglcontextlost', onLost);
    this.canvas.addEventListener('webglcontextrestored', onRestored);
    this.listeners.push(() => this.canvas.removeEventListener('webglcontextlost', onLost));
    this.listeners.push(() => this.canvas.removeEventListener('webglcontextrestored', onRestored));
  }

  private rebuildContextResources(): void {
    const gl = this.gl;
    this.program = linkProgram(gl, VERTEX_SHADER, FRAGMENT_SHADER, 'fallback-pbr');
    this.debugProgram = linkProgram(gl, DEBUG_VERTEX_SHADER, DEBUG_FRAGMENT_SHADER, 'fallback-debug', [['aPosition', 0], ['aColor', 1]]);
    const debugBuffer = gl.createBuffer();
    const debugVao = gl.createVertexArray();
    if (!debugBuffer || !debugVao) throw new Error('WebGL2 could not recreate debug buffers');
    // Context restoration invalidates the old handles; replace them with new context objects.
    this.debugVertexBuffer = debugBuffer;
    this.debugVao = debugVao;
    gl.bindVertexArray(debugVao); gl.bindBuffer(gl.ARRAY_BUFFER, debugBuffer);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, DEBUG_STRIDE_BYTES, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, DEBUG_STRIDE_BYTES, 12);
    gl.bindVertexArray(null);
    this.materialTextures.clear();
    for (const record of this.meshes.values()) this.uploadMeshBuffers(record);
    this.configureState();
    if (this.width > 0 && this.height > 0) gl.viewport(0, 0, this.width, this.height);
  }

  attachMaterial(_material: MaterialInstance): void {
    if (this.destroyed) throw new Error('renderer has been destroyed');
    // Texture objects are created lazily on first draw; CPU source pixels stay available for restore.
  }

  createMesh(id: string, geometry: GeometryData): MeshHandle {
    if (this.destroyed) throw new Error('renderer has been destroyed');
    if (this.contextLost) throw new Error('WebGL2 context is lost');
    const vertices = geometry.vertices.slice() as Float32Array<ArrayBuffer>;
    const indices = geometry.indices.slice() as Uint32Array<ArrayBuffer>;
    if (!vertices.length || vertices.length % 8 !== 0 || !indices.length) throw new Error(`invalid geometry for mesh ${id}`);
    const handle: MeshHandle = { id, vertexCount: vertices.length / 8, indexCount: indices.length };
    const record: MeshRecord = {
      vao: null, vertexBuffer: null, indexBuffer: null,
      vertices, indices, skinPacked: null, skinnedVertices: null,
      vertexCount: vertices.length / 8, indexCount: indices.length,
    };
    this.meshes.set(handle, record);
    try { this.uploadMeshBuffers(record); }
    catch (error) { this.meshes.delete(handle); this.deleteMeshBuffers(record); throw error; }
    return handle;
  }

  /** Optional skinned-mesh entry point; joint transforms are applied on CPU for broad fallback support. */
  createSkinnedMesh(id: string, geometry: GeometryData, skinPacked: Uint32Array<ArrayBuffer>): MeshHandle {
    if (skinPacked.length !== geometry.vertices.length) throw new Error(`skin data size does not match mesh ${id}`);
    const handle = this.createMesh(id, geometry);
    const record = this.meshes.get(handle)!;
    const packed = skinPacked.slice() as Uint32Array<ArrayBuffer>;
    const skinnedVertices = new Float32Array(record.vertices.length) as Float32Array<ArrayBuffer>;
    record.skinPacked = packed;
    record.skinnedVertices = skinnedVertices;
    return handle;
  }

  createSkinBinding(data: Float32Array<ArrayBuffer>): SkinBinding {
    if (data.byteLength === 0 || data.byteLength % (16 * Float32Array.BYTES_PER_ELEMENT) !== 0) throw new RangeError('skin matrices must contain complete 4×4 joint matrices');
    return { data, dirty: true };
  }

  updateVertices(mesh: MeshHandle, vertices: Float32Array<ArrayBuffer>, byteOffset = 0): void {
    if (this.destroyed) throw new Error('renderer has been destroyed');
    if (!Number.isInteger(byteOffset) || byteOffset < 0 || byteOffset % Float32Array.BYTES_PER_ELEMENT !== 0) {
      throw new RangeError(`invalid vertex update offset for mesh ${mesh.id}`);
    }
    const record = this.meshes.get(mesh);
    if (!record) throw new Error(`unknown WebGL2 mesh ${mesh.id}`);
    if (byteOffset + vertices.byteLength > record.vertices.byteLength) throw new RangeError(`vertex update exceeds mesh ${mesh.id} buffer`);
    record.vertices.set(vertices, byteOffset / Float32Array.BYTES_PER_ELEMENT);
    if (!this.contextLost && !this.gl.isContextLost() && record.vertexBuffer) {
      this.gl.bindBuffer(this.gl.ARRAY_BUFFER, record.vertexBuffer);
      this.gl.bufferSubData(this.gl.ARRAY_BUFFER, byteOffset, vertices);
      this.gl.bindBuffer(this.gl.ARRAY_BUFFER, null);
    }
  }

  private uploadMeshBuffers(record: MeshRecord): void {
    const gl = this.gl;
    const vao = gl.createVertexArray();
    const vertexBuffer = gl.createBuffer();
    const indexBuffer = gl.createBuffer();
    if (!vao || !vertexBuffer || !indexBuffer) {
      if (vao) gl.deleteVertexArray(vao);
      if (vertexBuffer) gl.deleteBuffer(vertexBuffer);
      if (indexBuffer) gl.deleteBuffer(indexBuffer);
      throw new Error('WebGL2 could not allocate mesh buffers');
    }
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vertexBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, record.vertices, gl.DYNAMIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuffer);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, record.indices, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, VERTEX_STRIDE_BYTES, 0);
    gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 3, gl.FLOAT, false, VERTEX_STRIDE_BYTES, 12);
    gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 2, gl.FLOAT, false, VERTEX_STRIDE_BYTES, 24);
    gl.bindVertexArray(null);
    record.vao = vao; record.vertexBuffer = vertexBuffer; record.indexBuffer = indexBuffer;
  }

  private deleteMeshBuffers(record: MeshRecord): void {
    const gl = this.gl;
    if (record.vao) gl.deleteVertexArray(record.vao);
    if (record.vertexBuffer) gl.deleteBuffer(record.vertexBuffer);
    if (record.indexBuffer) gl.deleteBuffer(record.indexBuffer);
    record.vao = null; record.vertexBuffer = null; record.indexBuffer = null;
  }

  resize(width: number, height: number): void {
    if (this.destroyed) throw new Error('renderer has been destroyed');
    if (!Number.isFinite(width) || !Number.isFinite(height)) throw new RangeError('renderer size must be finite');
    this.width = Math.max(0, Math.floor(width));
    this.height = Math.max(0, Math.floor(height));
    if (!this.contextLost && !this.gl.isContextLost() && this.width > 0 && this.height > 0) this.gl.viewport(0, 0, this.width, this.height);
  }

  render(frameDt: number): number {
    if (this.destroyed || this.contextLost || this.width <= 0 || this.height <= 0) return 0;
    // WebGL reports loss before dispatching webglcontextlost; avoid issuing commands in that gap.
    if (this.gl.isContextLost()) { this.contextLost = true; return 0; }
    const start = performance.now();
    const gl = this.gl;
    this.camera.update(frameDt, this.width / this.height);
    m4PerspectiveGL(this.glProjection, this.camera.fovY, this.width / this.height, this.camera.near, this.camera.far);
    m4Mul(this.viewProj, this.glProjection, this.camera.view);
    this.scene.updateWorld();
    if (this.scene.renderables.length > MAX_RENDERABLE_OBJECTS && !this.warnedCapacity) {
      this.warnedCapacity = true;
      this.logger?.warn('WebGL2 renderer object capacity reached; excess renderables are skipped', { limit: MAX_RENDERABLE_OBJECTS, count: this.scene.renderables.length });
    }
    gl.viewport(0, 0, this.width, this.height);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.useProgram(this.program);
    this.setSharedUniforms();

    let draws = 0;
    let triangles = 0;
    const count = boundedRenderableCount(this.scene.renderables.length);
    for (let i = 0; i < count; i++) {
      const renderable = this.scene.renderables[i];
      const record = this.meshes.get(renderable.mesh);
      if (!record || !record.vao || !record.vertexBuffer) {
        this.logger?.warn('skipping renderable with no WebGL2 mesh buffers', renderable.mesh.id);
        continue;
      }
      if (record.skinPacked && record.skinnedVertices && renderable.skinBinding) {
        this.updateSkinnedMesh(record, renderable.skinBinding.data);
        renderable.skinBinding.dirty = false;
      }
      inverseTranspose3(this.normalMatrix, renderable.node.worldMatrix, this.inverseModel);
      const glProgram = this.program;
      gl.uniformMatrix4fv(requiredUniform(gl, glProgram, 'uModel'), false, renderable.node.worldMatrix);
      gl.uniformMatrix3fv(requiredUniform(gl, glProgram, 'uNormalMatrix'), false, this.normalMatrix);
      this.setMaterial(renderable.material);
      gl.bindVertexArray(record.vao);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, record.indexBuffer);
      gl.drawElements(gl.TRIANGLES, record.indexCount, gl.UNSIGNED_INT, 0);
      draws++; triangles += record.indexCount / 3;
    }

    if (this.debug.enabled && !this.debug.isEmpty) {
      gl.useProgram(this.debugProgram);
      gl.uniformMatrix4fv(requiredUniform(gl, this.debugProgram, 'uViewProj'), false, this.viewProj);
      gl.bindVertexArray(this.debugVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.debugVertexBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, this.debug.vertexData, gl.DYNAMIC_DRAW);
      gl.depthMask(false);
      gl.drawArrays(gl.LINES, 0, this.debug.vertexCount);
      gl.depthMask(true);
      draws++;
    }
    gl.bindVertexArray(null);
    this.objectCountValue = count;
    if (this.stats) {
      this.stats.renderMs = performance.now() - start;
      this.stats.draws = draws;
      this.stats.triangles = Math.round(triangles);
    }
    return draws;
  }

  private setSharedUniforms(): void {
    const gl = this.gl;
    const program = this.program;
    gl.uniformMatrix4fv(requiredUniform(gl, program, 'uViewProj'), false, this.viewProj);
    gl.uniform3f(requiredUniform(gl, program, 'uCameraPosition'), this.camera.position[0], this.camera.position[1], this.camera.position[2]);
    this.scratchLightDirection[0] = this.light.direction[0];
    this.scratchLightDirection[1] = this.light.direction[1];
    this.scratchLightDirection[2] = this.light.direction[2];
    const length = Math.hypot(...this.scratchLightDirection) || 1;
    gl.uniform3f(requiredUniform(gl, program, 'uLightDirection'), this.light.direction[0] / length, this.light.direction[1] / length, this.light.direction[2] / length);
    gl.uniform3f(requiredUniform(gl, program, 'uLightColor'), this.light.color[0], this.light.color[1], this.light.color[2]);
    gl.uniform1f(requiredUniform(gl, program, 'uLightIntensity'), this.light.intensity);
    gl.uniform3f(requiredUniform(gl, program, 'uSkyColor'), this.light.skyColor[0], this.light.skyColor[1], this.light.skyColor[2]);
    gl.uniform3f(requiredUniform(gl, program, 'uGroundColor'), this.light.groundColor[0], this.light.groundColor[1], this.light.groundColor[2]);
    gl.uniform1f(requiredUniform(gl, program, 'uAmbientIntensity'), this.light.ambientIntensity);
    gl.uniform1i(requiredUniform(gl, program, 'uBaseTexture'), 0);
    gl.uniform1i(requiredUniform(gl, program, 'uNormalTexture'), 1);
    gl.uniform1i(requiredUniform(gl, program, 'uRoughnessTexture'), 2);
  }

  private setMaterial(material: MaterialInstance): void {
    const gl = this.gl;
    const textures = this.getMaterialTextures(material);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, textures.base);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, textures.normal);
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, textures.roughness);
    gl.uniform4fv(requiredUniform(gl, this.program, 'uBaseColor'), material.params.baseColor);
    gl.uniform3fv(requiredUniform(gl, this.program, 'uEmissive'), material.params.emissive ?? [0, 0, 0]);
    gl.uniform1f(requiredUniform(gl, this.program, 'uHasTexture'), material.params.hasTexture ? 1 : 0);
    gl.uniform1f(requiredUniform(gl, this.program, 'uMetallic'), material.params.metallic);
    gl.uniform1f(requiredUniform(gl, this.program, 'uRoughness'), material.params.roughness);
    gl.uniform1f(requiredUniform(gl, this.program, 'uHasNormalMap'), material.params.hasNormalMap ? 1 : 0);
    gl.uniform1f(requiredUniform(gl, this.program, 'uNormalScale'), material.params.normalScale ?? 1);
    gl.uniform1f(requiredUniform(gl, this.program, 'uHasRoughnessMap'), material.params.hasRoughnessMap ? 1 : 0);
    gl.uniform1f(requiredUniform(gl, this.program, 'uUvScale'), material.params.uvScale);
  }

  private getMaterialTextures(material: MaterialInstance): MaterialTextures {
    const cached = this.materialTextures.get(material);
    if (cached) return cached;
    const textures: MaterialTextures = {
      base: this.createTexture(material.sourceImage, [255, 255, 255, 255], `${material.id}-base`),
      normal: this.createTexture(material.normalSourceImage, [128, 128, 255, 255], `${material.id}-normal`),
      roughness: this.createTexture(material.roughnessSourceImage, [204, 204, 204, 255], `${material.id}-roughness`),
    };
    this.materialTextures.set(material, textures);
    return textures;
  }

  private createTexture(source: ImageBitmap | ImageData | null, rgba: [number, number, number, number], label: string): WebGLTexture {
    const gl = this.gl;
    const texture = gl.createTexture();
    if (!texture) throw new Error(`WebGL2 could not allocate texture ${label}`);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 1);
    if (source) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(rgba));
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.bindTexture(gl.TEXTURE_2D, null);
    return texture;
  }

  private updateSkinnedMesh(record: MeshRecord, jointMatrices: Float32Array): void {
    if (!record.skinPacked || !record.skinnedVertices || !record.vertexBuffer) return;
    const packed = record.skinPacked;
    const weights = new Float32Array(packed.buffer, packed.byteOffset, packed.length);
    const out = record.skinnedVertices;
    const vertexCount = record.vertexCount;
    for (let v = 0; v < vertexCount; v++) {
      const base = v * 8;
      const px = record.vertices[base], py = record.vertices[base + 1], pz = record.vertices[base + 2];
      const nx = record.vertices[base + 3], ny = record.vertices[base + 4], nz = record.vertices[base + 5];
      let ox = 0, oy = 0, oz = 0, onx = 0, ony = 0, onz = 0, appliedWeight = 0;
      const skinBase = v * 8;
      for (let j = 0; j < 4; j++) {
        const weight = weights[skinBase + 4 + j];
        if (weight <= 0) continue;
        const matrix = packed[skinBase + j] * 16;
        if (matrix + 15 >= jointMatrices.length) continue;
        appliedWeight += weight;
        ox += weight * (jointMatrices[matrix] * px + jointMatrices[matrix + 4] * py + jointMatrices[matrix + 8] * pz + jointMatrices[matrix + 12]);
        oy += weight * (jointMatrices[matrix + 1] * px + jointMatrices[matrix + 5] * py + jointMatrices[matrix + 9] * pz + jointMatrices[matrix + 13]);
        oz += weight * (jointMatrices[matrix + 2] * px + jointMatrices[matrix + 6] * py + jointMatrices[matrix + 10] * pz + jointMatrices[matrix + 14]);
        onx += weight * (jointMatrices[matrix] * nx + jointMatrices[matrix + 4] * ny + jointMatrices[matrix + 8] * nz);
        ony += weight * (jointMatrices[matrix + 1] * nx + jointMatrices[matrix + 5] * ny + jointMatrices[matrix + 9] * nz);
        onz += weight * (jointMatrices[matrix + 2] * nx + jointMatrices[matrix + 6] * ny + jointMatrices[matrix + 10] * nz);
      }
      if (appliedWeight <= 1e-8) { ox = px; oy = py; oz = pz; onx = nx; ony = ny; onz = nz; }
      const normalLength = Math.hypot(onx, ony, onz) || 1;
      out[base] = ox; out[base + 1] = oy; out[base + 2] = oz;
      out[base + 3] = onx / normalLength; out[base + 4] = ony / normalLength; out[base + 5] = onz / normalLength;
      out[base + 6] = record.vertices[base + 6]; out[base + 7] = record.vertices[base + 7];
    }
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, record.vertexBuffer);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, out);
  }

  async readback(width = 320, height = 200): Promise<{ mean: number; sd: number; width: number; height: number }> {
    if (this.destroyed || this.contextLost || this.gl.isContextLost()) throw new Error('renderer is unavailable');
    if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) throw new RangeError('readback size must be positive integers');
    const oldWidth = this.canvas.width, oldHeight = this.canvas.height;
    try {
      this.canvas.width = width; this.canvas.height = height;
      this.resize(width, height);
      this.render(0);
      const pixels = new Uint8Array(width * height * 4);
      this.gl.finish();
      this.gl.readPixels(0, 0, width, height, this.gl.RGBA, this.gl.UNSIGNED_BYTE, pixels);
      let sum = 0, sum2 = 0;
      const count = width * height;
      for (let i = 0; i < count; i++) {
        const o = i * 4;
        const v = (pixels[o] + pixels[o + 1] + pixels[o + 2]) / 3;
        sum += v; sum2 += v * v;
      }
      const mean = sum / count;
      const sd = Math.sqrt(Math.max(0, sum2 / count - mean * mean));
      return { mean: +mean.toFixed(2), sd: +sd.toFixed(2), width, height };
    } finally {
      this.canvas.width = oldWidth; this.canvas.height = oldHeight;
      this.resize(oldWidth, oldHeight);
    }
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    for (const detach of this.listeners) detach();
    this.listeners.length = 0;
    if (!this.contextLost) {
      const gl = this.gl;
      for (const record of this.meshes.values()) this.deleteMeshBuffers(record);
      for (const textures of this.materialTextures.values()) {
        gl.deleteTexture(textures.base); gl.deleteTexture(textures.normal); gl.deleteTexture(textures.roughness);
      }
      gl.deleteBuffer(this.debugVertexBuffer); gl.deleteVertexArray(this.debugVao);
      gl.deleteProgram(this.program); gl.deleteProgram(this.debugProgram);
    }
    this.meshes.clear(); this.materialTextures.clear();
    this.materials.destroy(); this.debug.destroy();
  }
}
