/**
 * packages/sim — deterministic basketball simulation (shared client/server).
 * Phase 3: ball/contact/quant constants + MatchState born; possession/shoot/defense/match/replay
 * land this phase. HARD RULE (ESLint-enforced): no platform APIs — runs identically in
 * browser and Node. Determinism contract: float64 only, no transcendentals in state paths.
 */

export * from './constants';
export * from './quant';
export * from './state';
export * from './contact';
export * from './ball';
export * from './player';
export * from './possession';
export * from './shoot';
export * from './defense';
export * from './match';
export * from './replay';
export * from './rng';
export * from './rules';
export * from './ai';
export * from './game';
export * from './netstate';
