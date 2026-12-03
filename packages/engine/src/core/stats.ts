/** Stats registry: counters + timers surfaced by the diagnostics HUD and perf scripts. */

export class Stats {
  private counters = new Map<string, number>();
  private gauges = new Map<string, number>();
  frameMs = 0;            // last frame wall time (ms)
  frameMsAvg = 0;         // EMA
  frameMsMax = 0;         // max over the HUD window
  simMs = 0;
  renderMs = 0;
  fps = 0;
  draws = 0;              // per frame (renderer resets)
  triangles = 0;          // per frame
  pipelines = 0;
  gcStalls = 0;           // frames with main-thread stall > 4ms over budget window
  private fpsFrames = 0;
  private fpsTime = 0;
  hudWindowMs = 500;

  count(name: string, delta = 1): number { const v = (this.counters.get(name) ?? 0) + delta; this.counters.set(name, v); return v; }
  counter(name: string): number { return this.counters.get(name) ?? 0; }
  gauge(name: string, value: number): void { this.gauges.set(name, value); }
  getGauge(name: string): number { return this.gauges.get(name) ?? 0; }

  /** call once per rendered frame */
  frame(frameMs: number, now: number): void {
    this.frameMs = frameMs;
    this.frameMsAvg = this.frameMsAvg === 0 ? frameMs : this.frameMsAvg * 0.9 + frameMs * 0.1;
    if (frameMs > this.frameMsMax) this.frameMsMax = frameMs;
    this.fpsFrames++;
    if (now - this.fpsTime >= this.hudWindowMs) {
      const dt = (now - this.fpsTime) / 1000;
      this.fps = this.fpsFrames / dt;
      if (this.frameMsMax > 4 + 16.7) this.gcStalls++; // stall window ended with a big frame
      this.fpsFrames = 0; this.fpsTime = now; this.frameMsMax = 0;
    }
  }
  snapshot(): Record<string, number | string> {
    const out: Record<string, number | string> = {
      fps: Math.round(this.fps * 10) / 10,
      frameMsAvg: Math.round(this.frameMsAvg * 100) / 100,
      frameMs: Math.round(this.frameMs * 100) / 100,
      simMs: Math.round(this.simMs * 100) / 100,
      renderMs: Math.round(this.renderMs * 100) / 100,
      draws: this.draws, triangles: this.triangles, pipelines: this.pipelines,
      gcStalls: this.gcStalls,
    };
    for (const [k, v] of this.counters) out['c:' + k] = v;
    for (const [k, v] of this.gauges) out['g:' + k] = Math.round(v * 100) / 100;
    return out;
  }
}
