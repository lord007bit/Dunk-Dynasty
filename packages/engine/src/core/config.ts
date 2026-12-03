/** Typed config tree with defaults + deep merge. Engine-neutral (no DOM). */

export type ConfigTree = Record<string, unknown>;

export function deepMerge<T extends ConfigTree>(base: T, override: ConfigTree | undefined): T {
  if (!override) return base;
  const out: ConfigTree = { ...base };
  for (const [k, v] of Object.entries(override)) {
    const bv = out[k];
    if (v && typeof v === 'object' && !Array.isArray(v) && bv && typeof bv === 'object' && !Array.isArray(bv)) {
      out[k] = deepMerge(bv as ConfigTree, v as ConfigTree);
    } else if (v !== undefined) {
      out[k] = v;
    }
  }
  return out as T;
}

export class Config {
  readonly data: ConfigTree;
  constructor(defaults: ConfigTree, override?: ConfigTree) { this.data = deepMerge(defaults, override); }
  get<T>(path: string, fallback: T): T {
    let node: unknown = this.data;
    for (const part of path.split('.')) {
      if (node && typeof node === 'object' && part in (node as ConfigTree)) node = (node as ConfigTree)[part];
      else return fallback;
    }
    return (node === undefined ? fallback : node) as T;
  }
  set(path: string, value: unknown): void {
    const parts = path.split('.');
    let node = this.data;
    for (let i = 0; i < parts.length - 1; i++) {
      const p = parts[i];
      if (!node[p] || typeof node[p] !== 'object') node[p] = {};
      node = node[p] as ConfigTree;
    }
    node[parts[parts.length - 1]] = value;
  }
}
