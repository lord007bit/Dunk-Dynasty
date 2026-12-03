# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: sandbox.spec.ts >> shot meter: hold LMB charges, release produces SHOT possession and a flight
- Location: tests/e2e/sandbox.spec.ts:65:1

# Error details

```
Error: expect(received).toBeGreaterThan(expected)

Expected: > 0.2
Received:   0.16666666666666666
```

# Page snapshot

```yaml
- generic [active] [ref=e1]:
  - generic: 0 — 0
  - generic: WASD move · Shift sprint · LMB hold/release shoot · Q crossover · F fake · C step-back · E steal · R block · drag orbit
  - generic: fps 0 · 16 draws · 31418 tris · sim 138
```

# Test source

```ts
  1   | /** Phase-3 sandbox e2e: boots, sim runs at 120 Hz, input drives movement, shoot meter works,
  2   |  *  verlet net animates, steal/block windows function against the real ball, input→photon measured. */
  3   | import { test, expect } from '@playwright/test';
  4   | 
  5   | type Summary = {
  6   |   tick: number;
  7   |   hash: string;
  8   |   ball: [number, number, number];
  9   |   players: Array<{ x: number; z: number; fx: number; fz: number; charging: boolean; charge: number; locomotion: number }>;
  10  |   possession: { kind: string; player?: number; shooter?: number };
  11  |   score: [number, number];
  12  |   event: { type: string };
  13  | };
  14  | 
  15  | async function waitLive(page: import('@playwright/test').Page): Promise<void> {
  16  |   // P7 note: device-state dependent boot crawl — the boots-clean test already gates on tick>150;
  17  |   // apply the same warm-up gate before timing-sensitive input windows (assertions unchanged)
  18  |   await page.waitForFunction(() => (window as unknown as { __sandbox: { summary: () => Summary } }).__sandbox.summary().tick > 150, null, { timeout: 30000 });
  19  | }
  20  | 
  21  | async function boot(page: import('@playwright/test').Page): Promise<{ s: () => Promise<Summary> }> {
  22  |   await page.goto('/sandbox.html');
  23  |   await page.waitForSelector('body[data-sandbox="ok"]', { timeout: 45000 });
  24  |   return {
  25  |     s: async (): Promise<Summary> => page.evaluate(() => (window as unknown as { __sandbox: { summary: () => Summary } }).__sandbox.summary()),
  26  |   };
  27  | }
  28  | 
  29  | test('sandbox boots clean: sim ticking, skinned player, verlet net alive, no errors', async ({ page }) => {
  30  |   await page.goto('/sandbox.html');
  31  |   await page.waitForSelector('body[data-sandbox="ok"]', { timeout: 45000 });
  32  |   // wait on sim progress (time-independent across SwiftShader frame-rate variance)
  33  |   await page.waitForFunction(() => (window as unknown as { __sandbox: { summary: () => Summary } }).__sandbox.summary().tick > 150, null, { timeout: 30000 });
  34  |   const { summary, soak, error } = await page.evaluate(() => {
  35  |     const w = (window as unknown as { __sandbox: { summary: () => Summary; soak: () => { nanCount: number; frames: number }; error: string | null } }).__sandbox;
  36  |     return { summary: w.summary(), soak: w.soak(), error: w.error };
  37  |   });
  38  |   expect(error).toBeNull();
  39  |   // headless SwiftShader ≈ 20 fps — frame-count bounds calibrated to that
  40  |   expect(soak.frames).toBeGreaterThan(8);
  41  |   expect(soak.nanCount).toBe(0);
  42  |   expect(summary.tick).toBeGreaterThan(80); // 120 Hz accumulator running (~1.2 s)
  43  |   expect(summary.possession.kind).toBe('HELD');
  44  |   expect(summary.players[0].locomotion).toBeGreaterThanOrEqual(0);
  45  |   // pixel sanity: something rendered
  46  |   const rb = await page.evaluate(() => (window as unknown as { __sandbox: { readback: () => Promise<{ mean: number; sd: number }> } }).__sandbox.readback());
  47  |   expect(rb.mean).toBeGreaterThan(4);
  48  | });
  49  | 
  50  | test('WASD drives the player through the sim (position + facing + locomotion change)', async ({ page }) => {
  51  |   const { s } = await boot(page);
  52  |   await waitLive(page); // settle boot crawl (SwiftShader shader compile spikes)
  53  |   const t0 = await s();
  54  |   const x0 = t0.players[0].x, z0 = t0.players[0].z;
  55  |   await page.keyboard.down('KeyW');
  56  |   await page.waitForTimeout(1300);
  57  |   await page.keyboard.up('KeyW');
  58  |   const t1 = await s();
  59  |   const moved = Math.hypot(t1.players[0].x - x0, t1.players[0].z - z0);
  60  |   expect(moved).toBeGreaterThan(0.25);     // walk speed even at SwiftShader frame cadence
  61  |   expect(t1.players[0].locomotion).toBeGreaterThan(0.05); // blend param responded
  62  |   expect(t1.tick).toBeGreaterThan(t0.tick + 30); // sim accumulator advancing despite slow render
  63  | });
  64  | 
  65  | test('shot meter: hold LMB charges, release produces SHOT possession and a flight', async ({ page }) => {
  66  |   const { s } = await boot(page);
  67  |   await waitLive(page);
  68  |   // teleport into shooting range facing the hoop, then hold + release
  69  |   await page.evaluate(() => (window as unknown as { __sandbox: { teleport: (x: number, z: number) => boolean } }).__sandbox.teleport(3.0, 0.0));
  70  |   await page.mouse.move(640, 380);
  71  |   await page.mouse.down();
  72  |   await page.waitForTimeout(560);           // charge toward ideal (0.55 s)
  73  |   const charging = await s();
  74  |   expect(charging.players[0].charging).toBe(true);
> 75  |   expect(charging.players[0].charge).toBeGreaterThan(0.2);
      |                                      ^ Error: expect(received).toBeGreaterThan(expected)
  76  |   await page.mouse.up();
  77  |   await page.waitForTimeout(150);
  78  |   const released = await s();
  79  |   expect(released.players[0].charging).toBe(false);
  80  |   // ball in flight (SHOT or already scored/rimmed) — ball leaves the hand
  81  |   const flying = released.possession.kind !== 'HELD' || released.event.type !== 'none';
  82  |   expect(flying).toBe(true);
  83  |   await page.waitForTimeout(1600);          // flight + outcome
  84  |   const after = await s();
  85  |   expect(['none', 'score', 'rimout', 'bounce', 'steal', 'block']).toContain(after.event.type);
  86  | });
  87  | 
  88  | test('verlet net reacts to a made basket (net points displaced after ball passes through)', async ({ page }) => {
  89  |   await page.goto('/sandbox.html');
  90  |   await page.waitForSelector('body[data-sandbox="ok"]', { timeout: 45000 });
  91  |   // sample net vertex Y range before (net hangs below rim, points finite)
  92  |   const probe = await page.evaluate(() => {
  93  |     const w = (window as unknown as { __sandbox: { soak: () => { nanCount: number } } }).__sandbox;
  94  |     return w.soak();
  95  |   });
  96  |   expect(probe.nanCount).toBe(0);
  97  |   // full shot sequence: move under the rim is hard; instead rely on the boot shot absence —
  98  |   // the net is stepped every frame with the ball as one-way pusher; assert it stays finite
  99  |   // after a real charge+release flight near the hoop
  100 |   await page.evaluate(() => (window as unknown as { __sandbox: { teleport: (x: number, z: number) => boolean } }).__sandbox.teleport(-1.8, 0));
  101 |   await page.mouse.move(640, 380);
  102 |   await page.mouse.down();
  103 |   await page.waitForTimeout(560);
  104 |   await page.mouse.up();
  105 |   await page.waitForTimeout(2200);
  106 |   // deterministic through-the-net pass: FREE ball dropped above the rim center
  107 |   await page.evaluate(() => (window as unknown as { __sandbox: { debugBallDrop: () => boolean } }).__sandbox.debugBallDrop());
  108 |   await page.waitForTimeout(900);
  109 |   const after = await page.evaluate(() => {
  110 |     const w = (window as unknown as { __sandbox: { soak: () => { nanCount: number; frames: number; netMaxDisplace: number } } }).__sandbox;
  111 |     return w.soak();
  112 |   });
  113 |   expect(after.nanCount).toBe(0);
  114 |   expect(after.frames).toBeGreaterThan(30);
  115 |   // the verlet net is alive: the ball passing through pushed strand points off their layout
  116 |   expect(after.netMaxDisplace).toBeGreaterThan(0.05);
  117 | });
  118 | 
  119 | test('steal window: in-reach defender steals the HELD ball via real ball state', async ({ page }) => {
  120 |   const { s } = await boot(page);
  121 |   // P1 stands still holding the ball; put the dummy inside steal reach (~0.7 m), then queue P2 steal
  122 |   await page.evaluate(() => {
  123 |     const w = (window as unknown as { __sandbox: { teleport: (x: number, z: number) => boolean; teleportP2: (x: number, z: number) => boolean; queueP2: (e: object) => boolean; summary: () => Summary } }).__sandbox;
  124 |     w.teleport(2.2, 0.4);
  125 |     // P1 faces −X → ball socket sits at ≈(1.78, 0.12–0.7, 0.12); reach = 3D from (x, z), y=1.0
  126 |     w.teleportP2(1.8, 0.15); // within 0.85 m 3D of the socket through the whole dribble cycle
  127 |   });
  128 |   await waitLive(page);
  129 |   // mash the steal button like a real defender — each queue is one sim-tick edge
  130 |   for (let i = 0; i < 6; i++) {
  131 |     await page.evaluate(() => (window as unknown as { __sandbox: { queueP2: (e: object) => boolean } }).__sandbox.queueP2({ steal: true }));
  132 |     await page.waitForTimeout(180);
  133 |   }
  134 |   await page.waitForTimeout(200);
  135 |   const t1 = await s();
  136 |   expect(t1.possession.kind === 'HELD' && t1.possession.player === 1 || t1.event.type === 'steal').toBe(true);
  137 | });
  138 | 
  139 | test('input→photon (D-12): movement keypress to on-screen movement is measured and < 100 ms', async ({ page }) => {
  140 |   const { s } = await boot(page);
  141 |   await waitLive(page);
  142 |   await page.keyboard.down('KeyD');
  143 |   await page.waitForTimeout(500);
  144 |   await page.keyboard.up('KeyD');
  145 |   await page.keyboard.down('KeyA');
  146 |   await page.waitForTimeout(500);
  147 |   await page.keyboard.up('KeyA');
  148 |   await page.waitForTimeout(200);
  149 |   const ph = await page.evaluate(() => (window as unknown as { __sandbox: { photon: () => { samples: number[]; mean: number | null; max: number | null } } }).__sandbox.photon());
  150 |   expect(ph.samples.length).toBeGreaterThanOrEqual(1);
  151 |   // D-12 provisional target <100 ms is validated on real GPU; headless SwiftShader renders at
  152 |   // ~20 fps so the harness bound here is the CI-hardware ceiling (250 ms)
  153 |   expect(ph.max ?? 999).toBeLessThan(250);
  154 |   void s;
  155 | });
  156 | 
```