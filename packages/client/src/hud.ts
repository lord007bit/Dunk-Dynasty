/** Diagnostics HUD: DOM overlay updated at 2 Hz (never per-frame style writes). */

import { Stats } from '@dd/engine';

export interface HudSources {
  stats: Stats;
  adapter: () => string;
  rendererMode: () => 'webgpu' | 'webgl2' | 'no-renderer';
  objectCount: () => number;
  audio: () => string;
  lastAction: () => string;
  net: () => { rtt: number | null; status: string };
  camMode: () => string;
}

export class Hud {
  private body: HTMLElement | null;
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(private sources: HudSources) {
    this.body = document.getElementById('hud-body');
  }

  start(): void {
    this.update();
    this.timer = setInterval(() => this.update(), 500);
  }
  stop(): void { if (this.timer) clearInterval(this.timer); this.timer = null; }

  private esc(s: string): string { return s.replace(/&/g, '&amp;').replace(/</g, '&lt;'); }

  private update(): void {
    if (!this.body) return;
    const s = this.sources.stats.snapshot();
    const mem = (performance as unknown as { memory?: { usedJSHeapSize: number; jsHeapSizeLimit: number } }).memory;
    const net = this.sources.net();
    const fps = s.fps as number;
    const rendererMode = this.sources.rendererMode();
    const rows: Array<[string, string, string?]> = [
      ['renderer', rendererMode, rendererMode === 'no-renderer' ? 'bad' : 'good'],
      ['gpu', this.esc(this.sources.adapter() || '—')],
      ['fps', String(fps), fps >= 30 ? 'good' : fps > 0 ? '' : 'bad'],
      ['frame ms', `${s.frameMsAvg} avg / ${s.frameMs} last`],
      ['sim / render ms', `${s.simMs} / ${s.renderMs}`],
      ['draw calls', String(s.draws)],
      ['triangles', String(s.triangles)],
      ['objects', String(this.sources.objectCount())],
      ['pipelines', String(s.pipelines)],
      ['audio', this.esc(this.sources.audio())],
      ['input', this.esc(this.sources.lastAction() || '—')],
      ['camera', this.esc(this.sources.camMode())],
      ['ws', net.status + (net.rtt !== null ? ` · ${net.rtt} ms` : ''), net.status === 'connected' ? 'good' : 'bad'],
      ['gc stalls', String(s.gcStalls)],
    ];
    if (mem) rows.push(['heap', `${Math.round(mem.usedJSHeapSize / 1048576)} / ${Math.round(mem.jsHeapSizeLimit / 1048576)} MB`]);
    this.body.innerHTML = rows.map(([k, v, cls]) => `<div class="row"><span>${k}</span><span class="${cls ?? ''}">${v}</span></div>`).join('');
  }
}
