/** Explicit per-frame limits shared by both render backends. */
export const MAX_RENDERABLE_OBJECTS = 240;
export const OBJECT_UNIFORM_SLICE_BYTES = 256;
export const UNIFORM_RING_BLOCK_BYTES = 128 * 1024;

export function boundedRenderableCount(total: number, limit = MAX_RENDERABLE_OBJECTS): number {
  if (!Number.isInteger(total) || total < 0) throw new RangeError('renderable count must be a non-negative integer');
  if (!Number.isInteger(limit) || limit < 0) throw new RangeError('renderable limit must be a non-negative integer');
  return Math.min(total, limit);
}

/** Shadow and forward passes each need one aligned object-uniform slice per rendered object. */
export function uniformBytesForPasses(shadowObjects: number, forwardObjects: number): number {
  if (!Number.isInteger(shadowObjects) || shadowObjects < 0 || !Number.isInteger(forwardObjects) || forwardObjects < 0) {
    throw new RangeError('pass object counts must be non-negative integers');
  }
  return (shadowObjects + forwardObjects) * OBJECT_UNIFORM_SLICE_BYTES;
}
