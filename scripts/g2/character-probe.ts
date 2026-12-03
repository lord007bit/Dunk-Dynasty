/**
 * G2 character probe: loads a rigged GLB character via the engine, renders it GPU-skinned
 * through the real Renderer pipeline, exposes hooks for screenshots/readbacks.
 * Usage: ?model=/assets/models/ual-mannequin.glb&clip=Idle_Loop
 */
import {
  Scene, Renderer, Camera, DirectionalLight, Stats, Logger,
  parseGlb, Animator, glbPrimitiveGeometry, glbMaterialParams,
  makePlane,
} from '@dd/engine';

interface Probe {
  ready: boolean;
  error: string | null;
  stats: () => unknown;
  play: (clip: string, restart?: boolean) => boolean;
  setPoseTime: (t: number) => void;
  readback: (w?: number, h?: number) => Promise<unknown>;
  dumpSkin: () => Promise<unknown>;
  clips: string[];
  clipName: string;
  skinInfo: unknown;
  evalError: string | null;
}

const params = new URLSearchParams(location.search);
const modelUrl = params.get('model') ?? '/assets/models/ual-mannequin.glb';
const clipName = params.get('clip') ?? 'Idle_Loop';

const canvas = document.getElementById('c') as HTMLCanvasElement;
canvas.width = 960; canvas.height = 720;

const stats = new Stats();
const logger = new Logger();
const scene = new Scene();
const camera = new Camera();
const light = new DirectionalLight();

const probe: Probe = {
  ready: false, error: null, stats: () => stats.snapshot(), play: () => false,
  setPoseTime: () => {}, readback: async () => null, dumpSkin: async () => null, clips: [], clipName, skinInfo: null, evalError: null,
};
(window as unknown as { __probe: Probe }).__probe = probe;

async function boot(): Promise<void> {
  const renderer = await Renderer.create(canvas, { scene, camera, light, stats, logger });
  logger.info('adapter', renderer.deviceLabel);

  const res = await fetch(modelUrl);
  if (!res.ok) throw new Error(`model fetch ${res.status}`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  const doc = parseGlb(bytes);

  // character scale: normalize to ~1.8 m tall, feet on ground
  const rawH = Math.max(0.001, doc.boundsMax[1] - doc.boundsMin[1]);
  const scale = Math.min(4, 1.8 / rawH);
  const cx = (doc.boundsMin[0] + doc.boundsMax[0]) / 2;
  const cz = (doc.boundsMin[2] + doc.boundsMax[2]) / 2;

  // ground (shadow + scale reference)
  const groundGeo = makePlane(12, 12, 6);
  const groundMat = renderer.materials.fromParams('ground', { baseColor: [0.45, 0.47, 0.5, 1], roughness: 0.9, uvScale: 4 });
  const groundMesh = renderer.createMesh('ground', groundGeo);
  const groundNode = scene.node('ground');
  groundNode.setLocal(new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]));
  scene.add({ node: groundNode, mesh: groundMesh, material: groundMat, castShadow: false });
  renderer.attachMaterial(groundMat);

  // character: one renderable per primitive, placement node carries scene transform
  const placement = scene.node('character');
  placement.setLocal(new Float32Array([
    scale, 0, 0, 0,
    0, scale, 0, 0,
    0, 0, scale, 0,
    -cx * scale, -doc.boundsMin[1] * scale, -cz * scale, 1,
  ]));

  const sceneRenderables = scene.renderables;
  let lastPacked: Uint32Array<ArrayBuffer> | null = null;
  const animator = new Animator(doc);
  probe.clips = doc.clips.map((c) => c.name);
  const played = animator.play(clipName, true) || animator.play(probe.clips[0], true);

  let skinShared: { buffer: GPUBuffer; data: Float32Array<ArrayBuffer>; dirty: boolean } | null = null;
  let primCount = 0;
  const mesh0 = doc.meshes[0];
  const primFilter = params.get('prim');
  for (let pi = 0; pi < mesh0.primitives.length; pi++) {
    if (primFilter !== null && Number(primFilter) !== pi) continue;
    const prim = mesh0.primitives[pi];
    const { geom, skinPacked: packedRaw } = glbPrimitiveGeometry(prim);
    let skinPacked = packedRaw;
    const matDef = doc.materials[prim.materialIndex];
    const matParams = glbMaterialParams(matDef, {
      baseColor: [0.85, 0.55, 0.35, 1], // untextured fallback: warm practice-jersey tone
      roughness: 0.65, metallic: 0.05,
    });
    const mat = renderer.materials.fromParams(`char-prim${pi}`, matParams);
    if (skinPacked && params.get('constskin') === '1') {
      // constant skin input: every vertex = joint K, weight (1,0,0,0) → probes storage indexing + input path
      const nV = geom.vertices.length / 8;
      const k = Number(params.get('constjoint') ?? '0');
      const c = new Uint32Array(nV * 8);
      for (let v = 0; v < nV; v++) { c[v * 8 + 0] = k; c[v * 8 + 4] = 0x3f800000; } // weights.x = 1.0f bits
      skinPacked = c;
    }
    lastPacked = skinPacked ?? null;
    const mesh = skinPacked
      ? renderer.meshes.createSkinned(`char${pi}`, geom.vertices as unknown as Float32Array<ArrayBuffer>, geom.indices as unknown as Uint32Array<ArrayBuffer>, skinPacked)
      : renderer.createMesh(`char${pi}`, geom);
    renderer.attachMaterial(mat);
    const node = scene.node(`char-mesh${pi}`, placement);
    const forceRigid = params.get('rigid') === '1';
    if (skinPacked && animator.jointMatrices && !forceRigid) {
      if (!skinShared) {
        skinShared = {
          buffer: renderer.device.createBuffer({
            size: animator.jointMatrices.byteLength,
            usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC,
            label: 'joints',
          }),
          data: animator.jointMatrices as unknown as Float32Array<ArrayBuffer>,
          dirty: true,
        };
      }
      scene.add({ node, mesh, material: mat, castShadow: true, skinBinding: skinShared });
    } else {
      scene.add({ node, mesh, material: mat, castShadow: true });
    }
    primCount++;
  }
  probe.skinInfo = {
    joints: doc.skins[0]?.joints.length ?? 0,
    played,
    duration: animator.duration,
    clipDuration: doc.clips.find((c) => c.name === clipName)?.duration ?? 0,
    skinnedPrims: primCount,
    scale,
  };

  // evaluate the requested pose (static frames for screenshots; loops run below)
  animator.evaluate(0);
  {
    const jm = animator.jointMatrices!;
    const pose = params.get('pose');
    for (let j = 0; j < jm.length; j += 16) {
      if (pose === 'identity') { jm[j] = 1; jm[j+5] = 1; jm[j+10] = 1; jm[j+15] = 1; }
      else if (pose === 'up3') { jm[j] = 1; jm[j+5] = 1; jm[j+10] = 1; jm[j+15] = 1; jm[j+13] = 3; } // all joints: translate +3m
    }
  }
  void renderer.resize(canvas.width, canvas.height);

  camera.autoOrbit = false;
  camera.mode = 'orbit';
  camera.azimuth = Number(params.get('az') ?? NaN) * Math.PI / 180 || Math.PI * 0.35;
  camera.elevation = Number(params.get('el') ?? NaN) || 0.12;
  camera.radius = Number(params.get('r') ?? NaN) || 4.2;
  camera.setTarget(Number(params.get('ty') ?? NaN) || 0.95, 0, 0);
  camera.setTarget(camera.getTarget()[0], Number(params.get('ty') ?? NaN) || 0.95, camera.getTarget()[2]);

  // render a fixed number of frames, then park (Playwright drives poses via hooks)
  let frames = 0;
  let playing = false;
  probe.play = (clip: string, restart = true) => {
    const ok = animator.play(clip, restart);
    if (ok) { playing = true; probe.clipName = clip; }
    return ok;
  };
  probe.setPoseTime = (t: number) => { playing = false; animator.evaluate(t); };
  probe.readback = (w = 320, h = 240) => renderer.readback(w, h);
  // dump the joint-matrix STORAGE buffer from GPU memory and diff against CPU jointMatrices
  probe.dumpSkin = () => {
    const dev = renderer.device;
    if (!skinShared) return { error: 'no joint buffer' };
    const size = skinShared.buffer.size;
    const staging = dev.createBuffer({ size, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    const enc = dev.createCommandEncoder();
    enc.copyBufferToBuffer(skinShared.buffer, 0, staging, 0, size);
    dev.queue.submit([enc.finish()]);
    return staging.mapAsync(GPUMapMode.READ).then(() => {
      const gpu = new Float32Array(staging.getMappedRange().slice(0));
      staging.unmap(); staging.destroy();
      const cpu = animator.jointMatrices!;
      let mism = 0; const diffs: Array<[number, number, number]> = [];
      for (let i = 0; i < Math.min(gpu.length, cpu.length); i++) {
        if (Math.abs(gpu[i] - cpu[i]) > 1e-5) { mism++; if (diffs.length < 8) diffs.push([i, +cpu[i].toFixed(3), +gpu[i].toFixed(3)]); }
      }
      // also report GPU matrix 63 fully
      const m63 = Array.from(gpu.slice(63 * 16, 63 * 16 + 16)).map((v) => +v.toFixed(3));
      return { sizeBytes: size, mismatches: mism, firstDiffs: diffs, gpuMatrix63: m63 };
    });
  };

  const tick = (dt: number) => {
    try {
      if (playing) { animator.update(dt); animator.evaluate(); }
      if (skinShared) skinShared.dirty = true;
      renderer.render(dt);
      frames++;
    } catch (e) {
      probe.evalError = String(e);
      logger.error('tick', String(e));
    }
    if (frames < 2000) requestAnimationFrame(() => tick(1 / 60));
  };
  requestAnimationFrame(() => tick(1 / 60));
  probe.ready = true;
  logger.info(`probe ready: ${modelUrl} clip=${clipName} played=${played} prims=${primCount}`);
  document.body.setAttribute('data-probe', probe.ready ? 'ok' : 'fail');
}

boot().catch((e) => {
  probe.error = String(e);
  logger.error('boot', String(e));
  document.body.setAttribute('data-probe', 'error');
});
