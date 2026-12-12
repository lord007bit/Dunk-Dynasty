/** Backend-neutral surface consumed by client scene construction and lifecycle code. */

import type { GeometryData } from '../assets/procedural';
import type { MaterialFactoryLike, MaterialInstance } from './material';
import type { DebugDraw } from './debug';
import type { MeshHandle, SkinBinding } from './scene';

export interface RendererLossInfo {
  backend: 'webgpu';
  reason: string;
  message: string;
}

export interface RenderBackend {
  readonly materials: MaterialFactoryLike;
  readonly debug: DebugDraw;
  readonly deviceLabel: string;
  /** Resolves on an unrecoverable WebGPU device loss; null for a context-restoring WebGL2 backend. */
  readonly deviceLost: Promise<RendererLossInfo> | null;
  readonly isDestroyed: boolean;
  readonly objectCount: number;
  attachMaterial(material: MaterialInstance): void;
  createMesh(id: string, geometry: GeometryData): MeshHandle;
  createSkinnedMesh(id: string, geometry: GeometryData, skinPacked: Uint32Array<ArrayBuffer>): MeshHandle;
  createSkinBinding(data: Float32Array<ArrayBuffer>, label?: string): SkinBinding;
  updateVertices(mesh: MeshHandle, vertices: Float32Array<ArrayBuffer>, byteOffset?: number): void;
  resize(width: number, height: number): void;
  render(frameDt: number): number;
  readback(width?: number, height?: number): Promise<{ mean: number; sd: number; width: number; height: number }>;
  destroy(): void;
}
