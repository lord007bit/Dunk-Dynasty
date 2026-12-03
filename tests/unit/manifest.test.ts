/** AssetStore: manifest loading, missing-asset policy, JSON fallback, integrity checks. */
import { describe, it, expect } from 'vitest';
import { AssetStore, Manifest } from '../../packages/engine/src/assets/manifest';

function fetchStub(routes: Map<string, Response>): (u: string) => Promise<Response> {
  return async (u) => {
    const r = routes.get(u);
    if (!r) return new Response('not found', { status: 404 });
    return r.clone();
  };
}

describe('asset store', () => {
  it('loads manifest + binary', async () => {
    const manifest: Manifest = { generated: 't', files: [{ path: 'models/x.glb', sha256: 'a'.repeat(64), bytes: 5, type: 'model' }] };
    const routes = new Map<string, Response>([
      ['/assets/manifest.json', Response.json(manifest)],
      ['/assets/models/x.glb', new Response(new Uint8Array([1, 2, 3, 4, 5]))],
    ]);
    const store = new AssetStore('', fetchStub(routes));
    await store.loadManifest('/assets/manifest.json');
    const buf = await store.loadBinary('models/x.glb');
    expect(buf?.length).toBe(5);
    expect(store.getMissing()).toEqual([]);
  });

  it('missing asset → onMissing + null + placeholder (loud but graceful)', async () => {
    const manifest: Manifest = { generated: 't', files: [] };
    const routes = new Map<string, Response>([['/assets/manifest.json', Response.json(manifest)]]);
    const store = new AssetStore('', fetchStub(routes));
    await store.loadManifest('/assets/manifest.json');
    const missed: string[] = [];
    const buf = await store.loadBinary('models/ghost.glb', { onMissing: (p, e) => missed.push(`${p}:${e}`) });
    expect(buf).toBeNull();
    expect(missed.length).toBe(1);
    expect(store.getMissing()).toContain('models/ghost.glb');
    // second call: cached negative result
    const again = await store.loadBinary('models/ghost.glb');
    expect(again).toBeNull();
    expect(missed.length).toBe(1); // not re-reported
  });

  it('size mismatch vs manifest → treated as missing', async () => {
    const manifest: Manifest = { generated: 't', files: [{ path: 'a.bin', sha256: 'b'.repeat(64), bytes: 100, type: 'binary' }] };
    const routes = new Map<string, Response>([
      ['/assets/manifest.json', Response.json(manifest)],
      ['/assets/a.bin', new Response(new Uint8Array(50))],
    ]);
    const store = new AssetStore('', fetchStub(routes));
    await store.loadManifest('/assets/manifest.json');
    const buf = await store.loadBinary('a.bin');
    expect(buf).toBeNull();
    expect(store.getMissing()).toContain('a.bin');
  });

  it('json fallback on failure', async () => {
    const routes = new Map<string, Response>();
    const store = new AssetStore('', fetchStub(routes));
    const value = await store.loadJson<{ v: number }>('cfg.json', { v: 42 });
    expect(value).toEqual({ v: 42 });
    expect(store.getMissing()).toContain('cfg.json');
  });

  it('json parses when present', async () => {
    const routes = new Map<string, Response>([['/assets/ok.json', Response.json({ hello: 'world' })]]);
    const store = new AssetStore('', fetchStub(routes));
    const value = await store.loadJson<{ hello: string }>('ok.json', { hello: 'fallback' });
    expect(value.hello).toBe('world');
  });
});
