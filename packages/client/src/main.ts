/** Dunk Dynasty client — Phase 1 boot: capability gate → renderer → test scene → diagnostics. */

import {
  ENGINE_VERSION, Stats, Logger, EngineLoop, Config, Scene, Camera, DirectionalLight,
  MAX_RENDERABLE_OBJECTS,
  detectCapabilities, DiagnosticsReporter, InputSystem, DEFAULT_ACTION_MAP, AudioSystem,
  Renderer, WebGL2Renderer, type RenderBackend, type MaterialFactoryLike,
  AssetStore, parseGlb, type GlbDocument, EventBus,
} from '@dd/engine';
import { Hud } from './hud';
import { NetDiagnostics } from './netdiagnostics';
import { buildScene, materialsFor, migrateSceneMeshesToWebGL } from './scene';

declare global {
  interface Window { __dd?: Record<string, unknown> }
}

declare const __DD_OFFLINE_BUILD__: boolean;
const OFFLINE_BUILD = typeof __DD_OFFLINE_BUILD__ !== 'undefined' && __DD_OFFLINE_BUILD__;

const logger = new Logger('info');
const stats = new Stats();
const events = new EventBus<{ test: string }>();
const config = new Config({
  scene: { autoOrbit: true, debugLines: true },
  audio: { enabled: true },
});
const reporter = new DiagnosticsReporter(logger);
reporter.start();

const body = document.body;
function makeCanvas(): HTMLCanvasElement {
  const element = document.createElement('canvas');
  element.tabIndex = 0;
  return element;
}
let canvas = makeCanvas();
document.getElementById('app')!.appendChild(canvas);

function replaceCanvas(): HTMLCanvasElement {
  const replacement = makeCanvas();
  canvas.replaceWith(replacement);
  canvas = replacement;
  return canvas;
}

function markBoot(state: string): void { body.dataset.boot = state; }
function showCapabilityOverlay(report: Awaited<ReturnType<typeof detectCapabilities>>): void {
  document.getElementById('cap-overlay')?.classList.add('show');
  const err = document.getElementById('cap-error');
  if (err) err.textContent = report.webgpu.error ?? report.webgl2.error ?? 'no supported graphics context';
  const detail = document.getElementById('cap-detail');
  if (detail) detail.textContent = `WebGPU adapter: ${report.webgpu.adapterInfo ? JSON.stringify(report.webgpu.adapterInfo) : 'none'} · WebGL2: ${report.webgl2.version ?? 'unavailable'} · UA: ${navigator.userAgent}`;
}

async function boot(): Promise<void> {
  const report = await detectCapabilities();
  let net: { rtt: number | null; status: string };
  if (OFFLINE_BUILD) {
    net = { rtt: null, status: 'offline' };
  } else {
    const diagnostics = new NetDiagnostics();
    diagnostics.connect(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
    net = diagnostics;
  }
  const audio = new AudioSystem();
  const input = new InputSystem(canvas, DEFAULT_ACTION_MAP);
  input.attach(window);
  let lastAction = '—';
  input.onAction((a) => { lastAction = a; });

  const camera = new Camera();
  const light = new DirectionalLight();
  light.shadowCenter = new Float32Array([0, 1, 0]);
  const scene = new Scene();

  let renderer: RenderBackend | null = null;
  let refs: Awaited<ReturnType<typeof buildScene>> | null = null;
  let materialFactory: MaterialFactoryLike | null = null;
  let helmetNode: import('@dd/engine').SceneNode | null = null;
  const rendererOptions = { scene, camera, light, stats, logger };
  const requestedBackend = new URLSearchParams(location.search).get('renderer');
  let attemptedWebGpu = false;

  if (report.webgpu.supported && requestedBackend !== 'webgl2') {
    attemptedWebGpu = true;
    try {
      renderer = await Renderer.create(canvas, rendererOptions);
      materialFactory = renderer.materials;
      report.webgpu.deviceCreated = true;
      report.rendererMode = 'webgpu';
    } catch (e) {
      report.webgpu.error = String((e as Error).message ?? e);
      report.webgpu.supported = false;
      logger.error('WebGPU renderer init failed; trying WebGL2 fallback', report.webgpu.error);
    }
  }
  if (!renderer && report.webgl2.supported && requestedBackend !== 'webgpu') {
    // A canvas that has acquired a WebGPU context cannot also become WebGL2. Replace it before fallback.
    if (attemptedWebGpu) {
      canvas = replaceCanvas();
      input.setCanvas(canvas);
    }
    try {
      renderer = WebGL2Renderer.create(canvas, rendererOptions);
      materialFactory = renderer.materials;
      report.rendererMode = 'webgl2';
      logger.info('using WebGL2/OpenGL ES fallback', renderer.deviceLabel);
    } catch (e) {
      report.webgl2.error = String((e as Error).message ?? e);
      report.webgl2.supported = false;
      logger.error('WebGL2 fallback init failed', report.webgl2.error);
    }
  }
  if (!renderer) {
    report.rendererMode = 'no-renderer';
    showCapabilityOverlay(report);
  }

  // ---- assets (GLB fixtures) ----
  const store = new AssetStore('', (u) => fetch(u));
  try { await store.loadManifest('/assets/manifest.json'); } catch (e) { logger.warn('manifest unavailable', String(e)); }

  const decodeImage = async (bytes: Uint8Array, mime: string): Promise<ImageBitmap | null> => {
    try { return await createImageBitmap(new Blob([bytes.slice().buffer as ArrayBuffer], { type: mime })); }
    catch (e) { logger.warn('image decode failed', String(e)); return null; }
  };

  async function loadGlb(path: string): Promise<{ doc: GlbDocument | null; baseImage: ImageBitmap | null }> {
    const bytes = await store.loadBinary(path, { onMissing: (p, err) => logger.warn(`missing asset ${p}: ${err}`) });
    if (!bytes) return { doc: null, baseImage: null };
    try {
      const doc = parseGlb(bytes);
      let baseImage: ImageBitmap | null = null;
      const mat = doc.materials[0];
      if (mat?.baseColorTexture !== undefined && doc.images[mat.baseColorTexture]) {
        const img = doc.images[mat.baseColorTexture];
        baseImage = await decodeImage(img.bytes, img.mimeType);
      }
      return { doc, baseImage };
    } catch (e) {
      logger.error(`GLB parse failed for ${path}`, String(e));
      return { doc: null, baseImage: null };
    }
  }

  const helmet = await loadGlb('models/damaged-helmet.glb');
  const box = await loadGlb('models/box.glb');

  if (renderer && materialFactory) {
    const boxFactor = box.doc?.materials[0]?.baseColorFactor as [number, number, number, number] | undefined;
    const mats = materialsFor(renderer, materialFactory, { helmetBase: helmet.baseImage, boxBase: box.baseImage }, boxFactor);
    refs = buildScene(scene, renderer, mats, helmet.doc, box.doc);
    helmetNode = refs.helmet;
  }

  // ---- input bindings (P1 demo: camera + toggles) ----
  input.onAction((a) => {
    if (a === 'toggleDebug') {
      config.set('scene.debugLines', !config.get('scene.debugLines', true));
      if (renderer) renderer.debug.enabled = config.get('scene.debugLines', true) as boolean;
    } else if (a === 'toggleCamMode' && renderer) {
      camera.mode = camera.mode === 'orbit' ? 'follow' : 'orbit';
      if (camera.mode === 'follow') camera.followTarget = new Float32Array([0, 0.9, 0]);
    } else if (a === 'testAudio') {
      void audio.unlock().then(() => audio.play('beep', 0.5));
    }
  });

  // audio unlock on first gesture
  const unlockOnce = () => {
    void audio.unlock();
    if (config.get('audio.enabled', true) as boolean) {
      void fetch('/assets/audio/beep.wav').then((r) => r.arrayBuffer()).then((b) => audio.load('beep', b)).catch(() => {});
    }
    window.removeEventListener('pointerdown', unlockOnce);
    window.removeEventListener('keydown', unlockOnce);
  };
  window.addEventListener('pointerdown', unlockOnce);
  window.addEventListener('keydown', unlockOnce);

  // ---- loop ----
  const loop = new EngineLoop({
    fixedDt: 1 / 120,
    onFrame: (ms) => stats.frame(ms, performance.now()),
  });

  const rngSpin = 0.25; // rad/s
  let hud: Hud | null = null;

  loop.addFrame((alpha, frameDt) => {
    void alpha;
    input.update();
    const pd = input.takePointerDelta();
    camera.orbitPanX += pd.x + input.axis.x * frameDt * 2.2;
    camera.orbitPanY += pd.y;
    if (input.isHeld('camZoomIn')) camera.orbitZoom -= frameDt * 1.5;
    if (input.isHeld('camZoomOut')) camera.orbitZoom += frameDt * 1.5;

    // animate: helmet slow bob + box-glb spin (proves per-frame world matrix updates)
    if (refs) {
      const t = loop.currentTick / 120;
      refs.boxNode.markDirty();
      const m = refs.boxNode.localMatrix;
      const c = Math.cos(t * rngSpin), s = Math.sin(t * rngSpin);
      m[0] = c * 0.8; m[2] = s * 0.8; m[8] = -s * 0.8; m[10] = c * 0.8; m[12] = -2.6; m[13] = 1.5 + Math.sin(t * 0.8) * 0.12; m[14] = -1.5;
      if (helmetNode) {
        helmetNode.localMatrix[13] = 0.36 + Math.sin(t * 1.4) * 0.02;
        helmetNode.markDirty();
      }
    }
    if (renderer) {
      const simStart = performance.now();
      void simStart;
      stats.simMs = 0; // sim systems arrive in P3; placeholder gauge
      renderer.render(frameDt);
    }
  });

  // debug overlays per frame
  loop.addFrame(() => {
    if (!renderer) return;
    renderer.debug.begin();
    if (config.get('scene.debugLines', true) as boolean) {
      renderer.debug.grid(0.001, 1, 8, [0.25, 0.45, 0.3]);
      // helmet bounds box
      renderer.debug.box(new Float32Array([-0.55, 0.3, -0.55]), new Float32Array([0.55, 1.1, 0.55]), [0.9, 0.7, 0.15]);
      renderer.debug.axes(new Float32Array([0, 0.01, 0]), 0.6);
    }
  });

  // Resize backing store and all backend-specific targets together.
  let sized = false;
  const applySize = () => {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(1, Math.floor(canvas.clientWidth * dpr));
    const h = Math.max(1, Math.floor(canvas.clientHeight * dpr));
    const changed = canvas.width !== w || canvas.height !== h;
    if (changed) { canvas.width = w; canvas.height = h; }
    if (renderer && (changed || !sized)) renderer.resize(w, h);
    sized = true;
  };
  if (renderer) {
    applySize();
    window.addEventListener('resize', applySize);
    loop.addFrame(applySize);
    loop.start();
  }

  const setBootForRenderer = () => {
    body.dataset.rendererMode = report.rendererMode;
    markBoot(report.rendererMode === 'webgpu' ? 'ok-webgpu' : report.rendererMode === 'webgl2' ? 'ok-webgl2' : 'ok-no-renderer');
  };
  setBootForRenderer();

  // A lost WebGPU device cannot be changed to WebGL on the same canvas. Replace it, retain
  // the scene/material CPU data, and recreate the scene buffers in the OpenGL fallback.
  const activeWebGpu = renderer instanceof Renderer ? renderer : null;
  if (activeWebGpu) {
    void activeWebGpu.deviceLost.then(async (loss) => {
      if (renderer !== activeWebGpu || activeWebGpu.isDestroyed) return;
      logger.error('WebGPU device lost; switching to WebGL2 fallback', { reason: loss.reason, message: loss.message });
      activeWebGpu.destroy();
      renderer = null;
      if (!report.webgl2.supported) {
        report.rendererMode = 'no-renderer';
        showCapabilityOverlay(report);
        setBootForRenderer();
        return;
      }
      canvas = replaceCanvas();
      input.setCanvas(canvas);
      try {
        const fallback = WebGL2Renderer.create(canvas, rendererOptions);
        migrateSceneMeshesToWebGL(scene, fallback);
        renderer = fallback;
        materialFactory = fallback.materials;
        report.rendererMode = 'webgl2';
        applySize();
        setBootForRenderer();
      } catch (error) {
        report.webgl2.supported = false;
        report.webgl2.error = String((error as Error).message ?? error);
        report.rendererMode = 'no-renderer';
        showCapabilityOverlay(report);
        setBootForRenderer();
      }
    });
  }

  // ---- HUD ----
  hud = new Hud({
    stats,
    adapter: () => renderer?.deviceLabel ?? report.webgpu.error ?? report.webgl2.error ?? 'none',
    rendererMode: () => report.rendererMode,
    objectCount: () => renderer?.objectCount ?? 0,
    audio: () => `${audio.state} (${audio.loadedCount} clips)`,
    lastAction: () => lastAction,
    net: () => ({ rtt: net.rtt, status: net.status }),
    camMode: () => camera.mode,
  });
  hud.start();

  const versionEl = document.getElementById('engine-version');
  if (versionEl) versionEl.textContent = ENGINE_VERSION;

  // ---- debug handle for E2E and target-device diagnostics ----
  const missingTextureSmoke = async () => {
    const activeRenderer = renderer;
    if (!(activeRenderer instanceof Renderer) || scene.renderables.length === 0) throw new Error('WebGPU missing-texture smoke requires the primary backend');
    const material = scene.renderables[0].material;
    const originalTexture = material.texture;
    material.texture = null;
    try {
      activeRenderer.attachMaterial(material);
      activeRenderer.render(0);
      await activeRenderer.device.queue.onSubmittedWorkDone();
      return true;
    } finally {
      material.texture = originalTexture;
      if (!activeRenderer.isDestroyed) activeRenderer.attachMaterial(material);
    }
  };
  const simulateWebGpuDeviceLoss = () => {
    if (!(renderer instanceof Renderer)) throw new Error('device-loss smoke requires the primary WebGPU backend');
    renderer.device.destroy();
  };
  const capacitySmoke = () => {
    if (!renderer || scene.renderables.length === 0) throw new Error('renderer scene is unavailable');
    const originalLength = scene.renderables.length;
    const seed = scene.renderables[0];
    while (scene.renderables.length < MAX_RENDERABLE_OBJECTS + 8) scene.renderables.push(seed);
    try {
      const draws = renderer.render(0);
      return { requested: scene.renderables.length, rendered: renderer.objectCount, draws, limit: MAX_RENDERABLE_OBJECTS };
    } finally {
      scene.renderables.length = originalLength;
    }
  };
  const destroyRenderer = () => {
    const current = renderer;
    renderer = null;
    current?.destroy();
    report.rendererMode = 'no-renderer';
    setBootForRenderer();
  };
  window.__dd = {
    version: ENGINE_VERSION,
    capability: report,
    rendererMode: () => report.rendererMode,
    stats,
    events: events.recent(),
    net,
    audio,
    input,
    config: config.data,
    readback: renderer ? () => renderer!.readback(320, 200) : async () => ({ mean: 0, sd: 0, width: 0, height: 0 }),
    missingTextureSmoke: renderer instanceof Renderer ? missingTextureSmoke : null,
    simulateWebGpuDeviceLoss: renderer instanceof Renderer ? simulateWebGpuDeviceLoss : null,
    capacitySmoke: renderer ? capacitySmoke : null,
    destroyRenderer,
    sceneInfo: () => ({ renderables: scene.renderables.length, nodes: scene.root.children.length }),
    logs: () => logger.tail(50),
  };
  logger.info('boot complete', { mode: report.rendererMode, gpu: renderer?.deviceLabel ?? 'none' });
  void store; void hud;
}

boot().catch((e) => {
  logger.error('boot failed', String((e as Error).stack ?? e));
  markBoot('error');
  const detail = document.getElementById('cap-detail');
  if (detail) detail.textContent = String((e as Error).stack ?? e);
});
