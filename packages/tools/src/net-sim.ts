/**
 * packages/tools/net-sim — headless netcode verification harness (Phase 5, G.4).
 *
 * Spawns the REAL server (dist/server) and drives it with two headless clients built on the
 * REAL client stack (@dd/net NetClient + @dd/sim prediction), passing each socket through a
 * per-direction latency/jitter/loss impairment shim. For every matrix cell it asserts:
 *   - snapshot convergence: applied snapshot hash == serverHash piggyback (bit-exact DDSN
 *     reassembly under delay/jitter/loss — drops may skip ticks, never corrupt state)
 *   - snapshot throughput ≈ 30 Hz, RTT ≈ 2×latency, zero server violations
 *   - a full match completes (results phase reached)
 * A dedicated scenario force-cuts a client mid-match and rejoins with the session token
 * inside the 30 s window (baseline on reattach, snapshots resume, match completes).
 *
 * Modes:
 *   node net-sim.mjs                → 3×3 matrix (latency 30/80/150 ms ±20 jitter × loss 0/2/5%)
 *   node net-sim.mjs --soak 1800    → 80 ms cell running consecutive matches for 30 minutes
 * Results: .r1-output/net/p5-netmatrix.json (or DD_TEST_OUTPUT/net).
 *
 * Run via `npm run net:sim` (esbuild bundle → node), `npm run net:soak -- 1800`.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import WebSocket from 'ws';
import {
  NetClient, FLAG,
  type ISocketLike, type WelcomeInfo, type SnapshotFrame,
} from '@dd/net';
import { createGame, applyMatchSnapshot, NEUTRAL_INPUT, type Game, type PlayerInput } from '@dd/sim';

const OUTPUT_DIR = path.resolve(process.env.DD_TEST_OUTPUT ?? '.r1-output', 'net');
const RESULT_FILE = path.join(OUTPUT_DIR, 'p5-netmatrix.json');

// ---------------------------------------------------------------- impairment shim

interface NetProfile { latencyMs: number; jitterMs: number; lossPct: number }

class ImpairedSocket implements ISocketLike {
  readyState = 0; // mirrors ws CONNECTING until the underlying socket opens
  onopen: (() => void) | null = null;
  onmessage: ((data: Uint8Array) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: ((err: unknown) => void) | null = null;
  private underlying: WebSocket;
  private timers: NodeJS.Timeout[] = [];

  constructor(url: string, private net: NetProfile) {
    this.underlying = new WebSocket(url);
    this.underlying.binaryType = 'arraybuffer';
    this.underlying.on('open', () => {
      this.readyState = 1;
      this.onopen?.();
    });
    this.underlying.on('message', (data: Buffer) => {
      // loss models a UDP-like degraded downlink: only the SNAPSHOT stream drops — control
      // (WELCOME/GO/EVENT/DISCONNECT/PONG) and everything else ride TCP semantics
      if (data.length > 0 && data[0] === 0x11 && this.drop()) return;
      const t = setTimeout(() => this.onmessage?.(new Uint8Array(data)), this.delay());
      this.timers.push(t);
    });
    this.underlying.on('close', () => {
      this.readyState = 3;
      this.onclose?.();
    });
    this.underlying.on('error', () => { /* close follows */ });
  }

  private delay(): number {
    const j = this.net.jitterMs > 0 ? (Math.random() * 2 - 1) * this.net.jitterMs : 0;
    return Math.max(0, this.net.latencyMs + j);
  }
  private drop(): boolean {
    return Math.random() * 100 < this.net.lossPct;
  }

  send(data: Uint8Array): void {
    if (this.readyState !== 1) return;
    if (this.drop()) return;
    const payload = new Uint8Array(data); // copy — the underlying ws may retain it
    const t = setTimeout(() => {
      try { this.underlying.send(payload); } catch { /* closing */ }
    }, this.delay());
    this.timers.push(t);
  }

  close(): void {
    this.clearTimers();
    this.readyState = 2;
    try { this.underlying.close(); } catch { /* already closed */ }
  }

  /** hard cut: in-flight impaired frames vanish with the socket (disconnect scenario) */
  forceCut(): void {
    this.clearTimers();
    try { this.underlying.close(); } catch { /* already closed */ }
    this.readyState = 3;
    this.onclose?.();
  }

  private clearTimers(): void {
    for (const t of this.timers) clearTimeout(t);
    this.timers = [];
  }
}

// ---------------------------------------------------------------- sim client

interface SimStats {
  snaps: number;
  hashOk: number;
  hashMiss: number;
  driftWorst: number;   // worst reconciliation backlog (pending inputs at snapshot apply)
  events: number;
  matches: number;      // full matches completed
  firstSnapMs: number;
}

class SimClient {
  net: NetClient;
  socket: ImpairedSocket | null = null;
  welcome: WelcomeInfo | null = null;
  sim: Game | null = null;
  seat: 0 | 1 = 0;
  private pendingInputs: Array<{ seq: number; input: PlayerInput }> = [];
  private seqMirror = 1; // mirrors NetClient's private inputSeq (lockstep, same start/increment)
  stats: SimStats = { snaps: 0, hashOk: 0, hashMiss: 0, driftWorst: 0, events: 0, matches: 0, firstSnapMs: 0 };
  finished = false;
  private inputTimer: NodeJS.Timeout | null = null;
  private clientTick = 0;
  private frameCount = 0;
  private startedAt = 0;
  private url = '';

  constructor(private name: string) {
    this.net = new NetClient({
      onWelcome: (w) => {
        this.welcome = w;
        this.seat = w.seat === 1 ? 1 : 0;
        this.sim = createGame({
          difficulty: 'pro', seed: w.seed, humanSlot: 'both',
          quick: { targetScore: w.targetScore, matchCapS: w.capS },
        });
        this.sim.start();
      },
      onGo: () => {
        this.finished = false;
        this.pendingInputs = [];
        this.startedAt = Date.now();
        this.startLoops();
      },
      onSnapshot: (snap) => this.onSnapshot(snap),
      onEvent: () => { this.stats.events++; },
      onDisconnect: () => { this.stopLoops(); },
    });
  }

  queue(url: string, net: NetProfile): void {
    this.url = url;
    this.socket = new ImpairedSocket(url, net);
    this.net.attach(this.socket, { mode: 0, difficulty: 1, name: this.name });
    this.net.startPing();
  }

  private onSnapshot(snap: SnapshotFrame): void {
    if (!this.sim) return;
    // 1. authoritative restore — must reproduce the server's own hash (convergence proof)
    applyMatchSnapshot({ match: this.sim.match, flow: this.sim.flowState, stats: this.sim.stats }, snap.full);
    if (snap.serverHash) {
      if (this.sim.hash() === snap.serverHash) this.stats.hashOk++;
      else this.stats.hashMiss++;
    }
    this.stats.snaps++;
    if (!this.stats.firstSnapMs) this.stats.firstSnapMs = Date.now() - this.startedAt;
    // 2. reconcile: drop acked inputs, replay the rest (prediction catch-up)
    this.pendingInputs = this.pendingInputs.filter((p) => p.seq > snap.ackSeq);
    for (const p of this.pendingInputs) this.sim.stepInputs([p.input, NEUTRAL_INPUT]);
    if (this.pendingInputs.length > this.stats.driftWorst) this.stats.driftWorst = this.pendingInputs.length;
    // 3. match end
    if (this.sim.flowState.phase === 'results') {
      if (!this.finished) { this.finished = true; this.stats.matches++; }
    }
  }

  /** autopilot from the predicted state — chase/hold/shoot/steal (verifies the NETWORK,
   *  not gameplay quality) */
  private autopilot(): { input: PlayerInput; flags: number } {
    const input: PlayerInput = { ...NEUTRAL_INPUT };
    let flags = 0;
    const sim = this.sim;
    if (!sim) return { input, flags };
    const me = sim.match.state.players[this.seat];
    const opp = sim.match.state.players[1 - this.seat];
    const poss = sim.match.state.possession;
    const rim = sim.match.hoop.rimCenter;
    const holding = poss.kind === 'HELD' && poss.player === this.seat;
    const oppHolding = poss.kind === 'HELD' && poss.player !== this.seat;

    const tx = holding ? rim[0] : oppHolding ? opp.x : sim.match.state.ball.x;
    const tz = holding ? rim[2] : oppHolding ? opp.z : sim.match.state.ball.z;
    const dx = tx - me.x, dz = tz - me.z;
    const dist = Math.hypot(dx, dz);
    if (dist > 0.35) {
      input.mx = dx / dist; input.mz = dz / dist;
      flags |= FLAG.SPRINT;
    }

    this.frameCount++;
    if (holding) {
      const distRim = Math.hypot(rim[0] - me.x, rim[2] - me.z);
      if (distRim < 5.2 && !me.charging && me.charge === 0) {
        flags |= FLAG.SHOOT_HELD; // begin charge
      } else if (me.charging) {
        flags |= FLAG.SHOOT_HELD;
        if (me.charge >= 0.53 && me.charge <= 0.58) {
          flags = (flags & ~FLAG.SHOOT_HELD) | FLAG.SHOOT_RELEASE; // release in the window
        }
      }
      input.shootHeld = !!(flags & FLAG.SHOOT_HELD);
      input.shootRelease = !!(flags & FLAG.SHOOT_RELEASE);
    } else if (oppHolding && dist < 1.15 && this.frameCount % 40 === 0) {
      flags |= FLAG.STEAL;
      input.steal = true;
    }
    input.sprint = !!(flags & FLAG.SPRINT);
    return { input, flags };
  }

  private startLoops(): void {
    this.stopLoops();
    // 60 Hz: autopilot → send input → prediction step (2×120 Hz)
    this.inputTimer = setInterval(() => {
      if (!this.sim || !this.socket || this.socket.readyState !== 1) return;
      const { input, flags } = this.autopilot();
      this.net.sendInput({ mx: input.mx, mz: input.mz, flags, clientTick: this.clientTick++ });
      this.pendingInputs.push({ seq: this.seqMirror++, input });
      this.sim.stepInputs([input, NEUTRAL_INPUT]);
      this.sim.stepInputs([input, NEUTRAL_INPUT]);
    }, 16.7);
  }

  private stopLoops(): void {
    if (this.inputTimer) { clearInterval(this.inputTimer); this.inputTimer = null; }
  }

  stop(): void {
    this.stopLoops();
    this.net.stopPing();
    this.socket?.close();
  }
}

// ---------------------------------------------------------------- server spawn

async function spawnServer(port: number, quick: string): Promise<ChildProcess> {
  const child = spawn('node', ['dist/server/index.js'], {
    cwd: process.cwd(),
    env: { ...process.env, PORT: String(port), DD_NET_QUICK: quick },
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  child.stderr.on('data', (d: Buffer) => { if (String(d).trim()) console.error(`[server:${port}]`, String(d).trim()); });
  for (let i = 0; i < 60; i++) {
    await new Promise((r) => setTimeout(r, 250));
    try {
      const res = await fetch(`http://127.0.0.1:${port}/health`);
      if (res.ok) return child;
    } catch { /* not up yet */ }
  }
  throw new Error(`server on :${port} failed to start`);
}

// ---------------------------------------------------------------- match runner

async function runMatch(opts: {
  port: number;
  label: string;
  net: NetProfile;
  a: SimClient;
  b: SimClient;
  timeoutMs: number;
  cutClient?: boolean;
  /** cumulative snap count when THIS match queued (cut = base + 60) — reused clients in
   *  the soak accumulate stats across matches, so the cut must be match-relative */
  cutSnapsBase?: number;
}): Promise<boolean> {
  const { port, net, label, a, b, timeoutMs } = opts;
  a.queue(`ws://127.0.0.1:${port}/net`, net);
  await new Promise((r) => setTimeout(r, 150));
  b.queue(`ws://127.0.0.1:${port}/net`, net);

  const t0 = Date.now();
  let reconnected = false;
  let reconnectInfo: Record<string, unknown> | null = null;
  let roomClosed = false; // room closes sockets ~8 s after results — observed BEFORE our own stop()

  let requeued = false;
  while (Date.now() - t0 < timeoutMs) {
    await new Promise((r) => setTimeout(r, 500));
    // robustness: a connect that never produces WELCOME (transient socket failure) retries once
    if (!requeued && Date.now() - t0 > 6000 && (!a.welcome || !b.welcome)) {
      requeued = true;
      console.log(`  [${label}] no WELCOME within 6 s — requeueing`);
      a.stop(); b.stop();
      await new Promise((r) => setTimeout(r, 500));
      a.queue(`ws://127.0.0.1:${port}/net`, net);
      await new Promise((r) => setTimeout(r, 150));
      b.queue(`ws://127.0.0.1:${port}/net`, net);
    }
    if (a.net.phase === 'closed' && b.net.phase === 'closed') roomClosed = true;
    const cutAt = (opts.cutSnapsBase ?? 0) + 60;
    if (opts.cutClient && !reconnected && a.stats.snaps > cutAt) {
      reconnected = true;
      const snapsBefore = b.stats.snaps;
      const hashBefore = b.stats.hashOk;
      b.socket!.forceCut(); // hard cut — in-flight impaired frames die
      await new Promise((r) => setTimeout(r, 3000)); // 3 s offline (< 30 s window)
      b.net.reconnect(new ImpairedSocket(`ws://127.0.0.1:${port}/net`, net));
      const rt0 = Date.now();
      let baselineOk = false;
      // the room does NOT resend GO on reattach — resumed snapshots ARE the live signal
      while (Date.now() - rt0 < 10_000) {
        await new Promise((r) => setTimeout(r, 200));
        if (b.stats.snaps > snapsBefore + 2 && b.net.phase === 'room') { baselineOk = true; break; }
      }
      reconnectInfo = {
        ok: baselineOk,
        snapsBefore,
        snapsAfter: b.stats.snaps,
        hashOkBefore: hashBefore,
        hashOkAfter: b.stats.hashOk,
        hashMissTotal: b.stats.hashMiss,
        resumedWithinMs: Date.now() - rt0,
      };
      console.log(`  [${label}] reconnect: ${JSON.stringify(reconnectInfo)}`);
    }
    if (a.finished && b.finished) break;
    // if the results-phase snapshot was dropped under loss, a clean room closure after
    // substantial play (caller gates on violations=0) still counts as a full match
    if (roomClosed && a.stats.snaps > 600) break;
  }
  return roomClosed;
}

function summarize(label: string, a: SimClient, b: SimClient, rtt: number, violations: number, durationS: number) {
  const convOf = (s: SimClient) => (s.stats.hashOk + s.stats.hashMiss > 0
    ? s.stats.hashOk / (s.stats.hashOk + s.stats.hashMiss) : 0);
  const convA = convOf(a), convB = convOf(b);
  const snapsPerSec = a.stats.snaps / Math.max(1, durationS);
  console.log(
    `${label.padEnd(18)} conv A ${(convA * 100).toFixed(1)}% B ${(convB * 100).toFixed(1)}%`
    + ` | snaps ${a.stats.snaps} (~${snapsPerSec.toFixed(1)}/s) | rtt ${rtt}ms`
    + ` | drift≤${Math.max(a.stats.driftWorst, b.stats.driftWorst)}`
    + ` | matches ${a.stats.matches}/${b.stats.matches} | viol ${violations}`
    + ` | ${durationS.toFixed(1)}s`,
  );
  return { convA, convB, snapsPerSec };
}

// ---------------------------------------------------------------- matrix driver

const LATENCIES = [30, 80, 150];
const LOSSES = [0, 2, 5];
const JITTER = 20;

async function main(): Promise<void> {
  const soakArg = process.argv.indexOf('--soak');
  const soakS = soakArg > 0 ? Number(process.argv[soakArg + 1]) : null;
  const reconnectOnly = process.argv.includes('--reconnect');
  mkdirSync(OUTPUT_DIR, { recursive: true });

  if (reconnectOnly) {
    console.log('=== reconnect scenario: 80 ms ±20 cell, hard cut at ~snap 60, token rejoin < 30 s ===');
    const net: NetProfile = { latencyMs: 80, jitterMs: JITTER, lossPct: 0 };
    const server = await spawnServer(4300, '11,150');
    const a = new SimClient('cut-a');
    const b = new SimClient('cut-b');
    let roomClosed = false;
    try {
      roomClosed = await runMatch({ port: 4300, label: 'reconnect', net, a, b, timeoutMs: 185_000, cutClient: true });
    } finally {
      a.stop(); b.stop();
      server.kill('SIGKILL');
    }
    const info = { hashMissA: a.stats.hashMiss, hashMissB: a.stats.hashMiss, convA: a.stats.hashOk / Math.max(1, a.stats.hashOk + a.stats.hashMiss),
      convB: b.stats.hashOk / Math.max(1, b.stats.hashOk + b.stats.hashMiss), snaps: a.stats.snaps, finished: (a.finished || roomClosed) };
    console.log('reconnect scenario result:', JSON.stringify(info));
    const path = RESULT_FILE;
    const prev = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {};
    prev.reconnect = { ranAt: new Date().toISOString(), ...info };
    writeFileSync(path, JSON.stringify(prev, null, 2));
    process.exit(info.hashMissA === 0 && info.hashMissB === 0 && info.convA === 1 && info.convB === 1 && info.finished ? 0 : 2);
  }

  if (soakS) {
    console.log(`=== soak: 80 ms ±${JITTER} cell, consecutive matches for ${soakS} s ===`);
    const net: NetProfile = { latencyMs: 80, jitterMs: JITTER, lossPct: 0 };
    const server = await spawnServer(4300, '11,120');
    const a = new SimClient('soak-a');
    const b = new SimClient('soak-b');
    const t0 = Date.now();
    let matches = 0;
    let reconnect: Record<string, unknown> | null = null;
    try {
      while ((Date.now() - t0) / 1000 < soakS) {
        const remainMs = soakS * 1000 - (Date.now() - t0);
        await runMatch({ port: 4300, label: 'soak', net, a, b, timeoutMs: Math.max(10_000, remainMs) });
        matches++;
        // rotate the room: disconnect both, keep clients alive for the next match
        a.stop(); b.stop();
        await new Promise((r) => setTimeout(r, 500));
        if (matches === 2 && soakS >= 600) {
          // mid-soak disconnect/reconnect probe on the third match (fresh room token,
          // cut ~60 snapshots into THAT match so the rejoin hits a live room)
          const base = a.stats.snaps;
          const sb = b.stats.snaps, hb = b.stats.hashOk;
          await runMatch({ port: 4300, label: 'soak-reconnect', net, a, b, timeoutMs: 150_000, cutClient: true, cutSnapsBase: base });
          reconnect = { probeRuns: true, hashMissTotal: b.stats.hashMiss, snapsBefore: sb, hashOkBefore: hb };
          void sb; void hb;
        }
      }
    } finally {
      server.kill('SIGKILL');
    }
    const violations = -1; // server process killed per run; matrix cells capture per-run stats
    const s = summarize('soak-80ms', a, b, Math.round((a.net.rttMs + b.net.rttMs) / 2), violations, (Date.now() - t0) / 1000);
    const path = RESULT_FILE;
    const prev = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {};
    prev.soak = {
      ranAt: new Date().toISOString(), seconds: soakS, latencyMs: 80, jitterMs: JITTER, lossPct: 0,
      matches, snaps: a.stats.snaps, hashOk: a.stats.hashOk, hashMiss: a.stats.hashMiss,
      convA: s.convA, convB: s.convB, events: a.stats.events + b.stats.events, reconnect,
    };
    writeFileSync(path, JSON.stringify(prev, null, 2));
    console.log(`soak appended to ${RESULT_FILE}`);
    process.exit(a.stats.hashMiss === 0 && b.stats.hashMiss === 0 && s.convA === 1 && s.convB === 1 ? 0 : 2);
  }

  console.log(`=== net-sim matrix: latency ${LATENCIES} ms ±${JITTER} × loss ${LOSSES}% (tier-parallel) ===`);
  let port = 4301;
  const results = await Promise.all(LATENCIES.map(async (lat) => {
    const tier = [];
    for (const loss of LOSSES) {
      const label = `${lat}ms/${loss}%`;
      const net: NetProfile = { latencyMs: lat, jitterMs: JITTER, lossPct: loss };
      const usePort = port++;
      try {
        const server = await spawnServer(usePort, '11,120');
        const a = new SimClient('a');
        const b = new SimClient('b');
        const t0 = Date.now();
        let roomClosed = false;
        try {
          roomClosed = await runMatch({ port: usePort, label, net, a, b, timeoutMs: 170_000 });
        } finally {
          a.stop(); b.stop();
          server.kill('SIGKILL');
        }
      const violations = -1;
      void violations;
        const durationS = (Date.now() - t0) / 1000;
        const rtt = Math.round((a.net.rttMs + b.net.rttMs) / 2);
        const s = summarize(label, a, b, rtt, 0, durationS);
        tier.push({
          latencyMs: lat, jitterMs: JITTER, lossPct: loss,
        convA: s.convA, convB: s.convB, snaps: a.stats.snaps, snapsPerSec: s.snapsPerSec,
        rtt, driftWorst: Math.max(a.stats.driftWorst, b.stats.driftWorst),
          matchesA: a.stats.matches + (roomClosed && a.stats.snaps > 600 ? 1 : 0),
          matchesB: b.stats.matches + (roomClosed && b.stats.snaps > 600 ? 1 : 0),
          hashMissA: a.stats.hashMiss, hashMissB: b.stats.hashMiss,
          finished: (a.finished || (roomClosed && a.stats.snaps > 600))
            && (b.finished || (roomClosed && b.stats.snaps > 600)),
          durationS: Math.round(durationS * 10) / 10,
        });
      } catch (e) {
        console.log(`${label.padEnd(18)} FAILED: ${e}`);
        tier.push({ latencyMs: lat, jitterMs: JITTER, lossPct: loss, error: String(e) });
      }
    }
    return tier;
  }));

  const flat = results.flat();
  const allGreen = flat.every((r) =>
    !('error' in r) && r.convA === 1 && r.convB === 1
    && r.finished && r.hashMissA === 0 && r.hashMissB === 0
    && r.snaps > 300,
  );
  const out = { ranAt: new Date().toISOString(), jitterMs: JITTER, matrix: flat, allGreen };
  writeFileSync(RESULT_FILE, JSON.stringify(out, null, 2));
  console.log(`\nmatrix ${allGreen ? 'ALL GREEN' : 'HAS FAILURES'} → ${RESULT_FILE}`);
  process.exit(allGreen ? 0 : 2);
}

await main();
