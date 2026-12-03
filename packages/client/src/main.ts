/** Dunk Dynasty client — Phase 1 boot: capability gate → renderer → test scene → diagnostics. */

import {
  ENGINE_VERSION, Stats, Logger, EngineLoop, Config, Scene, Camera, DirectionalLight,
  detectCapabilities, DiagnosticsReporter, InputSystem, DEFAULT_ACTION_MAP, AudioSystem,
  Renderer, MaterialFactory, AssetStore, parseGlb, type GlbDocument, EventBus,
} from '@dd/engine';
import { Hud } from './hud';
import { NetDiagnostics } from './netdiagnostics';
import { buildScene, materialsFor } from './scene';

declare global {
  interface Window { __dd?: Record<string, unknown> }
}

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
const canvas = document.createElement('canvas');
canvas.tabIndex = 0;
document.getElementById('app')!.appendChild(canvas);

function markBoot(state: string): void { body.dataset.boot = state; }
function showCapabilityOverlay(report: Awaited<ReturnType<typeof detectCapabilities>>): void {
  document.getElementById('cap-overlay')?.classList.add('show');
  const err = document.getElementById('cap-error');
  if (err) err.textContent = report.webgpu.error ?? 'navigator.gpu missing';
  const detail = document.getElementById('cap-detail');
  if (detail) detail.textContent = `adapter probe: ${report.webgpu.adapterInfo ? JSON.stringify(report.webgpu.adapterInfo) : 'none'} · UA: ${navigator.userAgent}`;
}

async function boot(): Promise<void> {
  const report = await detectCapabilities();
  const net = new NetDiagnostics();
  net.connect(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
  const audio = new AudioSystem();
  const input = new InputSystem(canvas, DEFAULT_ACTION_MAP);
  input.attach(window);
  let lastAction = '—';
  input.onAction((a) => { lastAction = a; });

  const camera = new Camera();
  const light = new DirectionalLight();
  light.shadowCenter = new Float32Array([0, 1, 0]);
  const scene = new Scene();

  let renderer: Renderer | null = null;
  let refs: Awaited<ReturnType<typeof buildScene>> | null = null;
  let materialFactory: MaterialFactory | null = null;
  let helmetNode: import('@dd/engine').SceneNode | null = null;

  if (report.webgpu.supported) {
    try {
      renderer = await Renderer.create(canvas, { scene, camera, light, stats, logger });
      materialFactory = renderer.materials;
    } catch (e) {
      report.webgpu.error = String((e as Error).message ?? e);
      report.webgpu.supported = false;
      report.rendererMode = 'no-webgpu';
      logger.error('renderer init failed', report.webgpu.error);
    }
  }
  if (!report.webgpu.supported) showCapabilityOverlay(report);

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

  // resize: canvas backing store + renderer targets (initial + on resize)
  if (renderer) {
    const applySize = () => {
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = Math.max(1, Math.floor(canvas.clientWidth * dpr));
      const h = Math.max(1, Math.floor(canvas.clientHeight * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w; canvas.height = h;
        renderer!.resize(w, h);
      }
    };
    applySize();
    window.addEventListener('resize', applySize);
    (loop as unknown as { addFrame: (fn: () => void) => void }).addFrame(applySize);
    loop.start();
  }
  markBoot(report.webgpu.supported ? 'ok-webgpu' : 'ok-no-webgpu');

  // ---- HUD ----
  hud = new Hud({
    stats,
    adapter: renderer ? renderer.deviceLabel : (report.webgpu.error ?? 'none'),
    rendererMode: report.rendererMode,
    objectCount: () => renderer?.objectCount ?? 0,
    audio: () => `${audio.state} (${audio.loadedCount} clips)`,
    lastAction: () => lastAction,
    net: () => ({ rtt: net.rtt, status: net.status }),
    camMode: () => camera.mode,
  });
  hud.start();

  const versionEl = document.getElementById('engine-version');
  if (versionEl) versionEl.textContent = ENGINE_VERSION;

  // ---- debug handle for E2E ----
  window.__dd = {
    version: ENGINE_VERSION,
    capability: report,
    stats,
    events: events.recent(),
    net,
    audio,
    input,
    config: config.data,
    readback: renderer ? () => renderer!.readback(320, 200) : async () => ({ mean: 0, sd: 0, width: 0, height: 0 }),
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
