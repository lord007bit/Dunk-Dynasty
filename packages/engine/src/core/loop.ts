/**
 * Engine loop — fixed-timestep simulation decoupled from render ("Fix Your Timestep" pattern,
 * see .skills/ecs-game-loop-determinism). Clock/rAF injectable for deterministic tests.
 */

export type SimSystem = (dt: number, tick: number) => void;
export type FrameSystem = (alpha: number, frameDt: number) => void;

export interface LoopOptions {
  fixedDt?: number;        // simulation step (seconds). Default 1/120
  maxStepsPerFrame?: number; // spiral-of-death clamp. Default 5
  now?: () => number;      // ms clock. Default performance.now (browser) / Date.now
  raf?: (cb: (t: number) => void) => void; // frame scheduler. Default requestAnimationFrame
  onFrame?: (frameMs: number) => void;
}

export class EngineLoop {
  readonly fixedDt: number;
  readonly maxSteps: number;
  private readonly now: () => number;
  private readonly raf: ((cb: (t: number) => void) => void) | null;
  private readonly onFrameCb: ((frameMs: number) => void) | undefined;

  private simSystems: SimSystem[] = [];
  private frameSystems: FrameSystem[] = [];
  private acc = 0;
  private tick = 0;
  private lastNow = 0;
  private running = false;
  private rafHandle: number | ReturnType<typeof setTimeout> = 0;

  // diagnostics
  lastFrameDt = 0;
  stepsLastFrame = 0;
  alpha = 0;

  constructor(opts: LoopOptions = {}) {
    this.fixedDt = opts.fixedDt ?? 1 / 120;
    this.maxSteps = opts.maxStepsPerFrame ?? 5;
    this.now = opts.now ?? (typeof performance !== 'undefined' ? () => performance.now() : () => Date.now());
    this.raf = opts.raf ?? (typeof requestAnimationFrame !== 'undefined' ? requestAnimationFrame.bind(globalThis) : null);
    this.onFrameCb = opts.onFrame;
  }

  addSim(fn: SimSystem): () => void { this.simSystems.push(fn); return () => { const i = this.simSystems.indexOf(fn); if (i >= 0) this.simSystems.splice(i, 1); }; }
  addFrame(fn: FrameSystem): () => void { this.frameSystems.push(fn); return () => { const i = this.frameSystems.indexOf(fn); if (i >= 0) this.frameSystems.splice(i, 1); }; }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.lastNow = this.now();
    this.acc = 0;
    if (this.raf) {
      const cb = (t: number) => { if (!this.running) return; this.advance(t); this.rafHandle = (this.raf!(cb) as unknown as number) ?? 0; };
      this.rafHandle = (this.raf(cb) as unknown as number) ?? 0;
    }
  }
  stop(): void {
    this.running = false;
    if (this.rafHandle && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(this.rafHandle as number);
  }
  get isRunning(): boolean { return this.running; }
  get currentTick(): number { return this.tick; }

  /** One rendered frame; `nowMs` optional for tests. Returns frame wall time (ms). */
  advance(nowMs?: number): number {
    if (!this.running) return 0;
    const t0 = this.now();
    const now = nowMs ?? this.now();
    let frameDt = (now - this.lastNow) / 1000;
    this.lastNow = now;
    if (frameDt > 0.25) frameDt = 0.25;   // tab-return spike guard
    this.lastFrameDt = frameDt;
    this.acc += frameDt;
    let steps = 0;
    while (this.acc >= this.fixedDt && steps < this.maxSteps) {
      const dt = this.fixedDt;
      this.tick++;
      for (const fn of this.simSystems) fn(dt, this.tick);
      this.acc -= dt;
      steps++;
    }
    this.stepsLastFrame = steps;
    this.alpha = Math.min(this.acc / this.fixedDt, 1);
    for (const fn of this.frameSystems) fn(this.alpha, frameDt);
    const frameMs = this.now() - t0;
    this.onFrameCb?.(frameMs);
    return frameMs;
  }

  /** Test helper: run exactly n fixed steps ignoring frame scheduling. */
  pumpSteps(n: number): void {
    for (let i = 0; i < n; i++) { this.tick++; for (const fn of this.simSystems) fn(this.fixedDt, this.tick); }
    this.acc = 0;
  }
}
