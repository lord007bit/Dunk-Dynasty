/** Simple typed object pool. Pre-warm to keep hot paths allocation-free. */

export class Pool<T> {
  private items: T[] = [];
  private used = 0;
  constructor(private factory: () => T, private reset: (item: T) => void, prewarm = 0) {
    for (let i = 0; i < prewarm; i++) this.items.push(factory());
  }
  acquire(): T {
    if (this.used < this.items.length) { const item = this.items[this.used++]; return item; }
    this.used++;
    const item = this.factory();
    this.items.push(item);
    return item;
  }
  release(item: T): void {
    this.reset(item);
    // release returns to the end of the active window; simple swap-remove
    const i = this.items.indexOf(item);
    if (i >= 0 && i < this.used) { const j = this.used - 1; const tmp = this.items[i]; this.items[i] = this.items[j]; this.items[j] = tmp; }
    this.used = Math.max(0, this.used - 1);
  }
  get active(): number { return this.used; }
  get pooled(): number { return this.items.length; }
  clear(): void { this.items.length = 0; this.used = 0; }
}

/** Ring buffer of fixed capacity (overwrite oldest). */
export class RingBuffer<T> {
  private data: T[];
  private head = 0;
  private count = 0;
  constructor(readonly capacity: number) { this.data = new Array(capacity); }
  push(item: T): void { this.data[this.head] = item; this.head = (this.head + 1) % this.capacity; this.count = Math.min(this.count + 1, this.capacity); }
  get size(): number { return this.count; }
  /** oldest → newest */
  toArray(): T[] {
    const out: T[] = [];
    const start = (this.head - this.count + this.capacity) % this.capacity;
    for (let i = 0; i < this.count; i++) out.push(this.data[(start + i) % this.capacity]);
    return out;
  }
  last(): T | undefined { return this.count === 0 ? undefined : this.data[(this.head - 1 + this.capacity) % this.capacity]; }
  clear(): void { this.head = 0; this.count = 0; }
}
