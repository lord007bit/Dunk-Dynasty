/** Debug draw: CPU-built line list flushed as one draw call (positions+colors, 24 B stride). */

import { AABB, Mat4, Vec3 } from '../math';

const MAX_VERTS = 16384; // 8192 lines/frame
const STRIDE = 6; // 3 pos + 3 col floats

export class DebugDraw {
  readonly vertexBuffer: GPUBuffer | null;
  enabled = true;
  private data: Float32Array<ArrayBuffer>;
  private count = 0; // floats written

  constructor(device: GPUDevice | null) {
    this.data = new Float32Array(MAX_VERTS * STRIDE);
    this.vertexBuffer = device
      ? device.createBuffer({ size: this.data.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST, label: 'debug-lines' })
      : null;
  }

  begin(): void { this.count = 0; }

  private push(x: number, y: number, z: number, r: number, g: number, b: number): void {
    if (this.count + STRIDE > this.data.length) return;
    const o = this.count;
    this.data[o] = x; this.data[o+1] = y; this.data[o+2] = z; this.data[o+3] = r; this.data[o+4] = g; this.data[o+5] = b;
    this.count += STRIDE;
  }

  line(a: Vec3, b: Vec3, color: [number, number, number]): void {
    this.push(a[0], a[1], a[2], color[0], color[1], color[2]);
    this.push(b[0], b[1], b[2], color[0], color[1], color[2]);
  }

  box(min: Vec3, max: Vec3, color: [number, number, number]): void {
    const [x0, y0, z0] = [min[0], min[1], min[2]];
    const [x1, y1, z1] = [max[0], max[1], max[2]];
    const c = color;
    const L = (a: [number,number,number], b: [number,number,number]) => this.line(new Float32Array(a), new Float32Array(b), c);
    L([x0,y0,z0],[x1,y0,z0]); L([x1,y0,z0],[x1,y1,z0]); L([x1,y1,z0],[x0,y1,z0]); L([x0,y1,z0],[x0,y0,z0]);
    L([x0,y0,z1],[x1,y0,z1]); L([x1,y0,z1],[x1,y1,z1]); L([x1,y1,z1],[x0,y1,z1]); L([x0,y1,z1],[x0,y0,z1]);
    L([x0,y0,z0],[x0,y0,z1]); L([x1,y0,z0],[x1,y0,z1]); L([x1,y1,z0],[x1,y1,z1]); L([x0,y1,z0],[x0,y1,z1]);
  }

  aabb(a: AABB, color: [number, number, number]): void { this.box(a.min, a.max, color); }

  axes(pos: Vec3, len = 0.5): void {
    this.push(pos[0], pos[1], pos[2], 1, 0, 0); this.push(pos[0]+len, pos[1], pos[2], 1, 0, 0);
    this.push(pos[0], pos[1], pos[2], 0, 1, 0); this.push(pos[0], pos[1]+len, pos[2], 0, 1, 0);
    this.push(pos[0], pos[1], pos[2], 0.2, 0.4, 1); this.push(pos[0], pos[1], pos[2]+len, 0.2, 0.4, 1);
  }

  grid(y: number, step: number, extent: number, color: [number, number, number]): void {
    const n = Math.round(extent / step);
    for (let i = -n; i <= n; i++) {
      this.push(i*step, y, -extent, color[0], color[1], color[2]); this.push(i*step, y, extent, color[0], color[1], color[2]);
      this.push(-extent, y, i*step, color[0], color[1], color[2]); this.push(extent, y, i*step, color[0], color[1], color[2]);
    }
  }

  /** vertex count to draw this frame */
  get vertexCount(): number { return this.count / STRIDE; }
  get vertexFloatCount(): number { return this.count; }
  get vertexData(): Float32Array<ArrayBuffer> { return this.data; }
  get isEmpty(): boolean { return this.count === 0; }

  /** upload CPU data for this frame */
  flush(device: GPUDevice): void {
    if (this.vertexBuffer && this.count > 0) device.queue.writeBuffer(this.vertexBuffer, 0, this.data, 0, this.count);
  }

  destroy(): void { this.vertexBuffer?.destroy(); }

  /** model transform for lines (identity; positions are world-space) */
  static identity(): Mat4 { return new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]); }
}
