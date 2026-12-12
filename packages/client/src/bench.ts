/**
 * Phase-2 bench scene (acceptance target): street-dusk court + hoop assembly (sim constants) +
 * procedural ball + 2 rigged characters (GPU-skinned idle/locomotion) + urban backdrop.
 * Exposes __bench hooks for automated screenshots/readbacks.
 */
import {
  Scene, Renderer, Camera, DirectionalLight, Stats, Logger,
  parseGlb, Animator, glbPrimitiveGeometry,
  makePlane, makeBox, makeCylinder, makeTorus, makeSphere,
  MaterialInstance, type RenderBackend, type SkinBinding,
} from '@dd/engine';
import { BENCH_CONSTANTS } from './benchConstants';
import { createRendererWithFallback, requestedRendererPreference } from './renderer-backend';

/** court/hoop/ball constants (mirror of planned sim constants — single source lands in packages/sim in P3) */


interface Bench {
  ready: boolean;
  error: string | null;
  stats: () => unknown;
  constants: typeof BENCH_CONSTANTS;
  animators: Array<{ name: string; clip: string; playing: boolean }>;
  setPose: (i: number, t: number) => void;
  setPlay: (i: number, clip: string) => boolean;
  intro: (on: boolean) => void;
  readback: (w?: number, h?: number) => Promise<unknown>;
  court: (name: 'dusk' | 'urban') => boolean;
  follow: (i: number) => number;
}

let canvas = document.getElementById('c') as HTMLCanvasElement;
canvas.width = 1280; canvas.height = 760;

const stats = new Stats();
const logger = new Logger();
const scene = new Scene();
const camera = new Camera();
const light = new DirectionalLight();

const bench: Bench = {
  ready: false, error: null, stats: () => stats.snapshot(), constants: BENCH_CONSTANTS,
  animators: [], setPose: () => false, setPlay: () => false, intro: () => {}, readback: async () => null,
  court: () => false, follow: () => -1,
};
(window as unknown as { __bench: Bench }).__bench = bench;

const TEX = '/assets/textures';
async function loadBitmap(url: string): Promise<ImageBitmap> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`texture ${url}: ${res.status}`);
  return createImageBitmap(await res.blob());
}

/** canvas composition: asphalt base + painted court lines baked into one court texture */
type CourtVariant = 'dusk' | 'urban';

async function makeCourtTexture(variant: CourtVariant = 'dusk'): Promise<ImageBitmap> {
  const asphalt = await loadBitmap(`${TEX}/Asphalt007_Color.png`);
  const cv = document.createElement('canvas');
  cv.width = 1024; cv.height = 768;
  const ctx = cv.getContext('2d')!;
  // asphalt tiled
  for (let y = 0; y < cv.height; y += asphalt.height) {
    for (let x = 0; x < cv.width; x += asphalt.width) ctx.drawImage(asphalt, x, y);
  }
  // albedo shade: strong darken for street-at-dusk / cool daylight wash for urban (base PNG is very light)
  ctx.fillStyle = variant === 'dusk' ? 'rgba(24, 20, 34, 0.62)' : 'rgba(96, 104, 118, 0.28)';
  ctx.fillRect(0, 0, cv.width, cv.height);
  // painted lines (court-local mapping: 15×11 m → 1024×768 px)
  const mPerX = cv.width / BENCH_CONSTANTS.courtW;
  const mPerZ = cv.height / BENCH_CONSTANTS.courtD;
  ctx.strokeStyle = variant === 'dusk' ? 'rgba(246, 232, 200, 0.95)' : 'rgba(250, 248, 240, 0.92)';
  ctx.lineWidth = 9;
  if (variant === 'urban') {
    // painted key boxes (urban courts often colour the lane)
    ctx.fillStyle = 'rgba(120, 146, 168, 0.30)';
    const keyWu = 4.9 * mPerX, keyDu = 5.8 * mPerZ;
    ctx.fillRect(cv.width - 10 - keyWu, (cv.height - keyDu) / 2, keyWu, keyDu);
    ctx.fillRect(10, (cv.height - keyDu) / 2, keyWu, keyDu);
  }
  // boundary
  ctx.strokeRect(10, 10, cv.width - 20, cv.height - 20);
  // key + free-throw arc at +X end
  const keyW = 4.9 * mPerX, keyD = 5.8 * mPerZ;
  const rimX = cv.width - 1.575 * mPerX;
  ctx.strokeRect(cv.width - 10 - keyW, (cv.height - keyD) / 2, keyW, keyD);
  ctx.beginPath();
  ctx.arc(rimX, cv.height / 2, 4.25 * mPerX * 0.86, -Math.PI / 2.15, Math.PI / 2.15);
  ctx.stroke();
  // center circle
  ctx.beginPath();
  ctx.arc(cv.width * 0.32, cv.height / 2, 1.8 * mPerX, 0, Math.PI * 2);
  ctx.stroke();
  // three-point arc
  ctx.beginPath();
  ctx.arc(rimX, cv.height / 2, 6.75 * mPerX * 0.8, -Math.PI / 1.75, Math.PI / 1.75);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(rimX, cv.height / 2 - 6.75 * mPerZ * 0.79);
  ctx.lineTo(10, cv.height / 2 - 6.75 * mPerZ * 0.79);
  ctx.moveTo(rimX, cv.height / 2 + 6.75 * mPerZ * 0.79);
  ctx.lineTo(10, cv.height / 2 + 6.75 * mPerZ * 0.79);
  ctx.stroke();
  const bmp = await createImageBitmap(cv);
  logger.info(`court composite bitmap: ${bmp.width}x${bmp.height}`);
  return bmp;
}

/** procedural basketball texture: pebbled orange leather + black seams */
async function makeBallTexture(): Promise<ImageBitmap> {
  const S = 512;
  const cv = document.createElement('canvas');
  cv.width = S; cv.height = S / 2; // equirect for sphere uv
  const ctx = cv.getContext('2d')!;
  ctx.fillStyle = '#b9511f';
  ctx.fillRect(0, 0, cv.width, cv.height);
  // pebble grain
  for (let i = 0; i < 5200; i++) {
    const x = Math.random() * cv.width, y = Math.random() * cv.height;
    const r = 1 + Math.random() * 1.6;
    ctx.fillStyle = Math.random() < 0.5 ? 'rgba(255,164,96,0.35)' : 'rgba(96,34,10,0.35)';
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
  }
  // seams (black channels): vertical stripes at u=0,0.25,0.5,0.75 + horizontal equator + curved channels
  ctx.strokeStyle = '#151210';
  ctx.lineWidth = 7;
  for (const u of [0, 0.25, 0.5, 0.75]) {
    ctx.beginPath(); ctx.moveTo(u * cv.width, 0); ctx.lineTo(u * cv.width, cv.height); ctx.stroke();
  }
  ctx.beginPath(); ctx.moveTo(0, cv.height / 2); ctx.lineTo(cv.width, cv.height / 2); ctx.stroke();
  ctx.lineWidth = 5;
  for (const u of [0.125, 0.375, 0.625, 0.875]) {
    ctx.beginPath();
    ctx.ellipse(u * cv.width, cv.height / 2, 20, cv.height / 2, 0, 0, Math.PI * 2);
    ctx.stroke();
  }
  return createImageBitmap(cv);
}

/** dusk gradient sky panel: amber horizon → deep violet zenith (cyclorama walls). */
async function makeSkyTexture(variant: CourtVariant = 'dusk'): Promise<ImageBitmap> {
  const cv = document.createElement('canvas');
  cv.width = 512; cv.height = 256;
  const ctx = cv.getContext('2d')!;
  const g = ctx.createLinearGradient(0, 0, 0, cv.height);
  if (variant === 'dusk') {
    g.addColorStop(0.0, '#191b3a');    // zenith deep violet
    g.addColorStop(0.42, '#3a2f52');   // upper band
    g.addColorStop(0.72, '#8a4a3c');   // low band
    g.addColorStop(0.88, '#d98e4a');   // amber horizon glow
    g.addColorStop(1.0, '#e8a85c');    // horizon line
  } else {
    g.addColorStop(0.0, '#5f7d9e');    // hazy blue zenith
    g.addColorStop(0.45, '#8298ab');   // mid haze
    g.addColorStop(0.75, '#b0b39c');   // smog band
    g.addColorStop(0.9, '#d6c9a0');    // bright horizon
    g.addColorStop(1.0, '#e2d7b0');    // horizon line
  }
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, cv.width, cv.height);
  // a few faint clouds
  for (let i = 0; i < 26; i++) {
    const x = Math.random() * cv.width, y = 30 + Math.random() * 130;
    const w = 40 + Math.random() * 110, h = 6 + Math.random() * 16;
    ctx.fillStyle = `rgba(${20 + Math.random() * 40 | 0}, ${16 + Math.random() * 30 | 0}, ${44 + Math.random() * 50 | 0}, ${0.18 + Math.random() * 0.2})`;
    ctx.beginPath(); ctx.ellipse(x, y, w, h, 0, 0, Math.PI * 2); ctx.fill();
  }
  return createImageBitmap(cv);
}

/** crowd billboard texture: dark stands with warm dot crowd */
async function makeCrowdTexture(): Promise<ImageBitmap> {
  const cv = document.createElement('canvas');
  cv.width = 256; cv.height = 128;
  const ctx = cv.getContext('2d')!;
  ctx.fillStyle = '#14131a';
  ctx.fillRect(0, 0, cv.width, cv.height);
  for (let y = 14; y < cv.height - 8; y += 12) {
    for (let x = 6; x < cv.width - 6; x += 9) {
      if (Math.random() < 0.85) {
        const warm = Math.random();
        ctx.fillStyle = warm < 0.6 ? `rgba(205,160,120,${0.5 + Math.random() * 0.4})` : `rgba(150,150,170,${0.4 + Math.random() * 0.4})`;
        ctx.beginPath(); ctx.arc(x + Math.random() * 4, y + Math.random() * 5, 2.6, 0, Math.PI * 2); ctx.fill();
      }
    }
  }
  return createImageBitmap(cv);
}

async function boot(): Promise<void> {
  const selection = await createRendererWithFallback(
    canvas,
    { scene, camera, light, stats, logger },
    () => {
      const replacement = canvas.cloneNode(false) as HTMLCanvasElement;
      replacement.width = canvas.width; replacement.height = canvas.height;
      canvas.replaceWith(replacement); canvas = replacement;
      return replacement;
    },
    requestedRendererPreference(),
  );
  const renderer: RenderBackend = selection.renderer;
  canvas = selection.canvas;
  renderer.resize(canvas.width, canvas.height);
  const onResize = () => { canvas.width = innerWidth; canvas.height = innerHeight; renderer.resize(canvas.width, canvas.height); };
  addEventListener('resize', onResize);
  logger.info('adapter', renderer.deviceLabel);

  // ---------- per-court light rigs (street dusk / urban day) ----------
  const LIGHT_PRESETS: Record<CourtVariant, { direction: [number, number, number]; color: [number, number, number]; intensity: number; skyColor: [number, number, number]; groundColor: [number, number, number]; ambientIntensity: number }> = {
    dusk: { direction: [0.72, -0.52, -0.45], color: [1.0, 0.66, 0.42], intensity: 1.75, skyColor: [0.30, 0.32, 0.48], groundColor: [0.13, 0.11, 0.10], ambientIntensity: 0.55 },
    urban: { direction: [0.45, -0.72, -0.30], color: [1.0, 0.94, 0.82], intensity: 1.9, skyColor: [0.52, 0.58, 0.70], groundColor: [0.22, 0.20, 0.18], ambientIntensity: 0.7 },
  };
  const applyLight = (v: CourtVariant): void => {
    const p = LIGHT_PRESETS[v];
    light.direction = new Float32Array(p.direction);
    light.color = new Float32Array(p.color);
    light.intensity = p.intensity;
    light.skyColor = new Float32Array(p.skyColor);
    light.groundColor = new Float32Array(p.groundColor);
    light.ambientIntensity = p.ambientIntensity;
  };
  applyLight('dusk');
  light.shadowCenter = new Float32Array([0, 1.2, 0]);
  light.shadowRadius = 9;
  const applyCourt = (v: CourtVariant): boolean => {
    const find = (nm: string) => scene.renderables.find((r) => (r.node as unknown as { name: string }).name === nm);
    const courtR = find('court');
    if (!courtR) return false;
    courtR.material = courtMats[v];
    for (const nm of ['sky-back', 'sky-right', 'sky-left']) { const r = find(nm); if (r) r.material = skyMats[v]; }
    applyLight(v);
    return true;
  };

  // ---------- materials ----------
  const asphaltNormal = await loadBitmap(`${TEX}/Asphalt007_NormalGL.png`);
  const asphaltRough = await loadBitmap(`${TEX}/Asphalt007_Roughness.png`);
  const courtMats: Record<CourtVariant, MaterialInstance> = {
    dusk: renderer.materials.fromBitmaps('court-dusk', await makeCourtTexture('dusk'), { roughness: 0.92, metallic: 0.02, uvScale: 1, hasNormalMap: true, normalScale: 0.85, hasRoughnessMap: true }, asphaltNormal, asphaltRough),
    urban: renderer.materials.fromBitmaps('court-urban', await makeCourtTexture('urban'), { roughness: 0.9, metallic: 0.02, uvScale: 1, hasNormalMap: true, normalScale: 0.85, hasRoughnessMap: true }, asphaltNormal, asphaltRough),
  };
  const courtMat = courtMats.dusk;

  const concreteColor = await loadBitmap(`${TEX}/Concrete016_Color.png`);
  const concreteNormal = await loadBitmap(`${TEX}/Concrete016_NormalGL.png`);
  const concreteRough = await loadBitmap(`${TEX}/Concrete016_Roughness.png`);
  const wallMat = renderer.materials.fromBitmaps('wall', concreteColor, { roughness: 0.95, metallic: 0, uvScale: 3, hasNormalMap: true, normalScale: 0.7, hasRoughnessMap: true }, concreteNormal, concreteRough);

  const steelColor = await loadBitmap(`${TEX}/Metal049B_Color.png`);
  const steelNormal = await loadBitmap(`${TEX}/Metal049B_NormalGL.png`);
  const steelRough = await loadBitmap(`${TEX}/Metal049B_Roughness.png`);
  const steelMat = renderer.materials.fromBitmaps('steel', steelColor, { roughness: 0.38, metallic: 0.85, uvScale: 1.5, hasNormalMap: true, hasRoughnessMap: true }, steelNormal, steelRough);

  const paintedColor = await loadBitmap(`${TEX}/PaintedMetal005_Color.png`);
  const paintedNormal = await loadBitmap(`${TEX}/PaintedMetal005_NormalGL.png`);
  const boardMat = renderer.materials.fromBitmaps('backboard', paintedColor, { roughness: 0.55, metallic: 0.1, uvScale: 1.2, hasNormalMap: true, normalScale: 0.5 }, paintedNormal, undefined);

  const ballTex = await makeBallTexture();
  const ballMat = renderer.materials.fromBitmaps('ball', ballTex, { roughness: 0.82, metallic: 0.0, uvScale: 1 });

  const crowdTex = await makeCrowdTexture();
  const crowdMat = renderer.materials.fromBitmap('crowd', crowdTex, { roughness: 0.95, metallic: 0 });
  const rubberColor = await loadBitmap(`${TEX}/Rubber004_Color.png`);
  const rubberMat = renderer.materials.fromBitmaps('rubber', rubberColor, { roughness: 0.9, metallic: 0, uvScale: 4 }, undefined, undefined);
  void rubberMat;

  const rimMat = renderer.materials.fromParams('rim', { baseColor: [0.82, 0.21, 0.09, 1], roughness: 0.35, metallic: 0.6 });
  const netMat = renderer.materials.fromParams('net', { baseColor: [0.92, 0.9, 0.85, 1], roughness: 0.9, metallic: 0 });
  const jerseyMat = renderer.materials.fromParams('jersey', { baseColor: [0.85, 0.55, 0.35, 1], roughness: 0.65, metallic: 0.05 });
  const jerseyMat2 = renderer.materials.fromParams('jersey2', { baseColor: [0.36, 0.44, 0.62, 1], roughness: 0.65, metallic: 0.05 });

  for (const m of [courtMat, courtMats.urban, wallMat, steelMat, boardMat, ballMat, crowdMat, rimMat, netMat, jerseyMat, jerseyMat2]) renderer.attachMaterial(m);

  const addMesh = (name: string, geom: { vertices: Float32Array; indices: Uint32Array }, mat: MaterialInstance, parent: ReturnType<Scene['node']>, castShadow = true) => {
    const mesh = renderer.createMesh(name, geom);
    const node = scene.node(name, parent);
    scene.add({ node, mesh, material: mat, castShadow });
    return node;
  };

  // ---------- court slab ----------
  const courtGeo = makePlane(BENCH_CONSTANTS.courtW, BENCH_CONSTANTS.courtD, 1);
  addMesh('court', courtGeo, courtMat, scene.root, false);

  // ---------- hoop assembly (sim constants) ----------
  const hoopRoot = scene.node('hoop-root');
  const backX = -6.2;
  // pole + arm
  const poleGeo = makeCylinder(0.09, BENCH_CONSTANTS.poleHeight, 12);
  const pole = addMesh('pole', poleGeo, steelMat, hoopRoot);
  pole.setLocal(new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, backX - 1.35, BENCH_CONSTANTS.poleHeight / 2, -5.2, 1]));
  const armGeo = makeCylinder(0.06, 1.45, 10);
  const arm = addMesh('arm', armGeo, steelMat, hoopRoot);
  arm.setLocal((() => { const m = new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, -1, 0, 0, 0, backX - 0.72, 3.35, -4.8, 1]); return m; })());
  // backboard (with white shooting square baked as material color; geometry = box)
  const bbGeo = makeBox(BENCH_CONSTANTS.backboardThickness, BENCH_CONSTANTS.backboardH, BENCH_CONSTANTS.backboardW);
  const board = addMesh('backboard', bbGeo, boardMat, hoopRoot);
  board.setLocal(new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, backX, BENCH_CONSTANTS.backboardBottomZ + BENCH_CONSTANTS.backboardH / 2, -4.2, 1]));
  // rim: torus at rim height, front edge 0.15 m from board face (inner offset per spec)
  const rimGeo = makeTorus(BENCH_CONSTANTS.rimRadius, BENCH_CONSTANTS.rimTubeRadius, 28, 12);
  const rim = addMesh('rim', rimGeo, rimMat, hoopRoot);
  rim.setLocal((() => {
    const m = new Float32Array([1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, backX + 0.025 + BENCH_CONSTANTS.rimRadius, BENCH_CONSTANTS.rimHeight, -4.2, 1]);
    return m;
  })());
  // net: tapered lattice of quads under the rim (12 strands, 5 rows)
  {
    const rows = 6, strands = 12;
    const topR = BENCH_CONSTANTS.rimRadius, botR = 0.13;
    const netH = 0.42;
    const pos: number[] = []; const idx: number[] = [];
    for (let r = 0; r < rows; r++) {
      const t = r / (rows - 1);
      const y = BENCH_CONSTANTS.rimHeight - t * netH;
      const rr = topR + (botR - topR) * t;
      for (let s = 0; s < strands; s++) {
        const a = (s / strands) * Math.PI * 2 + t * 0.45; // slight twist
        pos.push(backX + 0.025 + topR + Math.cos(a) * rr, y, -4.2 + Math.sin(a) * rr);
      }
    }
    for (let r = 0; r < rows - 1; r++) {
      for (let s = 0; s < strands; s++) {
        const a = r * strands + s;
        const b = r * strands + (s + 1) % strands;
        const c = (r + 1) * strands + s;
        const d = (r + 1) * strands + (s + 1) % strands;
        idx.push(a, b, d, a, d, c);
      }
    }
    const vertices = new Float32Array(pos.length / 3 * 8);
    for (let v = 0; v < pos.length / 3; v++) {
      vertices[v * 8] = pos[v * 3]; vertices[v * 8 + 1] = pos[v * 3 + 1]; vertices[v * 8 + 2] = pos[v * 3 + 2];
      vertices[v * 8 + 3] = 0; vertices[v * 8 + 4] = 1; vertices[v * 8 + 5] = 0;
      vertices[v * 8 + 6] = 0; vertices[v * 8 + 7] = 0;
    }
    addMesh('net', { vertices, indices: new Uint32Array(idx) }, netMat, hoopRoot);
  }

  // ---------- ball ----------
  const ballGeo = (() => { const g = makeSphere(BENCH_CONSTANTS.ballRadius, 20, 28); return g; })();
  const ball = addMesh('ball', ballGeo, ballMat, scene.root);
  ball.setLocal(new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 1.2, BENCH_CONSTANTS.ballRadius, 0.8, 1]));

  // ---------- urban backdrop (darker concrete for dusk massing) ----------
  const concreteDark = await (async () => {
    const cv = document.createElement('canvas');
    cv.width = concreteColor.width; cv.height = concreteColor.height;
    const ctx = cv.getContext('2d')!;
    ctx.drawImage(concreteColor, 0, 0);
    ctx.fillStyle = 'rgba(18, 15, 28, 0.55)';
    ctx.fillRect(0, 0, cv.width, cv.height);
    return createImageBitmap(cv);
  })();
  const wallMatDark = renderer.materials.fromBitmaps('wall-dark', concreteDark, { roughness: 0.95, metallic: 0, uvScale: 2.5, hasNormalMap: true, normalScale: 0.55, hasRoughnessMap: true }, concreteNormal, concreteRough);
  renderer.attachMaterial(wallMatDark);
  const BUILDINGS: Array<[number, [number, number, number, number, number]]> = [
    [0, [6, 9, 6, -13.5, -12]], [1, [8, 12, 7, -2, -15]], [2, [5, 7.5, 5, 9, -12.5]],
  ];
  for (const [i, [w, h, d, x, z]] of BUILDINGS) {
    const bGeo = makeBox(w, h, d);
    const b = addMesh(`building-${i}`, bGeo, wallMatDark, scene.root, true);
    b.setLocal(new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, h / 2, z, 1]));
  }
  // side fences (rubber-coated rails simplified as thin boxes)
  const fenceGeo = makeBox(0.08, 1.1, BENCH_CONSTANTS.courtD);
  addMesh('fence-l', fenceGeo, steelMat, scene.root).setLocal(new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -7.4, 0.55, 0, 1]));

  // ---------- dusk cyclorama (gradient sky panels facing the court) ----------
  const skyMats: Record<CourtVariant, MaterialInstance> = {
    dusk: renderer.materials.fromBitmap('sky-dusk', await makeSkyTexture('dusk'), { roughness: 1, metallic: 0 }),
    urban: renderer.materials.fromBitmap('sky-urban', await makeSkyTexture('urban'), { roughness: 1, metallic: 0 }),
  };
  const skyMat = skyMats.dusk;
  renderer.attachMaterial(skyMats.urban);
  renderer.attachMaterial(skyMat);
  const skyGeo = makePlane(34, 13, 1);
  const skyB = addMesh('sky-back', skyGeo, skyMat, scene.root, false);
  skyB.setLocal(new Float32Array([-1, 0, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, 0, 5.5, -19, 1]));
  const skyR = addMesh('sky-right', skyGeo, skyMat, scene.root, false);
  skyR.setLocal(new Float32Array([0, 0, -1, 0, -1, 0, 0, 0, 0, 1, 0, 0, 19, 5.5, 0, 1]));
  const skyL = addMesh('sky-left', skyGeo, skyMat, scene.root, false);
  skyL.setLocal(new Float32Array([0, 0, 1, 0, 1, 0, 0, 0, 0, 1, 0, 0, -19, 5.5, 0, 1]));

  // ---------- crowd billboard stubs (vertical planes facing +Z) ----------
  const crowdGeo = makePlane(9, 1.7, 1);
  for (const [x, z] of [[-2.2, -4.6], [4.2, -4.6]] as Array<[number, number]>) {
    const c = addMesh('crowd', crowdGeo, crowdMat, scene.root, false);
    c.setLocal(new Float32Array([-1, 0, 0, 0, 0, 0, 1, 0, 0, 1, 0, 0, x, 0.9, z, 1]));
  }

  // ---------- characters (2 rigs, GPU-skinned) ----------
  const charDefs: Array<{ url: string; clip: string; mat: MaterialInstance; pos: [number, number]; yaw: number }> = [
    { url: '/assets/models/ual-mannequin.glb', clip: 'Idle_Loop', mat: jerseyMat, pos: [-1.7, -0.4], yaw: 0.4 },
    { url: '/assets/models/ual-mannequin.glb', clip: 'Jog_Fwd_Loop', mat: jerseyMat2, pos: [0.9, -2.1], yaw: -2.4 },
  ];
  const loadedAnimators: Array<{ anim: Animator; name: string; playing: boolean; skins: SkinBinding[] }> = [];
  const charNodes: Array<ReturnType<Scene['node']>> = [];
  let charIndex = 0;
  for (const def of charDefs) {
    const res = await fetch(def.url);
    if (!res.ok) throw new Error(`model ${def.url}: ${res.status}`);
    const bytes = new Uint8Array(await res.arrayBuffer());
    const doc = parseGlb(bytes);
    const rawH = Math.max(0.001, doc.boundsMax[1] - doc.boundsMin[1]);
    const scale = Math.min(4, 1.8 / rawH);
    const cx = (doc.boundsMin[0] + doc.boundsMax[0]) / 2;
    const cz = (doc.boundsMin[2] + doc.boundsMax[2]) / 2;
    const placement = scene.node(`char${charIndex}`);
    charNodes.push(placement);
    const cos = Math.cos(def.yaw), sin = Math.sin(def.yaw);
    placement.setLocal(new Float32Array([
      cos * scale, 0, -sin * scale, 0,
      0, scale, 0, 0,
      sin * scale, 0, cos * scale, 0,
      def.pos[0] - (cx * cos - cz * sin) * scale, -doc.boundsMin[1] * scale, def.pos[1] - (cx * sin + cz * cos) * scale, 1,
    ]));
    const animator = new Animator(doc);
    animator.play(def.clip, true);
    const skins: SkinBinding[] = [];
    loadedAnimators.push({ anim: animator, name: `char${charIndex}`, playing: true, skins });
    let skinShared: SkinBinding | null = null;
    for (let pi = 0; pi < doc.meshes[0].primitives.length; pi++) {
      const prim = doc.meshes[0].primitives[pi];
      const { geom, skinPacked } = glbPrimitiveGeometry(prim);
      const mat = def.mat;
      const mesh = skinPacked
        ? renderer.createSkinnedMesh(`c${charIndex}p${pi}`, geom, skinPacked)
        : renderer.createMesh(`c${charIndex}p${pi}`, geom);
      renderer.attachMaterial(mat);
      const node = scene.node(`c${charIndex}m${pi}`, placement);
      if (skinPacked && animator.jointMatrices) {
        if (!skinShared) {
          skinShared = renderer.createSkinBinding(
            animator.jointMatrices as unknown as Float32Array<ArrayBuffer>,
            `joints${charIndex}`,
          );
        }
        scene.add({ node, mesh, material: mat, castShadow: true, skinBinding: skinShared });
        skins.push(skinShared);
      } else {
        scene.add({ node, mesh, material: mat, castShadow: true });
      }
    }
    charIndex++;
  }

  bench.animators = loadedAnimators.map((a) => ({ name: a.name, clip: a.anim.current, playing: a.playing }));
  bench.setPose = (i: number, t: number) => { const a = loadedAnimators[i]; if (a) { a.playing = false; a.anim.evaluate(t); } };
  bench.setPlay = (i: number, clip: string) => { const a = loadedAnimators[i]; if (!a) return false; const ok = a.anim.play(clip, true); if (ok) { a.playing = true; bench.animators[i].clip = clip; bench.animators[i].playing = true; } return ok; };

  // ---------- camera: intro fly-in → orbit ----------
  camera.autoOrbit = false;
  camera.mode = 'orbit';
  camera.setTarget(-1.2, 1.5, -2.0);
  camera.azimuth = Math.PI * 0.30;
  camera.elevation = 0.85;
  camera.radius = 13.5;
  let introT = 0;
  const INTRO_SECONDS = 4.5;
  let introOn = true;
  bench.intro = (on: boolean) => { introOn = on; if (on) introT = 0; };

  bench.readback = (w = 320, h = 240) => renderer.readback(w, h);
  (bench as unknown as { cam: (az: number, el: number, r: number, tx: number, ty: number, tz: number) => void }).cam =
    (az: number, el: number, r: number, tx: number, ty: number, tz: number) => {
      introOn = false; camera.autoOrbit = false;
      camera.azimuth = az; camera.elevation = el; camera.radius = r;
      camera.setTarget(tx, ty, tz);
    };
  (bench as unknown as { dumpJoints: (i: number) => Promise<unknown> }).dumpJoints = (i: number) => {
    const a = loadedAnimators[i];
    if (!a?.skins[0]) return Promise.resolve({ error: 'no skin' });
    const binding = a.skins[0];
    if (!(renderer instanceof Renderer) || !binding.buffer) {
      return Promise.resolve({ error: 'GPU joint-buffer diagnostics require WebGPU', backend: renderer.deviceLabel });
    }
    const buf = binding.buffer;
    const dev = renderer.device;
    const staging = dev.createBuffer({ size: buf.size, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    const enc = dev.createCommandEncoder();
    enc.copyBufferToBuffer(buf, 0, staging, 0, buf.size);
    dev.queue.submit([enc.finish()]);
    return staging.mapAsync(GPUMapMode.READ).then(() => {
      const gpu = new Float32Array(staging.getMappedRange().slice(0));
      staging.unmap(); staging.destroy();
      const cpu = a.anim.jointMatrices!;
      let mism = 0;
      for (let k = 0; k < cpu.length; k++) if (Math.abs(gpu[k] - cpu[k]) > 1e-5) mism++;
      // NaN forensics: evaluate at t=0 fresh, count NaNs, locate first NaN
      a.anim.evaluate(0);
      const cpu2 = a.anim.jointMatrices!;
      let nanCount = 0; let firstNan = -1;
      for (let k = 0; k < cpu2.length; k++) {
        if (Number.isNaN(cpu2[k])) { nanCount++; if (firstNan < 0) firstNan = k; }
      }
      return {
        mismatches: mism,
        nanCount, firstNan,
        firstNanJoint: firstNan >= 0 ? Math.floor(firstNan / 16) : -1,
        gpuNonZeroWords: Array.from(gpu).filter((v) => v !== 0).length,
        reEvalJ0: Array.from(cpu2.slice(0, 8)).map((v) => (Number.isNaN(v) ? 'NaN' : +v.toFixed(3))),
      };
    });
  };
  (bench as unknown as { mats: (name: string) => unknown }).mats = (name: string) => {
    const r = scene.renderables.find((x) => (x.node as unknown as { name: string }).name === name);
    if (!r) return null;
    const n = r.node as unknown as { localMatrix: Float32Array; worldMatrix: Float32Array; parent: { worldMatrix: Float32Array } | null };
    return {
      local: Array.from(n.localMatrix).map((v) => (Number.isNaN(v) ? 'NaN' : +v.toFixed(2))),
      world: Array.from(n.worldMatrix).map((v) => (Number.isNaN(v) ? 'NaN' : +v.toFixed(2))),
      parentWorldValid: n.parent ? Array.from(n.parent.worldMatrix).every((v) => !Number.isNaN(v)) : 'root',
    };
  };
  (bench as unknown as { nodes: () => Array<{ name: string; pos: number[] }> }).nodes = () =>
    scene.renderables.map((r) => {
      const m = r.node.worldMatrix;
      return { name: (r.node as unknown as { name: string }).name, pos: [m[12], m[13], m[14]], skinned: !!r.skinBinding };
    });

  bench.court = (v) => (v === 'dusk' || v === 'urban' ? applyCourt(v) : false);
  let followIndex = -1;
  bench.follow = (i) => {
    followIndex = i >= 0 && i < charNodes.length ? i : -1;
    if (followIndex >= 0) { introOn = false; camera.autoOrbit = false; }
    return followIndex;
  };

  let frames = 0;
  const tick = (dt: number) => {
    try {
      if (followIndex >= 0) {
        const w = charNodes[followIndex].worldMatrix;
        camera.setTarget(w[12], w[13] + 1.05, w[14]);
      }
      if (introOn && introT < INTRO_SECONDS) {
        introT = Math.min(INTRO_SECONDS, introT + dt);
        const k = introT / INTRO_SECONDS;
        const e = 1 - Math.pow(1 - k, 3); // ease-out cubic
        camera.radius = 13.5 - 6.3 * e;         // 13.5 → 7.2
        camera.elevation = 0.85 - 0.53 * e;     // high → 0.32
        camera.azimuth = Math.PI * 0.30 + 0.30 * e;
        if (introT >= INTRO_SECONDS) camera.autoOrbit = true;
      }
      for (const a of loadedAnimators) {
        if (a.playing) { a.anim.update(dt); }
        for (const skin of a.skins) skin.dirty = true;
      }
      renderer.render(dt);
      frames++;
    } catch (e) {
      bench.error = String(e);
      logger.error('tick', String(e));
    }
    if (frames < 30000) requestAnimationFrame(() => tick(1 / 60));
  };
  requestAnimationFrame(() => tick(1 / 60));
  bench.ready = true;
  document.body.setAttribute('data-bench', 'ok');
  logger.info(`bench ready: draws+chars=${charIndex} intro=4.5s`);
}

boot().catch((e) => {
  bench.error = String(e);
  logger.error('bench boot', String(e));
  logger.error('bench boot stack', (e as Error)?.stack?.slice(0, 1500) ?? 'no stack');
  document.body.setAttribute('data-bench', 'error');
});
