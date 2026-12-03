/** WGSL shader sources: PBR forward (+ GPU-skinned variants), shadow depth, debug lines. */

export const WGSL_COMMON = /* wgsl */`
struct Camera { viewProj: mat4x4f, camPos: vec4f };
struct Light  { viewProj: mat4x4f, dir: vec4f, color: vec4f, sky: vec4f, ground: vec4f };
struct Obj    { model: mat4x4f };
struct Mat    { baseColor: vec4f, params: vec4f, emissive: vec4f, maps: vec4f }; // params: x=hasTex y=metallic z=roughness w=uvScale; maps: x=hasNormal y=normalScale z=hasRough w=0
`;

/** Shared fragment body (used by rigid + skinned PBR modules). */
const WGSL_FS_PBR = /* wgsl */`
fn shadowFactor(sp: vec4f) -> f32 {
  // textureSampleCompare requires uniform control flow: always run the 3x3 loop,
  // then mask out out-of-frustum fragments (select is allowed anywhere).
  let tx = 1.0 / 2048.0;
  var s = 0.0;
  for (var dy: f32 = -1.0; dy <= 1.0; dy += 1.0) {
    for (var dx: f32 = -1.0; dx <= 1.0; dx += 1.0) {
      s += textureSampleCompare(shadowMap, shadowSamp, sp.xy + vec2f(dx, dy) * tx, sp.z - 0.0025);
    }
  }
  let outside = sp.z <= 0.0 || sp.z >= 1.0 || sp.x <= 0.0 || sp.x >= 1.0 || sp.y <= 0.0 || sp.y >= 1.0;
  return select(s / 9.0, 1.0, outside);
}

// tangent frame from screen-space derivatives (cotangent-frame method; no vertex tangents needed)
fn tbnFromDerivatives(p: vec3f, n: vec3f, uv: vec2f) -> mat3x3f {
  let dp1 = dpdx(p);
  let dp2 = dpdy(p);
  let duv1 = dpdx(uv);
  let duv2 = dpdy(uv);
  let dp1perp = cross(dp2, n);
  let dp2perp = cross(n, dp1);
  let t = dp2perp * duv1.x + dp1perp * duv2.x;
  let b = dp2perp * duv1.y + dp1perp * duv2.y;
  let invmax = select(1.0 / max(length(t), length(b)), 1.0, max(length(t), length(b)) < 1e-8);
  return mat3x3f(normalize(t * invmax), normalize(b * invmax), n);
}

@fragment fn fs(in: VSOut) -> @location(0) vec4f {
  var N = normalize(in.normal);
  // normal mapping (tangent space, via derivative TBN)
  if (uMat.maps.x > 0.5) {
    let tn = textureSample(normalTex, baseSamp, in.uv).rgb * 2.0 - vec3f(1.0);
    let tbn = tbnFromDerivatives(in.worldPos, N, in.uv);
    N = normalize(tbn * vec3f(tn.xy * uMat.maps.y, tn.z));
  }
  let V = normalize(uCam.camPos.xyz - in.worldPos);
  let L = normalize(-uLight.dir.xyz);
  let ndl = max(dot(N, L), 0.0);
  let H = normalize(L + V);
  let metallic = uMat.params.y;
  var rough = max(uMat.params.z, 0.05);
  if (uMat.maps.z > 0.5) {
    rough = clamp(textureSample(roughTex, baseSamp, in.uv).r, 0.05, 1.0);
  }
  let shin = mix(8.0, 512.0, pow(1.0 - rough, 2.0));
  let spec = pow(max(dot(N, H), 0.0), shin) * mix(0.04, 1.0, metallic);
  let texCol = textureSample(baseTex, baseSamp, in.uv).rgb;
  let base = mix(uMat.baseColor.rgb, texCol, uMat.params.x) * (1.0 - metallic * 0.7);
  let amb = mix(uLight.ground.rgb, uLight.sky.rgb, N.y * 0.5 + 0.5) * uLight.sky.a;
  let direct = (ndl * base + spec * mix(vec3f(1.0), base, metallic)) * uLight.color.rgb * uLight.dir.w;
  var color = direct * shadowFactor(in.shadowPos) + amb * base + uMat.emissive.rgb;
  color = color / (color + vec3f(1.0));            // tonemap (reinhard)
  color = pow(color, vec3f(1.0 / 2.2));            // gamma
  return vec4f(color, 1.0);
}
`;

/** Shared vertex tail: world transform, shadow UV remap (identical for rigid + skinned). */
const WGSL_VS_TAIL = /* wgsl */`
  out.pos = uCam.viewProj * world;
  out.worldPos = world.xyz;
  // uniform-scale assumption (documented): normal transform via model's rotation part
  out.normal = (uObj.model * vec4f(skNormal, 0.0)).xyz;
  out.uv = inUv * uMat.params.w;
  let sp = uLight.viewProj * world;
  // ortho light (w=1): NDC xy [-1,1] → texture uv [0,1]; z already 0..1 via Z01 projection
  out.shadowPos = vec4f(sp.xy * vec2f(0.5) + vec2f(0.5), sp.z, sp.w);
  return out;
}
`;

export const WGSL_PBR = /* wgsl */`
${WGSL_COMMON}
@group(0) @binding(0) var<uniform> uCam: Camera;
@group(0) @binding(1) var<uniform> uLight: Light;
@group(0) @binding(2) var shadowMap: texture_depth_2d;
@group(0) @binding(3) var shadowSamp: sampler_comparison;

@group(1) @binding(0) var<uniform> uObj: Obj;
@group(1) @binding(1) var baseTex: texture_2d<f32>;
@group(1) @binding(2) var baseSamp: sampler;
@group(1) @binding(3) var<uniform> uMat: Mat;
@group(1) @binding(5) var normalTex: texture_2d<f32>;
@group(1) @binding(6) var roughTex: texture_2d<f32>;

struct VSOut {
  @builtin(position) pos: vec4f,
  @location(0) worldPos: vec3f,
  @location(1) normal: vec3f,
  @location(2) uv: vec2f,
  @location(3) shadowPos: vec4f,
};

@vertex fn vs(@location(0) inPos: vec3f, @location(1) inNormal: vec3f, @location(2) inUv: vec2f) -> VSOut {
  var out: VSOut;
  let skNormal = inNormal;
  let world = uObj.model * vec4f(inPos, 1.0);
  ${WGSL_VS_TAIL}
${WGSL_FS_PBR}
`;

/** GPU-skinned PBR: joint matrices (mesh-local, from Animator) as read-only storage in vertex stage. */
export const WGSL_PBR_SKINNED = /* wgsl */`
${WGSL_COMMON}
@group(0) @binding(0) var<uniform> uCam: Camera;
@group(0) @binding(1) var<uniform> uLight: Light;
@group(0) @binding(2) var shadowMap: texture_depth_2d;
@group(0) @binding(3) var shadowSamp: sampler_comparison;

@group(1) @binding(0) var<uniform> uObj: Obj;
@group(1) @binding(1) var baseTex: texture_2d<f32>;
@group(1) @binding(2) var baseSamp: sampler;
@group(1) @binding(3) var<uniform> uMat: Mat;
@group(1) @binding(4) var<storage, read> uJoints: array<mat4x4f>;
@group(1) @binding(5) var normalTex: texture_2d<f32>;
@group(1) @binding(6) var roughTex: texture_2d<f32>;

struct VSOut {
  @builtin(position) pos: vec4f,
  @location(0) worldPos: vec3f,
  @location(1) normal: vec3f,
  @location(2) uv: vec2f,
  @location(3) shadowPos: vec4f,
};

@vertex fn vs(
  @location(0) inPos: vec3f,
  @location(1) inNormal: vec3f,
  @location(2) inUv: vec2f,
  @location(3) inJoints: vec4u,
  @location(4) inWeights: vec4f,
) -> VSOut {
  var out: VSOut;
  // linear blend skinning: J = Σ wᵢ · jointMatrix[jᵢ]
  let J = uJoints[inJoints.x] * inWeights.x
        + uJoints[inJoints.y] * inWeights.y
        + uJoints[inJoints.z] * inWeights.z
        + uJoints[inJoints.w] * inWeights.w;
  let skPos = (J * vec4f(inPos, 1.0)).xyz;
  let skNormal = (J * vec4f(inNormal, 0.0)).xyz; // skin matrices treated as rigid (documented)
  let world = uObj.model * vec4f(skPos, 1.0);
  ${WGSL_VS_TAIL}
${WGSL_FS_PBR}
`;

export const WGSL_SHADOW = /* wgsl */`
${WGSL_COMMON}
@group(0) @binding(0) var<uniform> uLight: Light;
@group(1) @binding(0) var<uniform> uObj: Obj;

struct VSOut { @builtin(position) pos: vec4f };

@vertex fn vs(@location(0) inPos: vec3f) -> VSOut {
  var out: VSOut;
  out.pos = uLight.viewProj * (uObj.model * vec4f(inPos, 1.0));
  return out;
}

@fragment fn fs(_in: VSOut) -> @location(0) vec4f { return vec4f(0.0); }
`;

/** GPU-skinned shadow depth pass (characters cast shadows). */
export const WGSL_SHADOW_SKINNED = /* wgsl */`
${WGSL_COMMON}
@group(0) @binding(0) var<uniform> uLight: Light;
@group(1) @binding(0) var<uniform> uObj: Obj;
@group(1) @binding(1) var<storage, read> uJoints: array<mat4x4f>;

struct VSOut { @builtin(position) pos: vec4f };

@vertex fn vs(
  @location(0) inPos: vec3f,
  @location(1) inJoints: vec4u,
  @location(2) inWeights: vec4f,
) -> VSOut {
  var out: VSOut;
  let J = uJoints[inJoints.x] * inWeights.x
        + uJoints[inJoints.y] * inWeights.y
        + uJoints[inJoints.z] * inWeights.z
        + uJoints[inJoints.w] * inWeights.w;
  out.pos = uLight.viewProj * (uObj.model * (J * vec4f(inPos, 1.0)));
  return out;
}

@fragment fn fs(_in: VSOut) -> @location(0) vec4f { return vec4f(0.0); }
`;

export const WGSL_DEBUG = /* wgsl */`
${WGSL_COMMON}
@group(0) @binding(0) var<uniform> uCam: Camera;

struct VSOut { @builtin(position) pos: vec4f, @location(0) col: vec3f };

@vertex fn vs(@location(0) inPos: vec3f, @location(1) inCol: vec3f) -> VSOut {
  var out: VSOut;
  out.pos = uCam.viewProj * vec4f(inPos, 1.0);
  out.col = inCol;
  return out;
}

@fragment fn fs(in: VSOut) -> @location(0) vec4f { return vec4f(in.col, 1.0); }
`;
