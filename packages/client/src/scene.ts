/** Phase-1 engine test scene: procedural geometry + imported GLB assets, deliberate lighting. */

import {
  Scene, SceneNode, type RenderBackend, type MaterialInstance, type MaterialFactoryLike, type GPUMesh, WebGL2Renderer,
  makePlane, makeBox, makeSphere, makeCapsule, makeCylinder, type GlbDocument, type GlbPrimitive, type MeshHandle,
} from '@dd/engine';

export interface SceneRefs {
  helmet: SceneNode;
  boxNode: SceneNode;
  sphereMetal: SceneNode;
  sphereRough: SceneNode;
  capsule: SceneNode;
  cylinder: SceneNode;
}

/** interleave GLB primitive into the engine's 8-float vertex layout */
function interleave(p: GlbPrimitive): { vertices: Float32Array; indices: Uint32Array } {
  const n = p.positions.length / 3;
  const out = new Float32Array(n * 8);
  for (let i = 0; i < n; i++) {
    out[i*8+0] = p.positions[i*3+0];
    out[i*8+1] = p.positions[i*3+1];
    out[i*8+2] = p.positions[i*3+2];
    out[i*8+3] = p.normals[i*3+0];
    out[i*8+4] = p.normals[i*3+1];
    out[i*8+5] = p.normals[i*3+2];
    out[i*8+6] = p.uvs ? p.uvs[i*2+0] : 0;
    out[i*8+7] = p.uvs ? p.uvs[i*2+1] : 0;
  }
  return { vertices: out, indices: p.indices };
}

function addMesh(
  renderer: RenderBackend, scene: Scene, name: string, vertices: Float32Array, indices: Uint32Array,
  material: MaterialInstance, parent: SceneNode, castShadow = true,
): { node: SceneNode; handle: MeshHandle } {
  const handle = renderer.createMesh(name, { vertices, indices });
  const node = scene.node(name, parent);
  scene.add({ node, mesh: handle, material, castShadow });
  return { node, handle };
}

/** Re-upload retained GPU mesh CPU data after a WebGPU device loss into the WebGL2 backend. */
export function migrateSceneMeshesToWebGL(scene: Scene, renderer: WebGL2Renderer): void {
  for (const renderable of scene.renderables) {
    const previous = renderable.mesh as MeshHandle & Partial<GPUMesh>;
    if (!previous.cpuVertices || !previous.cpuIndices) throw new Error(`mesh ${previous.id} has no retained CPU data for fallback`);
    const geometry = { vertices: previous.cpuVertices, indices: previous.cpuIndices };
    renderable.mesh = previous.cpuSkinPacked
      ? renderer.createSkinnedMesh(previous.id, geometry, previous.cpuSkinPacked)
      : renderer.createMesh(previous.id, geometry);
    renderer.attachMaterial(renderable.material);
  }
}

export function buildScene(
  scene: Scene,
  renderer: RenderBackend,
  mats: {
    ground: MaterialInstance; metal: MaterialInstance; rough: MaterialInstance;
    accent: MaterialInstance; pedestal: MaterialInstance; helmet: MaterialInstance; box: MaterialInstance;
  },
  helmetDoc: GlbDocument | null,
  boxDoc: GlbDocument | null,
): SceneRefs {
  const root = scene.root;

  // ground: 16×16 m checker plane
  const groundGeo = makePlane(16, 16, 8);
  addMesh(renderer, scene, 'ground', groundGeo.vertices, groundGeo.indices, mats.ground, root, false);

  // pedestal under helmet
  const pedestal = addMesh(renderer, scene, 'pedestal', makeCylinder(0.9, 0.35, 32).vertices, makeCylinder(0.9, 0.35, 32).indices, mats.pedestal, root).node;
  pedestal.setLocal(new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0.175,0,1]));

  // helmet: imported GLB (first mesh primitive)
  const helmetRoot = scene.node('helmet-root', root);
  helmetRoot.setLocal(new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0.36,0,1]));
  let helmet: SceneNode = helmetRoot;
  if (helmetDoc && helmetDoc.meshes.length > 0) {
    const mesh = helmetDoc.meshes[0];
    let k = 0;
    for (const prim of mesh.primitives) {
      const { vertices, indices } = interleave(prim);
      const mat = k === 0 ? mats.helmet : mats.accent;
      const { node } = addMesh(renderer, scene, `helmet-prim${k}`, vertices, indices, mat, helmetRoot);
      if (k === 0) helmet = node;
      k++;
    }
    // fit: helmet spans ~±0.5 → scale to sit nicely on pedestal
    helmet.setLocal((() => { const m = new Float32Array(16); m[0]=0.9; m[5]=0.9; m[10]=0.9; m[15]=1; return m; })());
  } else {
    const { node } = addMesh(renderer, scene, 'helmet-fallback', makeBox(0.8, 0.8, 0.8).vertices, makeBox(0.8, 0.8, 0.8).indices, mats.accent, helmetRoot);
    helmet = node;
  }

  // imported Box GLB floating at the side
  const boxNode = scene.node('box-glb', root);
  {
    let built = false;
    if (boxDoc && boxDoc.meshes.length > 0) {
      const prim = boxDoc.meshes[0].primitives[0];
      const { vertices, indices } = interleave(prim);
      addMesh(renderer, scene, 'box-glb-mesh', vertices, indices, mats.box, boxNode);
      built = true;
    }
    if (!built) addMesh(renderer, scene, 'box-fallback', makeBox(0.6,0.6,0.6).vertices, makeBox(0.6,0.6,0.6).indices, mats.box, boxNode);
    // transform: scale, lift, offset to (-2.6, 1.5, -1.5), slow spin handled in main
    const m = new Float32Array([0.8,0,0,0, 0,0.8,0,0, 0,0,0.8,0, -2.6,1.5,-1.5,1]);
    boxNode.setLocal(m);
  }

  // procedural spheres (metal + rough)
  const sph = makeSphere(0.55, 24, 32);
  const sphereMetal = addMesh(renderer, scene, 'sphere-metal', sph.vertices, sph.indices, mats.metal, root).node;
  sphereMetal.setLocal((() => { const m = new Float32Array(16); m[0]=1; m[5]=1; m[10]=1; m[15]=1; m[12]=2.6; m[13]=0.62; m[14]=-1.2; return m; })());
  const sphereRough = addMesh(renderer, scene, 'sphere-rough', sph.vertices, sph.indices, mats.rough, root).node;
  sphereRough.setLocal((() => { const m = new Float32Array(16); m[0]=1; m[5]=1; m[10]=1; m[15]=1; m[12]=2.4; m[13]=0.62; m[14]=1.4; return m; })());

  // capsule + accent cube for material variety
  const cap = makeCapsule(0.3, 1.0, 18, 8);
  const capsule = addMesh(renderer, scene, 'capsule', cap.vertices, cap.indices, mats.accent, root).node;
  capsule.setLocal((() => { const m = new Float32Array(16); m[0]=1; m[5]=1; m[10]=1; m[15]=1; m[12]=-2.3; m[13]=0.85; m[14]=1.6; m[5]=1; return m; })());
  const boxGeo = makeBox(0.7, 0.7, 0.7);
  const cylinder = addMesh(renderer, scene, 'cube-accent', boxGeo.vertices, boxGeo.indices, mats.accent, root).node;
  cylinder.setLocal((() => { const m = new Float32Array(16); m[0]=1; m[5]=1; m[10]=1; m[15]=1; m[12]=-2.2; m[13]=0.45; m[14]=-1.7; return m; })());

  return { helmet, boxNode, sphereMetal, sphereRough, capsule, cylinder };
}

export interface SceneMaterials {
  ground: MaterialInstance; metal: MaterialInstance; rough: MaterialInstance;
  accent: MaterialInstance; pedestal: MaterialInstance; helmet: MaterialInstance; box: MaterialInstance;
}

export function materialsFor(renderer: RenderBackend, factory: MaterialFactoryLike, images: { helmetBase: ImageBitmap | null; boxBase: ImageBitmap | null }, boxColor?: [number, number, number, number]): SceneMaterials {
  const ground = factory.fromImageData('ground-checker', factory.makeChecker(512, 512, 8, [0.78,0.78,0.76], [0.30,0.32,0.35]), { uvScale: 2, roughness: 0.55, metallic: 0.0 });
  const metal = factory.fromParams('sphere-metal', { baseColor: [0.95, 0.62, 0.25, 1], metallic: 0.95, roughness: 0.18 });
  const rough = factory.fromParams('sphere-rough', { baseColor: [0.28, 0.44, 0.86, 1], metallic: 0.02, roughness: 0.85 });
  const accent = factory.fromParams('accent', { baseColor: [0.9, 0.28, 0.22, 1], metallic: 0.15, roughness: 0.45 });
  const pedestal = factory.fromParams('pedestal', { baseColor: [0.55, 0.56, 0.6, 1], metallic: 0.4, roughness: 0.35 });
  const helmet = images.helmetBase
    ? factory.fromBitmap('helmet-base', images.helmetBase, { metallic: 0.45, roughness: 0.4 })
    : factory.fromParams('helmet-fallback', { baseColor: [1, 0.2, 0.8, 1], metallic: 0.5, roughness: 0.4 });
  const box = images.boxBase
    ? factory.fromBitmap('box-base', images.boxBase, { metallic: 0.1, roughness: 0.6 })
    : factory.fromParams('box-fallback', { baseColor: boxColor ?? [0.2, 0.85, 0.4, 1], metallic: 0.1, roughness: 0.6 });
  for (const m of [ground, metal, rough, accent, pedestal, helmet, box]) renderer.attachMaterial(m);
  return { ground, metal, rough, accent, pedestal, helmet, box };
}
