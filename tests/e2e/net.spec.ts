/**
 * Phase-5 net e2e — the G.4 acceptance: two INDEPENDENT browser clients complete a full
 * match on the live server, plus practice mode, shooting race vs AI, and private room
 * codes + forfeit. Runs against a dedicated server (port 4199, DD_NET_QUICK shortens all
 * rooms) so the main 4173 preview is untouched.
 *
 * Claim this licenses (G.4): "local authoritative multiplayer tested with two independent
 * clients" — nothing stronger (no public internet deployment).
 */
import { test, expect, type Page } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';

type NetSummary = {
  phase: string;
  score: [number, number];
  winner: number | null;
  illegalTransitions: number;
  tick: number;
  stats: Array<{ fga: number; fgm: number; stl: number; blk: number; violations: number }>;
  net: {
    seat: number; code: string; race: boolean; rttMs: number; ackSeq: number;
    serverTick: number; pending: number; autopilot: boolean;
    hashOk: number; hashMiss: number; racePts: Array<number> | null;
  };
  mode: string;
  practice?: { drills: unknown; meterRun: number };
};

const S = (page: Page): Promise<NetSummary> =>
  page.evaluate(() => (window as unknown as { __game: { summary: () => NetSummary } }).__game.summary());
const H = (page: Page, action: string, code?: string): Promise<unknown> =>
  page.evaluate(([a, c]) => {
    const g = (window as unknown as { __game: { net: (a: string, c?: string) => boolean; autopilot: (b: boolean) => boolean } }).__game;
    if (a === 'autopilot') return g.autopilot(true);
    return g.net(a, c);
  }, [action, code] as [string, string | undefined]);

let server: ChildProcess | null = null;
const PORT = 4199;

test.beforeAll(async () => {
  server = spawn('node', ['dist/server/index.js'], {
    cwd: process.cwd(),
    env: { ...process.env, PORT: String(PORT), DD_NET_QUICK: '11,120', DD_LOG_DIR: path.resolve(process.env.DD_TEST_OUTPUT ?? '.r1-output', 'net-server-logs') },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  server.stderr?.on('data', (d: Buffer) => process.stderr.write(`[net-server] ${d}`));
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${PORT}/health`);
      if (r.ok) return;
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('net e2e server failed to start');
});

test.afterAll(async () => {
  server?.kill('SIGKILL');
});

async function openClient(page: Page): Promise<void> {
  await page.goto(`http://127.0.0.1:${PORT}/game.html`);
  await page.waitForSelector('body[data-game="ok"]', { timeout: 20000 });
}

async function queueBoth(pageA: Page, pageB: Page): Promise<void> {
  await H(pageA, 'queue');
  await H(pageB, 'queue');
  // both paired into one room: mode 'net', phase leaves menu, seats 0/1
  await pageA.waitForFunction(() => {
    const s = (window as unknown as { __game: { summary: () => NetSummary } }).__game.summary();
    return s.mode === 'net' && s.net.seat !== null;
  }, null, { timeout: 20000 });
  await pageB.waitForFunction(() => {
    const s = (window as unknown as { __game: { summary: () => NetSummary } }).__game.summary();
    return s.mode === 'net' && s.net.seat !== null;
  }, null, { timeout: 20000 });
  const seats = [await S(pageA), await S(pageB)].map((s) => s.net.seat).sort();
  expect(seats).toEqual([0, 1]); // opposite seats in the SAME room
  // countdown → play on both (server GO)
  for (const page of [pageA, pageB]) {
    await page.waitForFunction(() => {
      const s = (window as unknown as { __game: { summary: () => NetSummary } }).__game.summary();
      return s.phase === 'play' || s.phase === 'countdown';
    }, null, { timeout: 20000 });
  }
}

test('G.4: two independent browser clients complete a full 1v1 match on the live server', async ({ browser }) => {
  test.setTimeout(200_000);
  const ctxA = await browser.newContext();
  const ctxB = await browser.newContext();
  const pageA = await ctxA.newPage();
  const pageB = await ctxB.newPage();
  const errors: string[] = [];
  for (const p of [pageA, pageB]) {
    p.on('pageerror', (e) => errors.push(String(e)));
    p.on('console', (m) => { if (m.type() === 'warning') errors.push(`console:${m.text()}`); });
  }

  await openClient(pageA);
  await openClient(pageB);
  await queueBoth(pageA, pageB);

  // both clients run the autopilot; server plays the full match out
  await H(pageA, 'autopilot');
  await H(pageB, 'autopilot');

  // serverTick advances on both (snapshots streaming)
  await pageA.waitForFunction(() => {
    const s = (window as unknown as { __game: { summary: () => NetSummary } }).__game.summary();
    return s.net.serverTick > 200;
  }, null, { timeout: 30000 });
  await pageB.waitForFunction(() => {
    const s = (window as unknown as { __game: { summary: () => NetSummary } }).__game.summary();
    return s.net.serverTick > 200;
  }, null, { timeout: 30000 });

  // full match: results phase with a winner on BOTH clients
  for (const [i, page] of [pageA, pageB].entries()) {
    await page.waitForFunction(() => {
      const s = (window as unknown as { __game: { summary: () => NetSummary } }).__game.summary();
      return s.phase === 'results' && s.winner !== null;
    }, null, { timeout: 170_000 });
    const s = await S(page);
    expect(s.illegalTransitions).toBe(0);
    expect(s.net.hashMiss).toBe(0); // bit-exact convergence through the real browser client
    expect(s.net.hashOk).toBeGreaterThan(100);
    expect(s.net.rttMs).toBeGreaterThan(0);
    expect(s.net.ackSeq).toBeGreaterThan(0);
    // the winner's score reached the target (server-authoritative scoring)
    const winScore = Math.max(s.score[0], s.score[1]);
    expect(winScore).toBeGreaterThanOrEqual(11);
    if (i === 0) {
      // protocol violations (rate caps/framing) are the server's count — rules violations
      // (shot clock) inside the sim stats are legitimate gameplay outcomes, not net failures
      const nstats = await fetch(`http://127.0.0.1:${PORT}/net/stats`).then((r) => r.json()) as { violationsTotal: number };
      expect(nstats.violationsTotal).toBe(0);
    }
  }
  // both clients agree on the outcome
  const [sa, sb] = [await S(pageA), await S(pageB)];
  expect(sa.winner).toBe(sb.winner);
  expect(sa.score).toEqual(sb.score);
  expect(errors.join(' | ') || '(none)').toBe('(none)'); // surface the page error text

  await pageA.screenshot({ path: test.info().outputPath('p5-net-match-a.png') });
  await pageB.screenshot({ path: test.info().outputPath('p5-net-match-b.png') });
  await ctxA.close();
  await ctxB.close();
});

test('practice mode: coach release feedback on the release edge + drill progress', async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto(`http://127.0.0.1:${PORT}/game.html`);
  await page.waitForSelector('body[data-game="ok"]', { timeout: 20000 });
  await H(page, 'practice');
  await page.waitForFunction(() => {
    const s = (window as unknown as { __game: { summary: () => { phase: string; mode: string } } }).__game.summary();
    return s.mode === 'practice' && s.phase === 'play';
  }, null, { timeout: 30000 });
  // coach feedback runs in the real-time frame loop; buildInput() rebuilds shootHeld from
  // the keyboard every frame — so drive REAL keyboard events (Space down/up = meter).
  // The practice AI contests for the ball — shoot only while P0 actually holds it.
  await page.waitForFunction(() => {
    const s = (window as unknown as { __game: { summary: () => { poss: { kind: string; player: number } } } }).__game.summary();
    return s.poss.kind === 'HELD' && s.poss.player === 0;
  }, null, { timeout: 30000 });
  await page.keyboard.down('Space');
  await page.waitForTimeout(400); // ~0.32 s charge vs 0.55 ideal → EARLY
  await page.keyboard.up('Space'); // keyup fires the release edge
  await page.waitForFunction(() => {
    const c = document.getElementById('coach');
    return !!c && c.style.display === 'block' && /EARLY|LATE|PERFECT/.test(c.textContent ?? '');
  }, null, { timeout: 8000 });
  const first = (await page.locator('#coach').textContent()) ?? '';
  expect(first).toMatch(/EARLY|LATE|PERFECT/);
  // settle, then a second run closer to the ideal window (wait for the ball again)
  await page.waitForFunction(() => {
    const s = (window as unknown as { __game: { summary: () => { poss: { kind: string; player: number } } } }).__game.summary();
    return s.poss.kind === 'HELD' && s.poss.player === 0;
  }, null, { timeout: 30000 });
  await page.keyboard.down('Space');
  await page.waitForTimeout(640);
  await page.keyboard.up('Space');
  await page.waitForTimeout(300);
  const s = await S(page);
  expect(s.practice).toBeDefined(); // drills progress object (localStorage dd-practice-v1)
  const coachShown = await page.evaluate(() => {
    const c = document.getElementById('coach');
    return { visible: !!c && c.style.display === 'block', text: c?.textContent ?? '' };
  });
  expect(coachShown.text.length > 0).toBe(true);
  await page.screenshot({ path: test.info().outputPath('p5-practice.png') });
});

test('shooting race vs AI: racks score through the race rules', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto(`http://127.0.0.1:${PORT}/game.html`);
  await page.waitForSelector('body[data-game="ok"]', { timeout: 20000 });
  await H(page, 'race');
  await page.waitForFunction(() => {
    const s = (window as unknown as { __game: { summary: () => NetSummary } }).__game.summary();
    return s.mode === 'net' && s.net.race && s.net.racePts !== null;
  }, null, { timeout: 20000 });
  await H(page, 'autopilot');
  // race points accrue through the server's race rules (on-spot +2 / streak +1 / rack +3)
  await page.waitForFunction(() => {
    const s = (window as unknown as { __game: { summary: () => NetSummary } }).__game.summary();
    return s.net.racePts !== null && (s.net.racePts[0] > 0 || s.net.racePts[1] > 0);
  }, null, { timeout: 90_000 });
  const s = await S(page);
  expect(s.illegalTransitions).toBe(0);
  await page.screenshot({ path: test.info().outputPath('p5-race.png') });
});

test('private room: create → join by code → paired seats; forfeit decides the match', async ({ browser }) => {
  test.setTimeout(60_000);
  const ctxA = await browser.newContext();
  const ctxB = await browser.newContext();
  const pageA = await ctxA.newPage();
  const pageB = await ctxB.newPage();
  await openClient(pageA);
  await openClient(pageB);

  await H(pageA, 'create');
  // before GO (which waits for the opponent), the room code lives in the #netStatus bar
  await pageA.waitForFunction(() => /room [A-Z0-9]{6}/.test(document.getElementById('netStatus')?.textContent ?? ''), null, { timeout: 20000 });
  const code = ((await pageA.locator('#netStatus').textContent()) ?? '').match(/room ([A-Z0-9]{6})/)![1];
  console.log('[private] A created, code', code);

  await H(pageB, 'join', code);
  await pageB.waitForFunction(() => {
    const s = (window as unknown as { __game: { summary: () => NetSummary } }).__game.summary();
    return s.mode === 'net' && s.net.seat !== null;
  }, null, { timeout: 20000 });
  console.log('[private] B joined, seats', (await S(pageA)).net.seat, (await S(pageB)).net.seat, 'phases', (await S(pageA)).phase, (await S(pageB)).phase);

  const seats = [await S(pageA), await S(pageB)].map((s) => s.net.seat).sort();
  expect(seats).toEqual([0, 1]); // opposite seats in the private room

  // B forfeits → A wins (server-authoritative; no client score op exists)
  await H(pageB, 'forfeit');
  await pageA.waitForFunction(() => {
    const s = (window as unknown as { __game: { summary: () => NetSummary } }).__game.summary();
    return s.phase === 'results' && s.winner !== null;
  }, null, { timeout: 20000 });
  const sa = await S(pageA);
  console.log('[private] forfeit result: winner', sa.winner, 'phase', sa.phase, 'seatA', sa.net.seat);
  // B (seat 1) forfeits → winner = 1 - 1 = seat 0 = A's own seat
  expect(sa.winner).toBe(sa.net.seat);
  await pageA.screenshot({ path: test.info().outputPath('p5-forfeit.png') });
  await ctxA.close();
  await ctxB.close();
});
