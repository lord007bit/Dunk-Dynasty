/** ECS correctness: entity lifecycle, component stores, queries, generation safety. */
import { describe, it, expect } from 'vitest';
import { World, defineComponent } from '../../packages/engine/src/core/ecs';

interface Pos { x: number; y: number }
interface Tag { v: boolean }

describe('ecs', () => {
  it('create/destroy entities with generation recycling', () => {
    const w = new World();
    const a = w.createEntity();
    expect(w.isAlive(a)).toBe(true);
    w.destroyEntity(a);
    expect(w.isAlive(a)).toBe(false);
    const b = w.createEntity();
    expect(b).toBe(a);                 // recycled id
    expect(w.generation(b)).toBe(1);   // bumped generation
  });

  it('component add/get/remove', () => {
    const w = new World();
    const CPos = defineComponent<Pos>('pos');
    const e = w.createEntity();
    w.add(e, CPos, { x: 1, y: 2 });
    expect(w.get(e, CPos)).toEqual({ x: 1, y: 2 });
    w.must(e, CPos).x = 7;
    expect(w.get(e, CPos)!.x).toBe(7);
    const removed = w.remove(e, CPos);
    expect(removed).toEqual({ x: 7, y: 2 });
    expect(w.has(e, CPos)).toBe(false);
  });

  it('destroy removes components', () => {
    const w = new World();
    const CTag = defineComponent<Tag>('tag');
    const e = w.createEntity();
    w.add(e, CTag, { v: true });
    w.destroyEntity(e);
    const e2 = w.createEntity();
    expect(w.has(e2, CTag)).toBe(false);
    expect(w.query(CTag).length).toBe(0);
  });

  it('query intersection', () => {
    const w = new World();
    const A = defineComponent<Pos>('a');
    const B = defineComponent<Tag>('b');
    for (let i = 0; i < 10; i++) {
      const e = w.createEntity();
      w.add(e, A, { x: i, y: i });
      if (i % 2 === 0) w.add(e, B, { v: true });
    }
    expect(w.query(A).length).toBe(10);
    expect(w.query(A, B).length).toBe(5);
    expect(w.query(B).length).toBe(5);
  });

  it('query after removes stays consistent (sparse-set swap)', () => {
    const w = new World();
    const A = defineComponent<Pos>('a');
    const ents = [];
    for (let i = 0; i < 5; i++) { const e = w.createEntity(); w.add(e, A, { x: i, y: 0 }); ents.push(e); }
    w.remove(ents[1], A);
    w.remove(ents[3], A);
    const found = w.query(A);
    expect(found.length).toBe(3);
    expect(found).not.toContain(ents[1]);
    expect(found).not.toContain(ents[3]);
  });

  it('throws on add to dead entity', () => {
    const w = new World();
    const A = defineComponent<Pos>('a');
    const e = w.createEntity();
    w.destroyEntity(e);
    expect(() => w.add(e, A, { x: 0, y: 0 })).toThrow();
  });

  it('destroy notification fires', () => {
    const w = new World();
    let destroyed = -1;
    w.events.onEntityDestroyed = (e) => { destroyed = e; };
    const e = w.createEntity();
    w.destroyEntity(e);
    expect(destroyed).toBe(e);
  });
});
