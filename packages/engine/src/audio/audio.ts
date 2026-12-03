/** Minimal audio infrastructure (P1): context lifecycle, first-gesture unlock, master bus, one-shots. */

export type AudioState = 'uninitialized' | 'locked' | 'suspended';

export class AudioSystem {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private buffers = new Map<string, AudioBuffer>();
  private voices = 0;
  maxVoices = 8;
  state: AudioState = 'uninitialized';
  masterVolume = 0.8;

  /** must be called from a user gesture (browser autoplay policy) */
  async unlock(): Promise<AudioState> {
    if (this.state === 'locked') return this.state;
    if (!this.ctx) {
      const Ctor = (window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext);
      if (!Ctor) return this.state;
      this.ctx = new Ctor();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.masterVolume;
      this.master.connect(this.ctx.destination);
    }
    await this.ctx.resume();
    this.state = this.ctx.state === 'running' ? 'locked' : 'suspended';
    return this.state;
  }

  /** decode asset bytes; fails loudly but never throws */
  async load(name: string, bytes: ArrayBuffer): Promise<boolean> {
    if (!this.ctx) { this.ctx = new AudioContext(); } // ctx allowed before gesture for decoding
    try {
      const buf = await this.ctx.decodeAudioData(bytes);
      this.buffers.set(name, buf);
      return true;
    } catch {
      return false;
    }
  }

  play(name: string, volume = 1, rate = 1): boolean {
    if (!this.ctx || !this.master || this.state !== 'locked') return false;
    const buf = this.buffers.get(name);
    if (!buf || this.voices >= this.maxVoices) return false;
    const src = this.ctx.createBufferSource();
    const g = this.ctx.createGain();
    g.gain.value = volume;
    src.buffer = buf;
    src.playbackRate.value = rate;
    src.connect(g); g.connect(this.master);
    src.onended = () => { this.voices--; };
    src.start();
    this.voices++;
    return true;
  }

  setMasterVolume(v: number): void {
    this.masterVolume = Math.max(0, Math.min(1, v));
    if (this.master) this.master.gain.value = this.masterVolume;
  }

  get loadedCount(): number { return this.buffers.size; }
  get voiceCount(): number { return this.voices; }

  dispose(): void { this.ctx?.close().catch(() => {}); this.ctx = null; this.state = 'uninitialized'; }
}
