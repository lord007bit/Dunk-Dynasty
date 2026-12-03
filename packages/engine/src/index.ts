/** DD Engine public facade. Dependency law: engine never imports client/server/sim (ESLint-enforced). */

export * from './math';
export * from './core';
export * from './assets';
export * from './render';
export * from './input';
export * from './audio';
export * from './platform';
export * from './anim';

// ---- Phase 3: physics services (generic; game dynamics live in packages/sim) ----
export * from './phys';

// ---- Facade stubs for later phases (interfaces only — Phase-2/3/5 implement these) ----

/** Phase 2/3: skeletal animation runtime (blend trees, IK, GPU skinning). */
export interface AnimationFacade {
  /** load clips from a GLB document; returns clip ids */
  loadClips(doc: unknown): string[];
  /** placeholder — implemented in P2/P3 */
  readonly version: string;
}

/** Phase 3: physics integration layer (fixed-step, analytic shapes). */
export interface PhysicsFacade {
  /** placeholder — implemented in P3 */
  readonly version: string;
}

/** Phase 5: net transport + codec + prediction (server stub exists in P1 dev server). */
export interface NetFacade {
  /** placeholder — implemented in P5 */
  readonly version: string;
}

export const ENGINE_VERSION = '0.1.0-phase1';
