/**
 * Phase-3 sandbox scene (PHASE_PLAN P3 acceptance target): the UAL mannequin driven by
 * packages/sim (120 Hz fixed accumulator), verlet net, procedural ball handling, shot meter,
 * steal/block windows vs a practice-dummy defender, follow-orbit camera, HUD.
 *
 * Pipeline per ARCHITECTURE.md: INPUT → SIM (fixed 120 Hz, quantized inputs) → ANIM (PoseRuntime)
 * → RENDER (interpolated at frame rate). Debug hooks on `__sandbox` for e2e/soak instrumentation.
 */
import {
  Scene, Camera, DirectionalLight, Stats, Logger,
  parseGlb, glbPrimitiveGeometry, InputSystem, type ActionMapDef, type MaterialInstance,
  type RenderBackend, type SkinBinding,
  makePlane, makeBox, makeCylinder, makeTorus, makeSphere,
  PoseRuntime, VerletNet, PhysicsWorld,
} from '@dd/engine';
import {
  createMatch, NEUTRAL_INPUT, DEFAULT_HOOP, COURT, SHOOT, TICK,
  type PlayerInput,
} from '@dd/sim';
import { createRendererWithFallback, requestedRendererPreference } from '../renderer-backend';

// ---------- module-level logger/stats/scene (module scope for hook access) ----------
let canvas = document.getElementById('c') as HTMLCanvasElement;
const stats = new Stats();
const logger = new Logger('info');
const scene = new Scene();
const camera = new Camera();
const light = new DirectionalLight();

interface SandboxHooks {
  ready: boolean;
  error: string | null;
  summary: () => unknown;
  readback: (w?: number, h?: number) => Promise<unknown>;
  photon: () => unknown;
  soak: () => unknown;
  teleport: (x: number, z: number) => boolean;
  teleportP2: (x: number, z: number) => boolean;
  debugBallDrop: () => boolean;
  queueP2: (edges: Partial<PlayerInput>) => boolean;
  step: (n: number) => void;
  cam: (az: number, el: number, r: number) => void;
}
const hooks: SandboxHooks = {
  ready: false, error: null,
  summary: () => null, readback: async () => null, photon: () => null, soak: () => null,
  teleport: () => false, teleportP2: () => false, debugBallDrop: () => false, queueP2: () => false, step: () => {}, cam: () => {},
};
(window as unknown as { __sandbox: SandboxHooks }).__sandbox = hooks;

// ---------- input map ----------
const ACTIONS: ActionMapDef = {
  moveLeft:  { keys: ['KeyA', 'ArrowLeft'] },
  moveRight: { keys: ['KeyD', 'ArrowRight'] },
  moveFwd:   { keys: ['KeyW', 'ArrowUp'] },
  moveBack:  { keys: ['KeyS', 'ArrowDown'] },
  sprint:    { keys: ['ShiftLeft', 'ShiftRight'] },
  crossover: { keys: ['KeyQ'] },
  fake:      { keys: ['KeyF'] },
  stepBack:  { keys: ['KeyC'] },
  steal:     { keys: ['KeyE'] },
  block:     { keys: ['KeyR'] },
  shoot:     { mouseButtons: [0] },
};
const input = new InputSystem(canvas, ACTIONS);
input.attach(window);

// pending one-shot edges queued by input events, consumed one-per-sim-tick (deterministic)
const pendingEdges: Record<string, boolean> = { crossover: false, fake: false, stepBack: false, steal: false, block: false, shootRelease: false };
// input→photon instrumentation (D-12): movement keydown → first rendered frame with movement
const photon: { pending: { t0: number; x: number; z: number } | null; samples: number[] } = { pending: null, samples: [] };
input.onAction((action) => {
  if (action === 'moveFwd' || action === 'moveBack' || action === 'moveLeft' || action === 'moveRight') {
    if (!photon.pending && hooks.ready) photon.pending = { t0: performance.now(), x: NaN, z: NaN };
  }
});

// ---------- sim world ----------
const match = createMatch({
  spawns: [
    [2.2, 0.4, [-1, 0]],            // P1 (user) — has the ball, facing the hoop
    [-1.4, 0.9, [1, 0]],            // P2 — practice dummy defender
  ],
  ballSpawn: [2.2, COURT.ballRadius, 0.4],
});
const simInputs: PlayerInput[] = [
  { mx: 0, mz: 0, sprint: false, shootHeld: false, shootRelease: false, crossover: false, fake: false, stepBack: false, steal: false, block: false },
  { ...NEUTRAL_INPUT },
];
const p2Edges: Partial<PlayerInput> = {};
// interpolation snapshots (preallocated — GC-free hot path)
const cur = new Float64Array(2 * 6 + 2 * 6); // per ball [x,y,z,vx,vy,vz] + per player [x,z,vx,vz,fx,fz]
const prv = new Float64Array(cur.length);
function snapshotInto(buf: Float64Array): void {
  const b = match.state.ball;
  buf[0] = b.x; buf[1] = b.y; buf[2] = b.z;
  buf[3] = b.vx; buf[4] = b.vy; buf[5] = b.vz;
  for (let i = 0; i < match.state.players.length; i++) {
    const p = match.state.players[i], o = 6 + i * 6;
    buf[o] = p.x; buf[o + 1] = p.z; buf[o + 2] = p.vx; buf[o + 3] = p.vz; buf[o + 4] = p.fx; buf[o + 5] = p.fz;
  }
}
function quantizeAxis(v: number): number { return Math.round(v * 1000) / 1000; }

function buildTickInputs(): void {
  const i = simInputs[0];
  const mx = (input.isHeld('moveRight') ? 1 : 0) - (input.isHeld('moveLeft') ? 1 : 0);
  const mz = (input.isHeld('moveFwd') ? 1 : 0) - (input.isHeld('moveBack') ? 1 : 0);
  i.mx = quantizeAxis(mx);
  i.mz = quantizeAxis(mz);
  i.sprint = input.isHeld('sprint');
  i.shootHeld = input.isHeld('shoot');
  i.shootRelease = pendingEdges.shootRelease;
  i.crossover = pendingEdges.crossover;
  i.fake = pendingEdges.fake;
  i.stepBack = pendingEdges.stepBack;
  i.steal = pendingEdges.steal;
  i.block = pendingEdges.block;
  pendingEdges.crossover = false; pendingEdges.fake = false; pendingEdges.stepBack = false;
  pendingEdges.steal = false; pendingEdges.block = false; pendingEdges.shootRelease = false;
  // P2: neutral + any queued test edges (e2e scripting)
  const p = simInputs[1];
  p.mx = quantizeAxis(p2Edges.mx ?? 0);
  p.mz = quantizeAxis(p2Edges.mz ?? 0);
  p.sprint = false; p.shootHeld = p2Edges.shootHeld ?? false; p.shootRelease = p2Edges.shootRelease ?? false;
  p.crossover = p2Edges.crossover ?? false; p.fake = p2Edges.fake ?? false; p.stepBack = p2Edges.stepBack ?? false;
  p.steal = p2Edges.steal ?? false; p.block = p2Edges.block ?? false;
  for (const k of Object.keys(p2Edges) as Array<keyof PlayerInput>) p2Edges[k] = undefined;
}

// ---------- release tracking for shoot-follow anim ----------
let followT = -1;
let toastTimer = 0;
const toastEl = document.getElementById('toast')!;
function toast(msg: string): void {
  toastEl.textContent = msg;
  toastEl.style.opacity = '1';
  toastTimer = 1.6;
}
function handleEvent(): void {
  const ev = match.state.event;
  if (ev.type === 'score') toast(ev.points === 3 ? `3 POINTS! P${ev.player + 1}` : `BUCKETS! P${ev.player + 1} (+${ev.points})`);
  else if (ev.type === 'steal') toast(`STEAL! P${ev.to + 1} rips it from P${ev.from + 1}`);
  else if (ev.type === 'block') toast(`BLOCKED! P${ev.by + 1} sends it back`);
  else if (ev.type === 'rimout') toast('RIMMED OUT');
}

async function boot(): Promise<void> {
  const selection = await createRendererWithFallback(
    canvas,
    { scene, camera, light, stats, logger },
    () => {
      const replacement = canvas.cloneNode(false) as HTMLCanvasElement;
      replacement.width = canvas.width; replacement.height = canvas.height;
      canvas.replaceWith(replacement); canvas = replacement; input.setCanvas(replacement);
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

  // ---------- lighting: street dusk rig (P2 preset) ----------
  light.direction = new Float32Array([0.72, -0.52, -0.45]);
  light.color = new Float32Array([1.0, 0.66, 0.42]);
  light.intensity = 1.75;
  light.skyColor = new Float32Array([0.30, 0.32, 0.48]);
  light.groundColor = new Float32Array([0.13, 0.11, 0.10]);
  light.ambientIntensity = 0.55;
  light.shadowCenter = new Float32Array([0, 1.2, 0]);
  light.shadowRadius = 9;

  // ---------- materials (canvas-composed textures; same recipe as P2 bench) ----------
  const TEX = '/assets/textures';
  const loadBitmap = async (url: string): Promise<ImageBitmap> => {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`texture ${url}: ${res.status}`);
    return createImageBitmap(await res.blob());
  };
  const asphalt = await loadBitmap(`${TEX}/Asphalt007_Color.png`);
  const asphaltNormal = await loadBitmap(`${TEX}/Asphalt007_NormalGL.png`);
  const asphaltRough = await loadBitmap(`${TEX}/Asphalt007_Roughness.png`);
  const courtCv = document.createElement('canvas');
  courtCv.width = 1024; courtCv.height = 768;
  {
    const ctx = courtCv.getContext('2d')!;
    for (let y = 0; y < courtCv.height; y += asphalt.height) for (let x = 0; x < courtCv.width; x += asphalt.width) ctx.drawImage(asphalt, x, y);
    ctx.fillStyle = 'rgba(24, 20, 34, 0.62)';
    ctx.fillRect(0, 0, courtCv.width, courtCv.height);
    ctx.strokeStyle = 'rgba(246, 232, 200, 0.95)';
    ctx.lineWidth = 9;
    const mPerX = courtCv.width / COURT.courtW, mPerZ = courtCv.height / COURT.courtD;
    // world (x, z) → canvas: u = (x + W/2)·mPerX, v = (z + D/2)·mPerZ; hoop at DEFAULT_HOOP
    const wx = (x: number) => (x + COURT.courtW / 2) * mPerX;
    const wz = (z: number) => (z + COURT.courtD / 2) * mPerZ;
    ctx.strokeRect(wx(-COURT.courtW / 2 + 0.3), wz(-COURT.courtD / 2 + 0.3), (COURT.courtW - 0.6) * mPerX, (COURT.courtD - 0.6) * mPerZ);
    // key + arc at the hoop end (rim x = DEFAULT_HOOP.rimCenter[0])
    const rimX = DEFAULT_HOOP.rimCenter[0];
    const keyW = 4.9 * mPerX, keyD = 5.8 * mPerZ;
    const keyCx = wx(rimX + 4.25 + 1.2);
    ctx.strokeRect(keyCx - keyW, wz(0) - keyD / 2, keyW, keyD);
    ctx.beginPath();
    ctx.arc(wx(rimX), wz(0), 6.75 * mPerX * 0.8, -Math.PI / 1.75, Math.PI / 1.75);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(wx(0), wz(0), 1.8 * mPerX, 0, Math.PI * 2);
    ctx.stroke();
  }
  const steelColor = await loadBitmap(`${TEX}/Metal049B_Color.png`);
  const steelNormal = await loadBitmap(`${TEX}/Metal049B_NormalGL.png`);
  const steelRough = await loadBitmap(`${TEX}/Metal049B_Roughness.png`);
  const paintedColor = await loadBitmap(`${TEX}/PaintedMetal005_Color.png`);
  const paintedNormal = await loadBitmap(`${TEX}/PaintedMetal005_NormalGL.png`);

  const courtMat = renderer.materials.fromBitmaps('court', await createImageBitmap(courtCv), { roughness: 0.92, metallic: 0.02, uvScale: 1, hasNormalMap: true, normalScale: 0.85, hasRoughnessMap: true }, asphaltNormal, asphaltRough);
  const steelMat = renderer.materials.fromBitmaps('steel', steelColor, { roughness: 0.38, metallic: 0.85, uvScale: 1.5, hasNormalMap: true, hasRoughnessMap: true }, steelNormal, steelRough);
  const boardMat = renderer.materials.fromBitmaps('backboard', paintedColor, { roughness: 0.55, metallic: 0.1, uvScale: 1.2, hasNormalMap: true, normalScale: 0.5 }, paintedNormal, undefined);
  const rimMat = renderer.materials.fromParams('rim', { baseColor: [0.82, 0.21, 0.09, 1], roughness: 0.35, metallic: 0.6 });
  const netMat = renderer.materials.fromParams('net', { baseColor: [0.92, 0.9, 0.85, 1], roughness: 0.9, metallic: 0 });
  const jerseyMat = renderer.materials.fromParams('jersey', { baseColor: [0.85, 0.55, 0.35, 1], roughness: 0.65, metallic: 0.05 });
  for (const m of [courtMat, steelMat, boardMat, rimMat, netMat, jerseyMat]) renderer.attachMaterial(m);

  const addMesh = (name: string, geom: { vertices: Float32Array; indices: Uint32Array }, mat: MaterialInstance, parent: ReturnType<Scene['node']>, castShadow = true) => {
    const mesh = renderer.createMesh(name, geom);
    const node = scene.node(name, parent);
    scene.add({ node, mesh, material: mat, castShadow });
    return node;
  };

  // ---------- court slab ----------
  addMesh('court', makePlane(COURT.courtW, COURT.courtD, 1), courtMat, scene.root, false);

  // ---------- hoop assembly built FROM DEFAULT_HOOP (sim ↔ visual single source) ----------
  const hoopRoot = scene.node('hoop-root');
  const rimC = DEFAULT_HOOP.rimCenter;
  const boardC = DEFAULT_HOOP.boardCenter;
  const pole = addMesh('pole', makeCylinder(0.09, COURT.poleHeight, 12), steelMat, hoopRoot);
  pole.setLocal(new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, boardC[0] - 1.35, COURT.poleHeight / 2, rimC[2], 1]));
  const arm = addMesh('arm', makeCylinder(0.06, 1.45, 10), steelMat, hoopRoot);
  arm.setLocal(new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, -1, 0, 0, 0, boardC[0] - 0.72, 3.35, rimC[2], 1]));
  const board = addMesh('backboard', makeBox(COURT.backboardThickness, COURT.backboardH, COURT.backboardW), boardMat, hoopRoot);
  board.setLocal(new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, boardC[0], boardC[1], boardC[2], 1]));
  addMesh('rim', makeTorus(COURT.rimRadius, COURT.rimTubeRadius, 28, 12), rimMat, hoopRoot)
    .setLocal(new Float32Array([1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, rimC[0], rimC[1], rimC[2], 1]));

  // ---------- verlet net (engine/phys) as a dynamic mesh (12 strands × 6 segments) ----------
  const netAnchors = Array.from({ length: 12 }, (_, i) => {
    const a = (i / 12) * Math.PI * 2;
    return { x: rimC[0] + Math.cos(a) * COURT.rimRadius, y: rimC[1], z: rimC[2] + Math.sin(a) * COURT.rimRadius };
  });
  const net = new VerletNet({ anchors: netAnchors, segments: 6, segLength: 0.42 / 6, iterations: 3 });
  const netRows = 7, netStrands = 12;
  const netXYZ = new Float32Array(net.positionCount * 3);
  const netPosArr = new Float32Array(net.positionCount * 8); // pos3 + normal3 + uv2
  const netIdx: number[] = [];
  for (let r = 0; r < netRows - 1; r++) {
    for (let s = 0; s < netStrands; s++) {
      const a = r * netStrands + s;
      const b = r * netStrands + (s + 1) % netStrands;
      const c = (r + 1) * netStrands + s;
      const d = (r + 1) * netStrands + (s + 1) % netStrands;
      netIdx.push(a, b, d, a, d, c);
    }
  }
  const netVertices = new Float32Array(netPosArr.length);
  {
    // initial write so the create-upload has sane data
    net.writePositions(netXYZ);
    for (let i = 0; i < net.positionCount; i++) {
      netVertices[i * 8] = netXYZ[i * 3]; netVertices[i * 8 + 1] = netXYZ[i * 3 + 1]; netVertices[i * 8 + 2] = netXYZ[i * 3 + 2];
      netVertices[i * 8 + 3] = 0; netVertices[i * 8 + 4] = 1; netVertices[i * 8 + 5] = 0;
      netVertices[i * 8 + 6] = 0; netVertices[i * 8 + 7] = 0;
    }
  }
  const netMesh = renderer.createMesh('net-dyn', {
    vertices: netVertices as unknown as Float32Array<ArrayBuffer>,
    indices: new Uint32Array(netIdx) as unknown as Uint32Array<ArrayBuffer>,
  });
  const netNode = scene.node('net', hoopRoot);
  scene.add({ node: netNode, mesh: netMesh, material: netMat, castShadow: false });
  let netMaxDisplace = 0;
  const netInit = new Float64Array(net.positionCount * 3);
  for (let i = 0; i < net.positionCount; i++) { netInit[i * 3] = net.points[i].x; netInit[i * 3 + 1] = net.points[i].y; netInit[i * 3 + 2] = net.points[i].z; }
  const writeNetVertices = (): void => {
    net.writePositions(netXYZ);
    for (let i = 0; i < net.positionCount; i++) {
      // running transient max: the net springs back after the ball passes, so measure per frame
      const d = Math.hypot(netXYZ[i * 3] - netInit[i * 3], netXYZ[i * 3 + 1] - netInit[i * 3 + 1], netXYZ[i * 3 + 2] - netInit[i * 3 + 2]);
      if (d > netMaxDisplace) netMaxDisplace = d;
      netPosArr[i * 8] = netXYZ[i * 3]; netPosArr[i * 8 + 1] = netXYZ[i * 3 + 1]; netPosArr[i * 8 + 2] = netXYZ[i * 3 + 2];
      // radial pseudo-normal for shading
      const ax = netAnchors[i % netStrands];
      let nx = netPosArr[i * 8] - ax.x, nz = netPosArr[i * 8 + 2] - ax.z;
      const l = Math.hypot(nx, nz) || 1;
      nx /= l; nz /= l;
      netPosArr[i * 8 + 3] = nx; netPosArr[i * 8 + 4] = 0.25; netPosArr[i * 8 + 5] = nz;
    }
    renderer.updateVertices(netMesh, netPosArr as unknown as Float32Array<ArrayBuffer>);
  };
  writeNetVertices();

  // ---------- ball ----------
  const ballMat = renderer.materials.fromParams('ballp3', { baseColor: [0.78, 0.42, 0.16, 1], roughness: 0.8, metallic: 0 });
  renderer.attachMaterial(ballMat);
  const ballNode = addMesh('ball', makeSphere(COURT.ballRadius, 20, 28), ballMat, scene.root);

  // ---------- UAL mannequin (P1), GPU-skinned, driven by PoseRuntime ----------
  const res = await fetch('/assets/models/ual-mannequin.glb');
  if (!res.ok) throw new Error(`model: ${res.status}`);
  const doc = parseGlb(new Uint8Array(await res.arrayBuffer()));
  const rawH = Math.max(0.001, doc.boundsMax[1] - doc.boundsMin[1]);
  const scale = Math.min(4, 1.8 / rawH);
  const cx = (doc.boundsMin[0] + doc.boundsMax[0]) / 2;
  const cz = (doc.boundsMin[2] + doc.boundsMax[2]) / 2;
  const charNode = scene.node('player0');
  const pose = new PoseRuntime(doc);
  let skinShared: SkinBinding | null = null;
  for (let pi = 0; pi < doc.meshes[0].primitives.length; pi++) {
    const prim = doc.meshes[0].primitives[pi];
    const { geom, skinPacked } = glbPrimitiveGeometry(prim);
    const mesh = skinPacked && pose.jointMatrices
      ? renderer.createSkinnedMesh(`c0p${pi}`, geom, skinPacked as unknown as Uint32Array<ArrayBuffer>)
      : renderer.createMesh(`c0p${pi}`, geom);
    const node = scene.node(`c0m${pi}`, charNode);
    if (skinPacked && pose.jointMatrices && !skinShared) {
      skinShared = renderer.createSkinBinding(pose.jointMatrices as unknown as Float32Array<ArrayBuffer>, 'jointsP3');
    }
    scene.add({ node, mesh, material: jerseyMat, castShadow: true, skinBinding: skinShared ?? undefined });
  }
  logger.info(`sandbox: mannequin skinned, ${doc.meshes[0].primitives.length} prims, joints=${pose.jointCount}`);

  // ---------- character transform + pose drive (preallocated matrices) ----------
  const charMat = new Float32Array(16);
  const setCharTransform = (x: number, z: number, fx: number, fz: number): void => {
    // UAL bind faces +X when yaw=0? measured: mesh forward proxy +X column (hipForward).
    // facing vector (fx, fz) → yaw = atan2(fx, fz) if mesh forward is +Z; we use +Z convention
    // verified visually in the P3 e2e (see evidence).
    const yaw = Math.atan2(fx, fz);
    const cos = Math.cos(yaw) * scale, sin = Math.sin(yaw) * scale;
    charMat[0] = cos; charMat[1] = 0; charMat[2] = sin; charMat[3] = 0;
    charMat[4] = 0; charMat[5] = scale; charMat[6] = 0; charMat[7] = 0;
    charMat[8] = -sin; charMat[9] = 0; charMat[10] = cos; charMat[11] = 0;
    charMat[12] = x - (cx * cos + cz * sin);
    charMat[13] = -doc.boundsMin[1] * scale;
    charMat[14] = z - (-cx * sin + cz * cos);
    charMat[15] = 1;
    charNode.setLocal(charMat);
  };

  const drive = {
    speed: 0, ballWorld: null as null | { x: number; y: number; z: number },
    aiming: false, shootFollow: null as null | { x: number; y: number; z: number }, lookAt: null as null | { x: number; y: number; z: number },
  };
  const lookTarget = { x: rimC[0], y: rimC[1], z: rimC[2] };

  // ---------- ball transform (interpolated) ----------
  const ballMatM = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  const setBallTransform = (x: number, y: number, z: number): void => {
    ballMatM[12] = x; ballMatM[13] = y; ballMatM[14] = z;
    ballNode.setLocal(ballMatM);
  };

  // ---------- engine/phys facade: registered steppers + court raycast collider ----------
  const phys = new PhysicsWorld();
  const simStepper = { step: (): void => { match.step(simInputs); handleEvent(); } };
  phys.registerStepper(simStepper);
  phys.registerCollider({ kind: 'plane', point: { x: 0, y: 0, z: 0 }, normal: { x: 0, y: 1, z: 0 } });

  // ---------- camera: orbit target follows P1 ----------
  camera.autoOrbit = false;
  camera.mode = 'orbit';
  camera.setTarget(2.2, 1.2, 0.4);
  camera.azimuth = Math.PI * 0.62;
  camera.elevation = 0.34;
  camera.radius = 7.4;
  hooks.cam = (az, el, r) => { camera.azimuth = az; camera.elevation = el; camera.radius = r; };

  // ---------- debug hooks ----------
  hooks.summary = () => ({
    tick: match.state.tick,
    hash: match.hash(),
    ball: [match.state.ball.x, match.state.ball.y, match.state.ball.z],
    players: match.state.players.map((p) => ({ x: p.x, z: p.z, fx: p.fx, fz: p.fz, charging: p.charging, charge: p.charge, locomotion: p.locomotion })),
    possession: match.state.possession,
    score: match.state.score,
    event: match.state.event,
  });
  hooks.readback = (w = 320, h = 240) => renderer.readback(w, h);
  hooks.photon = () => ({
    samples: photon.samples,
    mean: photon.samples.length ? photon.samples.reduce((a, b) => a + b, 0) / photon.samples.length : null,
    max: photon.samples.length ? Math.max(...photon.samples) : null,
  });
  let nanCount = 0;
  let longFrames = 0;
  let frames = 0;
  hooks.soak = () => ({ frames, nanCount, longFrames, netMaxDisplace, gcStalls: stats.gcStalls, ballY: match.state.ball.y, tick: match.state.tick });
  hooks.teleport = (x, z) => {
    const p = match.state.players[0];
    if (!Number.isFinite(x) || !Number.isFinite(z)) return false;
    p.x = x; p.z = z; p.vx = 0; p.vz = 0;
    return true;
  };
  hooks.teleportP2 = (x, z) => {
    const p = match.state.players[1];
    if (!Number.isFinite(x) || !Number.isFinite(z)) return false;
    p.x = x; p.z = z; p.vx = 0; p.vz = 0;
    return true;
  };
  // debug-only: drop the FREE ball through the rim center (verlet-net exercise, e2e)
  hooks.debugBallDrop = () => {
    const b = match.state.ball;
    // small offset: clears the rim tube (edge 0.08+0.1213 < 0.2126 inner radius) yet clips
    // the strand ring (rows ≥ 2) — a perfect center swish would miss the net entirely
    b.x = rimC[0] + 0.08; b.y = rimC[1] + 0.5; b.z = rimC[2];
    b.vx = 0; b.vy = -3.0; b.vz = 0; // no drift — the offset must persist through the fall
    match.state.possession = { kind: 'FREE' };
    return true;
  };
  hooks.queueP2 = (edges) => { Object.assign(p2Edges, edges); return true; };
  hooks.step = (n) => { for (let i = 0; i < n; i++) { buildTickInputs(); phys.step(TICK.dt); snapshotUpdate(); } };
  function snapshotUpdate(): void {
    prv.set(cur);
    snapshotInto(cur);
  }

  // ---------- HUD refs ----------
  const scoreEl = document.getElementById('score')!;
  const meterFill = document.getElementById('meterFill')!;

  // ---------- edge → pending queues + shoot release tracking ----------
  let prevShootHeld = false;
  const consumeFrameEdges = (): void => {
    // press edges from the input buffer (event-driven, catches sub-frame taps)
    for (const ev of input.consumeBuffer(50)) {
      if (ev.action in pendingEdges) pendingEdges[ev.action] = true;
    }
    // release edge for shoot (buffer only records presses)
    const held = input.isHeld('shoot');
    if (prevShootHeld && !held) pendingEdges.shootRelease = true;
    prevShootHeld = held;
  };

  // ---------- main loop ----------
  let acc = 0;
  let last = performance.now();
  snapshotInto(cur);
  prv.set(cur);
  const tick = (now: number) => {
    try {
      const dtFrame = Math.min(0.1, (now - last) / 1000);
      last = now;
      consumeFrameEdges();
      acc += dtFrame;
      let steps = 0;
      while (acc >= TICK.dt && steps < TICK.maxStepsPerFrame) {
        buildTickInputs();
        phys.step(TICK.dt); // → simStepper.step → match.step
        // net steps at SIM rate with the true substep ball position (no per-frame skips)
        const sb = match.state.ball;
        net.step(TICK.dt, { x: sb.x, y: sb.y, z: sb.z, radius: COURT.ballRadius, vx: sb.vx, vy: sb.vy, vz: sb.vz });
        snapshotUpdate();
        acc -= TICK.dt;
        steps++;
      }
      if (steps === TICK.maxStepsPerFrame && acc > TICK.dt) acc = 0; // clamp backlog

      // interpolated render state
      const a = Math.min(1, acc / TICK.dt);
      const bx = prv[0] + (cur[0] - prv[0]) * a;
      const by = prv[1] + (cur[1] - prv[1]) * a;
      const bz = prv[2] + (cur[2] - prv[2]) * a;
      setBallTransform(bx, by, bz);

      const p = match.state.players[0];
      const px = prv[6] + (cur[6] - prv[6]) * a;
      const pz = prv[7] + (cur[7] - prv[7]) * a;
      setCharTransform(px, pz, cur[10], cur[11]);

      // net render buffer refreshed at frame rate (physics already stepped at sim rate)
      writeNetVertices();

      // pose drive from REAL sim state
      const speed = Math.hypot(cur[8], cur[9]);
      drive.speed = speed;
      drive.ballWorld = { x: bx, y: by, z: bz };
      drive.aiming = p.charging;
      drive.lookAt = lookTarget;
      if (followT >= 0) {
        followT -= dtFrame;
        drive.shootFollow = { x: lookTarget.x, y: lookTarget.y + 0.15, z: lookTarget.z };
        if (followT < 0) drive.shootFollow = null;
      }
      if (match.state.possession.kind === 'SHOT' && followT < 0) followT = 0.45;
      pose.update(dtFrame, drive);
      if (skinShared) skinShared.dirty = true;

      // input→photon: first rendered frame where P1 moved ≥2 cm from the keydown position
      if (photon.pending && Number.isNaN(photon.pending.x)) { photon.pending.x = px; photon.pending.z = pz; }
      if (photon.pending && !Number.isNaN(photon.pending.x) && frames > 0) {
        const d = Math.hypot(px - photon.pending.x, pz - photon.pending.z);
        if (d > 0.02) {
          photon.samples.push(performance.now() - photon.pending.t0);
          photon.pending = null;
        }
      }

      // camera target follows the player
      camera.setTarget(px, 1.15, pz);

      // NaN watchdog (soak evidence)
      if (!Number.isFinite(bx) || !Number.isFinite(by) || !Number.isFinite(bz) || !Number.isFinite(px) || !Number.isFinite(pz)) nanCount++;

      // HUD
      scoreEl.textContent = `${match.state.score[0]} — ${match.state.score[1]}`;
      meterFill.style.width = `${Math.min(100, (p.charge / SHOOT.meterMaxCharge) * 100)}%`;
      if (toastTimer > 0) { toastTimer -= dtFrame; if (toastTimer <= 0) toastEl.style.opacity = '0'; }
      if (frames % 30 === 0) {
        document.getElementById('stats')!.textContent = `fps ${stats.fps | 0} · ${stats.draws} draws · ${stats.triangles} tris · sim ${match.state.tick}`;
      }

      renderer.render(dtFrame);
      frames++;
      if (stats.frameMs > 33) longFrames++;
    } catch (e) {
      hooks.error = String(e);
      logger.error('tick', String(e));
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);

  hooks.ready = true;
  document.body.setAttribute('data-sandbox', 'ok');
  logger.info('sandbox ready: sim 120 Hz + verlet net + pose runtime');
}

// charge sweet-band marker position (ideal charge = half meter)
{
  const ideal = (SHOOT.meterMaxCharge / 2 / SHOOT.meterMaxCharge) * 100;
  const win = (SHOOT.idealWindow / SHOOT.meterMaxCharge) * 100;
  const sweet = document.getElementById('meterSweet')!;
  sweet.style.left = `${ideal - win / 2}%`;
  sweet.style.width = `${win}%`;
}

boot().catch((e) => {
  hooks.error = String(e);
  logger.error('sandbox boot', String(e));
  logger.error('sandbox boot stack', (e as Error)?.stack?.slice(0, 1500) ?? 'no stack');
  document.body.setAttribute('data-sandbox', 'error');
});
