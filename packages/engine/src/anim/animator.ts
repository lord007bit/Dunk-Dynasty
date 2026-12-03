/**
 * Animator — plays a glTF clip against a parsed document: updates node TRS values, recomposes
 * local matrices, and (for skinned documents) computes joint matrices for GPU upload.
 * P2 scope: single-clip playback + looping + wrap; blend trees/crossfade arrive in P3.
 */

import { sampleSampler, wrapTime } from './clip';
import { computeGlobalMatrices, computeJointMatrices, composeNodeLocal } from './skin';
import type { GlbDocument, AnimClip } from '../assets/glb';

export interface AnimatorOptions {
  loop?: boolean;
  speed?: number;
}

export class Animator {
  readonly doc: GlbDocument;
  private globals: Float32Array;
  private dirtySet: Set<number>;
  clip: AnimClip | null = null;
  time = 0;
  loop = true;
  speed = 1;
  playing = false;
  /** name of the currently-played clip ('' when none) */
  current = '';
  /** joint matrices for GPU upload (16 × joints of the bound skin) */
  jointMatrices: Float32Array | null = null;
  private jointScratch: Float32Array;
  private skinIndex: number;

  constructor(doc: GlbDocument, opts: AnimatorOptions = {}) {
    this.doc = doc;
    this.loop = opts.loop ?? true;
    this.speed = opts.speed ?? 1;
    this.globals = new Float32Array(doc.nodes.length * 16);
    this.dirtySet = new Set<number>();
    this.skinIndex = doc.skins.length > 0 ? 0 : -1;
    this.jointScratch = this.skinIndex >= 0
      ? new Float32Array(doc.skins[this.skinIndex].joints.length * 16)
      : new Float32Array(0);
    if (this.skinIndex >= 0) this.jointMatrices = this.jointScratch;
    // initial full pass (bind pose → globals)
    computeGlobalMatrices(doc, this.globals);
  }

  play(clipName: string, restart = false): boolean {
    const clip = this.doc.clips.find((c) => c.name === clipName);
    if (!clip) return false;
    this.clip = clip;
    this.current = clip.name;
    if (restart) this.time = 0;
    this.playing = true;
    return true;
  }
  stop(): void { this.playing = false; }

  get duration(): number { return this.clip?.duration ?? 0; }

  /** advance by dt seconds; applies channels + updates matrices */
  update(dt: number): void {
    if (this.clip && this.playing) {
      this.time += dt * this.speed;
      if (this.loop) this.time = wrapTime(this.time, this.clip.duration);
      else this.time = Math.min(this.time, this.clip.duration);
    }
    this.evaluate(this.time);
  }

  /** evaluate at an explicit time (deterministic; no time mutation) */
  evaluate(t: number): void {
    if (!this.clip) return;
    const dirty = this.dirtySet;
    dirty.clear();
    for (const ch of this.clip.channels) {
      const node = this.doc.nodes[ch.node];
      if (!node?.trs) continue;
      const tmp = this.scratch4;
      sampleSampler(ch.sampler, t, tmp, ch.property === 'rotation');
      const trs = node.trs;
      const target = ch.property === 'translation' ? trs.translation : ch.property === 'rotation' ? trs.rotation : trs.scale;
      for (let c = 0; c < ch.sampler.dim; c++) target[c] = tmp[c];
      dirty.add(ch.node);
      composeNodeLocal(this.doc, ch.node, node.localMatrix as unknown as Float32Array<ArrayBuffer>);
    }
    // recompute globals for dirty nodes + descendants
    computeGlobalMatrices(this.doc, this.globals, dirty);
    if (this.skinIndex >= 0) {
      computeJointMatrices(this.doc, this.doc.skins[this.skinIndex], this.globals, this.jointScratch);
    }
  }

  /** bind-pose globals (no animation) — for static placement/debug */
  evaluateBindPose(): void {
    computeGlobalMatrices(this.doc, this.globals);
    if (this.skinIndex >= 0) computeJointMatrices(this.doc, this.doc.skins[this.skinIndex], this.globals, this.jointScratch);
  }

  /** global matrix of a node (after latest evaluate) */
  globalOf(nodeIndex: number): Float32Array { return this.globals.subarray(nodeIndex * 16, nodeIndex * 16 + 16); }

  private scratch4 = new Float32Array(4);
}
