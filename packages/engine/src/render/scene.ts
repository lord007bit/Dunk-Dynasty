/** Scene graph (slim, dirty-flag transform hierarchy) + renderable registry. */

import { m4, m4Mul, Mat4 } from '../math';
import type { MaterialInstance } from './material';

export class SceneNode {
  readonly children: SceneNode[] = [];
  readonly localMatrix: Mat4;
  readonly worldMatrix: Mat4;
  name: string;
  private parent: SceneNode | null = null;
  private dirty = true;

  constructor(name: string, parent: SceneNode | null = null) {
    this.name = name;
    this.localMatrix = m4();
    this.worldMatrix = m4();
    if (parent) parent.addChild(this);
  }

  addChild(child: SceneNode): SceneNode {
    child.parent = this;
    this.children.push(child);
    return this;
  }
  getParent(): SceneNode | null { return this.parent; }

  setLocal(m: Mat4): void { this.localMatrix.set(m); this.dirty = true; }
  markDirty(): void { this.dirty = true; }

  /** Recompute world matrices where dirty (single pass; nodes assumed depth-ordered by construction). */
  updateWorld(force = false): void {
    if (this.dirty || force) {
      if (this.parent) m4Mul(this.worldMatrix, this.parent.worldMatrix, this.localMatrix);
      else this.worldMatrix.set(this.localMatrix);
      this.dirty = false;
      for (const c of this.children) c.markDirty();
    }
    for (const c of this.children) c.updateWorld();
  }
}

/** Joint-matrix binding: WebGPU uploads the optional storage buffer; WebGL2 CPU-skins from `data`. */
export interface SkinBinding {
  /** WebGPU storage buffer; absent on the WebGL2 fallback, which consumes `data` directly. */
  buffer?: GPUBuffer;
  /** joint matrices in mesh-local space, row-major 4×4 per joint (Animator.jointMatrices) */
  data: Float32Array<ArrayBuffer>;
  dirty: boolean;
}

export interface Renderable {
  node: SceneNode;
  mesh: MeshHandle;
  material: MaterialInstance;
  castShadow: boolean;
  /** present → rendered with the GPU-skinned pipeline (mesh must carry a skin vertex buffer) */
  skinBinding?: SkinBinding;
}

/** CPU-side mesh reference produced by asset/procedural paths (uploaded via MeshFactory). */
export interface MeshHandle { id: string; vertexCount: number; indexCount: number }

export class Scene {
  readonly root = new SceneNode('__root');
  readonly renderables: Renderable[] = [];

  node(name: string, parent: SceneNode | null = null): SceneNode { return new SceneNode(name, parent ?? this.root); }

  add(renderable: Renderable): Renderable { this.renderables.push(renderable); return renderable; }

  updateWorld(): void { this.root.updateWorld(true); }
}
