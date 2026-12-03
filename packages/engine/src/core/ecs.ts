/**
 * DD Engine ECS — sparse-set component storage with entity generations.
 * Informed by bitECS patterns (see .skills/ecs-game-loop-determinism). Systems are scheduled
 * by the loop; communication happens via data + EventBus, never system-to-system calls.
 */

export type Entity = number;

export interface ComponentDef<T> { readonly name: string; readonly id: number; /** phantom: keeps T inferable at call sites */ readonly _type?: T }

let nextComponentId = 0;
const componentNames: string[] = [];

export function defineComponent<T>(name: string): ComponentDef<T> {
  const id = nextComponentId++;
  componentNames[id] = name;
  return { name, id };
}
export function componentName(id: number): string { return componentNames[id] ?? `component#${id}`; }

/** Dense + data arrays with sparse index map (sparse-set per component). */
class ComponentStore<T> {
  readonly dense: Entity[] = [];
  readonly data: T[] = [];
  private sparse = new Map<Entity, number>();

  has(e: Entity): boolean { return this.sparse.has(e); }
  get(e: Entity): T | undefined { const i = this.sparse.get(e); return i === undefined ? undefined : this.data[i]; }
  add(e: Entity, value: T): void {
    if (this.sparse.has(e)) { this.data[this.sparse.get(e)!] = value; return; }
    this.sparse.set(e, this.dense.length);
    this.dense.push(e);
    this.data.push(value);
  }
  remove(e: Entity): T | undefined {
    const i = this.sparse.get(e);
    if (i === undefined) return undefined;
    this.sparse.delete(e);
    const last = this.dense.length - 1;
    if (i !== last) {
      const movedEntity = this.dense[last];
      this.dense[i] = movedEntity;
      this.data[i] = this.data[last];
      this.sparse.set(movedEntity, i);
    }
    this.dense.pop();
    return this.data.pop();
  }
  get size(): number { return this.dense.length; }
  clear(): void { this.sparse.clear(); this.dense.length = 0; this.data.length = 0; }
}

export interface EntityEvent { entity: Entity }

export class World {
  readonly events: { onEntityDestroyed: (e: Entity) => void } = { onEntityDestroyed: () => {} };
  private generations: number[] = [];   // entity id → generation
  private alive: boolean[] = [];
  private freeList: Entity[] = [];
  private stores = new Map<number, ComponentStore<unknown>>();
  private aliveCount = 0;

  createEntity(): Entity {
    let e: Entity;
    if (this.freeList.length > 0) {
      e = this.freeList.pop()!;
    } else {
      e = this.generations.length;
      this.generations.push(0);
      this.alive.push(false);
    }
    this.alive[e] = true;
    this.aliveCount++;
    return e;
  }
  isAlive(e: Entity): boolean { return e < this.alive.length && this.alive[e]; }
  generation(e: Entity): number { return e < this.generations.length ? this.generations[e] : -1; }

  destroyEntity(e: Entity): void {
    if (!this.isAlive(e)) return;
    for (const store of this.stores.values()) store.remove(e);
    this.alive[e] = false;
    this.generations[e]++;
    this.aliveCount--;
    this.freeList.push(e);
    this.events.onEntityDestroyed(e);
  }

  private store<T>(def: ComponentDef<T>): ComponentStore<T> {
    let s = this.stores.get(def.id);
    if (!s) { s = new ComponentStore<T>(); this.stores.set(def.id, s); }
    return s as ComponentStore<T>;
  }

  add<T>(e: Entity, def: ComponentDef<T>, value: T): T {
    if (!this.isAlive(e)) throw new Error(`add(${def.name}) on dead entity ${e}`);
    this.store(def).add(e, value);
    return value;
  }
  get<T>(e: Entity, def: ComponentDef<T>): T | undefined { return this.store(def).get(e); }
  /** get or throw — for components that MUST exist */
  must<T>(e: Entity, def: ComponentDef<T>): T {
    const v = this.store(def).get(e);
    if (v === undefined) throw new Error(`entity ${e} missing component ${def.name}`);
    return v;
  }
  has<T>(e: Entity, def: ComponentDef<T>): boolean { return this.store(def).has(e); }
  remove<T>(e: Entity, def: ComponentDef<T>): T | undefined { return this.store(def).remove(e); }

  /** entities having ALL given components (small-set intersection) */
  query(...defs: Array<ComponentDef<unknown>>): Entity[] {
    if (defs.length === 0) return [];
    let smallest = this.store(defs[0]);
    for (const d of defs) { const s = this.store(d); if (s.size < smallest.size) smallest = s; }
    const out: Entity[] = [];
    for (const e of smallest.dense) {
      let ok = true;
      for (const d of defs) if (!this.store(d).has(e)) { ok = false; break; }
      if (ok) out.push(e);
    }
    return out;
  }

  get entityCount(): number { return this.aliveCount; }
  componentStats(): Array<{ name: string; size: number }> {
    return [...this.stores.entries()].map(([id, s]) => ({ name: componentName(id), size: s.size }));
  }
  clear(): void {
    this.stores.clear(); this.generations.length = 0; this.alive.length = 0; this.freeList.length = 0; this.aliveCount = 0;
  }
}
