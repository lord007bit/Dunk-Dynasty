/**
 * Phase-5 game client: LOCAL 1v1 (P4 slice) + ONLINE authoritative multiplayer +
 * SHOOTING RACE (racks/streaks/ticker) + PRACTICE (drills + coach overlay).
 *
 * Net model (G.1, implemented): the server owns the only authoritative Game. The client
 * runs a prediction sim (same seed/config, both-human slots), applies its OWN input at
 * 120 Hz, sends it at 60 Hz, and on every snapshot (30 Hz) restores the authoritative
 * state bit-exactly (DDSN) and replays its unacked own inputs (rollback-reconciliation).
 * The remote player renders from a 100 ms interpolation buffer over snapshots.
 * Scores/results exist ONLY server-side — the client HUD reads reconciled server state.
 *
 * Pipeline: INPUT (keyboard, quantized) → SIM (fixed 120 Hz accumulator, clamped) →
 * RENDER (top-down canvas). Hooks on `__game` (superset of the P4 contract — e2e stable).
 */
import {
  createGame, createAI, NEUTRAL_INPUT, COURT, DEFAULT_HOOP, SHOOT, TICK,
  applyMatchSnapshot, RACE_SPOTS,
  type Game, type GameConfig, type DifficultyName, type PlayerInput, type AIController,
  type MatchState, type FlowState, type PlayerStats,
} from '@dd/sim';
import { GameKeyboard } from './keyboard';
import { PracticeTracker } from './practice';
import { resultLabel, scoreLabel } from './presentation';
import {
  NetClient, FLAG, HELLO_MODE, EVENT_KIND, PROTO_VERSION,
  type WelcomeInfo, type SnapshotFrame,
} from '@dd/net';

declare const __DD_OFFLINE_BUILD__: boolean;
declare global {
  interface Window { __DD_DESKTOP__?: { offline: boolean; runtime: string } }
}
const OFFLINE_RUNTIME = __DD_OFFLINE_BUILD__ || window.__DD_DESKTOP__?.offline === true || document.body.dataset.ddRuntime === 'electron-offline';

const canvas = document.getElementById('c') as HTMLCanvasElement;
const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;

interface GameHooks {
  ready: boolean;
  error: string | null;
  summary: () => unknown;
  start: (diff: DifficultyName, seed?: number) => boolean;
  step: (n: number) => void;
  queue: (edges: Partial<PlayerInput>) => boolean;
  setPaused: (b: boolean) => boolean;
  autopilot: (on: boolean) => boolean;
  net: (action: 'queue' | 'race' | 'practice' | 'create' | 'join' | 'forfeit', code?: string) => boolean;
  debug?: () => { keys: string[]; humanInput: PlayerInput; paused: boolean; mode: string };
}
const hooks: GameHooks = {
  ready: false, error: null,
  summary: () => null, start: () => false, step: () => {}, queue: () => false, setPaused: () => false,
  autopilot: () => false, net: () => false,
};
(window as unknown as { __game: GameHooks }).__game = hooks;

const rimX = DEFAULT_HOOP.rimCenter[0];
type Mode = 'menu' | 'local' | 'net' | 'practice';
let mode: Mode = 'menu';
let paused = false;
let currentDiff: DifficultyName = 'pro';
let game: Game | null = null; // local + practice prediction/authority
const humanInput: PlayerInput = { ...NEUTRAL_INPUT };
let lastEventText = '';
let lastEventT = 0;
let autopilot: AIController | null = null;
let practice = false;
let watching = false;
let localReason = '';
let coachToast = '';
let coachToastT = 0;

function newGame(diff: DifficultyName, humanSlot: 0 | 1 | null, seed?: number): void {
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  const old = netCtl; netCtl = null; old?.close(); cancelQueueBtn.hidden = true; setNetStatus('');
  currentDiff = diff;
  const config: GameConfig = { difficulty: diff, seed: seed ?? (Math.random() * 0xffffffff) >>> 0, humanSlot };
  game = createGame(config);
  game.start();
  lastEventText = '';
  resetSession();
}

// ---------- input ----------
const keyboard = new GameKeyboard();
const gameKeys = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ShiftLeft', 'ShiftRight', 'Space', 'KeyJ', 'KeyK', 'KeyL', 'KeyU', 'KeyI']);
function clearInput(): void { keyboard.clear(); Object.assign(humanInput, NEUTRAL_INPUT); }
window.addEventListener('keydown', (e) => {
  if (e.code === 'KeyR' && game && (mode === 'local' || mode === 'practice') && game.flowState.phase === 'results') {
    e.preventDefault(); startRematch(); return;
  }
  const active = mode !== 'menu' && (mode === 'net' ? netCtl?.sim : game);
  if (!active || active.flowState.phase !== 'play' || e.target instanceof HTMLInputElement || e.target instanceof HTMLButtonElement) return;
  if (gameKeys.has(e.code)) { e.preventDefault(); keyboard.down(e.code); }
});
window.addEventListener('keyup', (e) => { keyboard.up(e.code); });
window.addEventListener('blur', clearInput);
document.addEventListener('visibilitychange', () => { if (document.hidden) clearInput(); });

// ---------- net controller ----------
interface SnapRecord { tick: number; remoteX: number; remoteZ: number; remoteFx: number; remoteFz: number; ballX: number; ballY: number; ballZ: number }

class NetGame {
  client: NetClient;
  seat: 0 | 1 = 0;
  sim: Game | null = null;
  diff: DifficultyName = 'pro';
  raceMode = false;
  practiceOnly = false;
  pending: Array<{ tick: number; input: PlayerInput; flags: number; seq: number }> = [];
  interpBuf: SnapRecord[] = [];
  raceExt: Uint8Array | null = null;
  hashOk = 0;
  hashMiss = 0;
  code = '';
  autopilotOn = false;
  private ai: AIController | null = null;
  private sendFlip = false;
  private pendingFlags = 0;
  authoritativeResult = false;
  authoritativeScore: [number, number] = [0, 0];
  authoritativeStats: [PlayerStats, PlayerStats] | null = null;
  resultReason = '';
  private ws: WebSocket | null = null;
  private lastEvent = '';

  constructor() {
    this.client = new NetClient({
      onWelcome: (w) => this.onWelcome(w),
      onGo: () => this.onGo(),
      onSnapshot: (snap) => this.onSnapshot(snap),
      onEvent: (kind, a, b, text) => this.onEvent(kind, a, b, text),
      onDisconnect: (reason) => {
        setNetStatus(`disconnected (${reason})`);
        if (netCtl !== this) return;
        cancelQueueBtn.hidden = true;
        if (mode === 'net' && !this.authoritativeResult) { mode = 'menu'; game = null; showMenu(); } else if (mode === 'menu') { netCtl = null; }
      },
      onRtt: (ms) => setNetStatus(`live · seat ${this.seat === 0 ? 'A' : 'B'} · ${this.code ? `room ${this.code}` : 'queued'} · rtt ${ms | 0} ms`),
      onPhase: () => {},
    });
  }

  connect(helloMode: number, code?: string): void {
    const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/net`);
    this.ws = ws;
    this.client.attach({
      send: (d: Uint8Array) => ws.send(d),
      close: (c?: number) => ws.close(c),
      get readyState() { return ws.readyState as number; },
      onopen: null, onmessage: null, onclose: null, onerror: null,
    } as never, { mode: helloMode, code, difficulty: ['rookie', 'pro', 'allstar', 'legend'].indexOf(currentDiff), name: 'you' });
    // bridge browser events → ISocketLike callbacks
    const sock = this.client as unknown as { socket: { onopen: (() => void) | null; onmessage: ((d: Uint8Array) => void) | null; onclose: (() => void) | null } | null };
    ws.onopen = () => sock.socket?.onopen?.();
    ws.onmessage = (ev: MessageEvent) => {
      const data = ev.data as ArrayBuffer | Blob;
      if (data instanceof ArrayBuffer) sock.socket?.onmessage?.(new Uint8Array(data));
      else data.arrayBuffer().then((ab: ArrayBuffer) => sock.socket?.onmessage?.(new Uint8Array(ab)));
    };
    ws.onclose = () => sock.socket?.onclose?.();
    this.client.startPing();
  }

  private onWelcome(w: WelcomeInfo): void {
    this.seat = w.seat as 0 | 1;
    this.diff = (['rookie', 'pro', 'allstar', 'legend'] as DifficultyName[])[w.difficulty] ?? 'pro';
    this.raceMode = w.mode === 1;
    this.code = w.code;
    this.sim = createGame({
      difficulty: this.diff, seed: w.seed, humanSlot: 'both',
      quick: { targetScore: w.targetScore || undefined, matchCapS: w.capS || undefined },
    });
    this.ai = createAI('pro', w.seed ^ 0x5eed, this.seat); // autopilot driver (client-side intent only)
    this.pending = [];
    this.interpBuf = [];
    setNetStatus(`connected · seat ${this.seat === 0 ? 'A' : 'B'}${this.code ? ` · room ${this.code}` : ''}`);
  }

  private onGo(): void {
    if (!this.sim) return;
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    mode = 'net'; practice = false; watching = false; game = null; resetSession();
    cancelQueueBtn.hidden = true;
    menuEl.style.display = 'none';
    controlsEl.style.display = 'block';
    this.sim.start();
  }

  private onSnapshot(snap: SnapshotFrame): void {
    if (!this.sim) return;
    const own = this.seat;
    const remote = (1 - own) as 0 | 1;
    // capture remote pre-restore for the interpolation buffer
    const st = this.sim.match.state;
    this.interpBuf.push({
      tick: snap.tick,
      remoteX: st.players[remote].x, remoteZ: st.players[remote].z,
      remoteFx: st.players[remote].fx, remoteFz: st.players[remote].fz,
      ballX: st.ball.x, ballY: st.ball.y, ballZ: st.ball.z,
    });
    if (this.interpBuf.length > 40) this.interpBuf.shift();
    // authoritative restore (bit-exact DDSN) — hash BEFORE replaying pending inputs:
    // the restored state must equal the server's own hash at this tick (convergence proof)
    applyMatchSnapshot({ match: this.sim.match, flow: this.sim.flowState, stats: this.sim.stats }, snap.full);
    this.raceExt = snap.ext;
    this.authoritativeScore = [...this.sim.match.state.score];
    this.authoritativeStats = [{ ...this.sim.stats[0] }, { ...this.sim.stats[1] }];
    this.authoritativeResult = this.sim.flowState.phase === 'results';
    if (snap.serverHash) {
      if (this.sim.hash() === snap.serverHash) this.hashOk++;
      else {
        this.hashMiss++;
        // miss forensics: tick, frame kind, body length, both hashes (e2e captures console)
        console.warn('[net] hashMiss tick', snap.tick, snap.baseline ? 'baseline' : 'delta',
          'len', snap.full.length, 'server', snap.serverHash, 'client', this.sim.hash());
      }
    }
    // rollback-reconciliation: replay own unacked inputs (server state already includes
    // remote inputs; own pending inputs re-predict on top of the restored state)
    const pending = this.pending;
    this.pending = [];
    for (const rec of pending) {
      if (rec.tick <= snap.tick || this.authoritativeResult) continue;
      this.pending.push(rec);
      const pair = own === 0
        ? [rec.input, NEUTRAL_INPUT]
        : [NEUTRAL_INPUT, rec.input];
      this.sim.stepInputs(pair as [PlayerInput, PlayerInput]);
    }
  }

  private onEvent(kind: number, _a: number, _b: number, text: string): void {
    if (kind === EVENT_KIND.RACK_ADVANCE) this.lastEvent = text;
    if (kind === EVENT_KIND.STREAK) this.lastEvent = text;
    if (kind === EVENT_KIND.RACE_WIN) this.lastEvent = text;
    if (kind === EVENT_KIND.FORFEIT) { this.lastEvent = text; this.resultReason = text; }
    if (kind === EVENT_KIND.OPPONENT_LEFT) this.lastEvent = text;
    if (text) { coachToast = text; coachToastT = 1500; }
  }

  /** per-sim-tick driver (120 Hz): own input → prediction sim; every 2nd tick → send (60 Hz) */
  step(): void {
    if (!this.sim || !this.client.welcome || this.authoritativeResult) return;
    const own = this.seat;
    let input: PlayerInput;
    if (this.autopilotOn && this.ai) {
      this.ai.step(this.sim.match.state, this.sim.flowState, rimX);
      input = { ...this.ai.input };
    } else {
      input = humanInput;
    }
    const pair = own === 0 ? [input, NEUTRAL_INPUT] : [NEUTRAL_INPUT, input];
    const ev = this.sim.stepInputs(pair as [PlayerInput, PlayerInput]);
    if (ev.type !== 'none' && ev.type !== 'bounce') { lastEventText = ev.type; lastEventT = performance.now(); }
    const tick = this.sim.match.state.tick;
    let flags = 0;
    if (input.sprint) flags |= FLAG.SPRINT;
    if (input.shootHeld) flags |= FLAG.SHOOT_HELD;
    if (input.shootRelease) flags |= FLAG.SHOOT_RELEASE;
    if (input.crossover) flags |= FLAG.CROSSOVER;
    if (input.fake) flags |= FLAG.FAKE;
    if (input.stepBack) flags |= FLAG.STEP_BACK;
    if (input.steal) flags |= FLAG.STEAL;
    if (input.block) flags |= FLAG.BLOCK;
    const edges = FLAG.SHOOT_RELEASE | FLAG.CROSSOVER | FLAG.FAKE | FLAG.STEP_BACK | FLAG.STEAL | FLAG.BLOCK;
    this.pendingFlags |= flags & edges;
    this.sendFlip = !this.sendFlip;
    if (this.sendFlip) { // 60 Hz input pace (G.1)
      flags |= this.pendingFlags;
      this.pendingFlags = 0;
      const seq = this.client.serverAckSeq + this.pending.length + 1;
      this.client.sendInput({ mx: input.mx, mz: input.mz, flags, clientTick: tick & 0xffff });
      this.pending.push({ tick, input: { ...input }, flags, seq });
      if (this.pending.length > 240) this.pending.shift();
    }
  }

  /** remote player position interpolated ~100 ms behind the latest snapshot (G.1) */
  remoteInterpolated(): { x: number; z: number; fx: number; fz: number } | null {
    if (this.interpBuf.length === 0) return null;
    const latest = this.interpBuf[this.interpBuf.length - 1];
    const target = this.sim ? this.sim.match.state.tick - 12 : latest.tick; // 100 ms at 120 Hz
    let a = this.interpBuf[0], b = this.interpBuf[this.interpBuf.length - 1];
    for (let i = 0; i < this.interpBuf.length - 1; i++) {
      if (this.interpBuf[i].tick <= target && this.interpBuf[i + 1].tick >= target) {
        a = this.interpBuf[i]; b = this.interpBuf[i + 1];
        break;
      }
    }
    const span = Math.max(1, b.tick - a.tick);
    const f = Math.max(0, Math.min(1, (target - a.tick) / span));
    return {
      x: a.remoteX + (b.remoteX - a.remoteX) * f,
      z: a.remoteZ + (b.remoteZ - a.remoteZ) * f,
      fx: a.remoteFx, fz: a.remoteFz,
    };
  }

  raceInfo(): { rack: number; streak: number; pts: number }[] {
    if (!this.raceExt || this.raceExt.length < 7) return [];
    return [
      { rack: this.raceExt[1], streak: this.raceExt[2], pts: this.raceExt[3] },
      { rack: this.raceExt[4], streak: this.raceExt[5], pts: this.raceExt[6] },
    ];
  }

  close(): void {
    this.client.leave();
    this.ws?.close();
    this.ws = null;
  }
}

let netCtl: NetGame | null = null;

function setNetStatus(text: string): void {
  const el = document.getElementById('netStatus') as HTMLDivElement;
  el.textContent = text;
  el.style.display = text ? 'block' : 'none';
}

function showMenu(): void {
  clearInput();
  menuEl.style.display = 'flex';
  controlsEl.style.display = 'block';
  resultsEl.classList.remove('screen-open');
  actionsEl.style.display = 'none';
  drillEl.style.display = 'none';
  bannerEl.style.display = 'none';
  scoreEl.textContent = ''; clockEl.textContent = ''; shotClockEl.textContent = ''; statsEl.textContent = '';
}

// ---------- practice mode (drills + coach overlay; offline, localStorage progress) ----------
const PRACTICE_KEY = 'dd-practice-v1';
const DRILLS = [
  { id: 'meter3', label: 'Meter Monk — 3 consecutive jump-shot makes' },
  { id: 'threes3', label: 'Deep Threat — 3 three-pointers' },
  { id: 'steals2', label: 'Pickpocket — 2 steals in one match' },
  { id: 'rebs3', label: 'Glass Cleaner — 3 rebounds' },
] as const;

function practiceProgress(): Record<string, boolean> {
  try { return JSON.parse(localStorage.getItem(PRACTICE_KEY) ?? '{}') as Record<string, boolean>; } catch { return {}; }
}
function markDrill(id: string): void {
  const p = practiceProgress();
  if (!p[id]) {
    p[id] = true;
    localStorage.setItem(PRACTICE_KEY, JSON.stringify(p));
    coachToast = `DRILL COMPLETE — ${DRILLS.find((d) => d.id === id)?.label ?? id}`;
    coachToastT = 3500;
  }
}

function coachFeedback(): void {
  if (!game) return;
  const p0 = game.match.state.players[0];
  // release edge: possession HELD(0) → SHOT(0)
  if (prevPossHeld0 && game.match.state.possession.kind === 'SHOT' && game.match.state.possession.shooter === 0) {
    const err = prevCharge - SHOOT.meterMaxCharge / 2;
    const ms = Math.round(Math.abs(err) * 1000);
    coachToast = err < -0.005 ? `EARLY −${ms} ms` : err > 0.005 ? `LATE +${ms} ms` : 'PERFECT RELEASE';
    coachToastT = 1600;
  }
  prevCharge = p0.charging ? p0.charge : prevCharge;
  prevPossHeld0 = game.match.state.possession.kind === 'HELD' && game.match.state.possession.player === 0;
}
let prevPossHeld0 = false;
let prevCharge = 0;

const practiceTracker = new PracticeTracker();
function resetSession(): void {
  clearInput(); practiceTracker.reset(); prevPossHeld0 = false; prevCharge = 0;
  coachToast = ''; coachToastT = 0; autopilot = null; localReason = '';
}
function practiceCheck(): void {
  if (!game || !practice) return;
  const done = practiceProgress();
  drillEl.textContent = DRILLS.map(d => `${done[d.id] ? '✓' : '○'} ${d.label}`).join(' | ');
}

// ---------- HUD DOM refs ----------
const scoreEl = document.getElementById('score') as HTMLDivElement;
const clockEl = document.getElementById('clock') as HTMLDivElement;
const shotClockEl = document.getElementById('shotclock') as HTMLDivElement;
const bannerEl = document.getElementById('banner') as HTMLDivElement;
const statsEl = document.getElementById('stats') as HTMLDivElement;
const menuEl = document.getElementById('menu') as HTMLDivElement;
const controlsEl = document.getElementById('controls') as HTMLDivElement;
const meterEl = document.getElementById('meter') as HTMLDivElement;
const meterFillEl = document.getElementById('meterfill') as HTMLDivElement;
const coachEl = document.getElementById('coach') as HTMLDivElement;
const rematchBtn = document.getElementById('rematch') as HTMLButtonElement;
const resultsEl = document.getElementById('results') as HTMLDivElement;
const actionsEl = document.getElementById('gameActions') as HTMLDivElement;
const drillEl = document.getElementById('drillProgress') as HTMLDivElement;
const cancelQueueBtn = document.getElementById('cancelQueue') as HTMLButtonElement;
function returnToMenu(): void {
  const old = netCtl; netCtl = null; old?.close();
  game = null; mode = 'menu'; practice = false; watching = false;
  resetSession(); setNetStatus(''); cancelQueueBtn.hidden = true; showMenu();
}
function startRematch(): void {
  if (game?.rematch()) { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); resetSession(); resultsEl.classList.remove('screen-open'); }
}
document.getElementById('returnMenu')?.addEventListener('click', returnToMenu);
document.getElementById('resMenu')?.addEventListener('click', returnToMenu);
document.getElementById('resRematch')?.addEventListener('click', startRematch);
document.getElementById('forfeit')?.addEventListener('click', () => {
  if (mode === 'net') netCtl?.client.forfeit();
  else if (game && game.flowState.phase !== 'results') {
    const f = game.flowState;
    if (f.phase === 'intro') game.flow.transition('countdown');
    if (f.phase === 'countdown' || f.phase === 'beat') game.flow.transition('play');
    if (f.phase === 'play') { f.winner = 1; localReason = 'You forfeited.'; game.flow.transition('results'); }
  }
  clearInput();
});
cancelQueueBtn.addEventListener('click', returnToMenu);
document.getElementById('resetPractice')?.addEventListener('click', () => {
  localStorage.removeItem(PRACTICE_KEY); practiceTracker.reset(); setNetStatus('Practice milestones reset.');
});
function connectNet(helloMode: number, status: string, code?: string): void {
  if (__DD_OFFLINE_BUILD__ || OFFLINE_RUNTIME) return;
  const old = netCtl; netCtl = null; old?.close();
  netCtl = new NetGame(); cancelQueueBtn.hidden = false;
  netCtl.connect(helloMode, code); setNetStatus(status);
}


// menu buttons (local modes)
for (const b of Array.from(document.querySelectorAll('[data-diff]'))) {
  b.addEventListener('click', () => {
    menuEl.style.display = 'none';
    controlsEl.style.display = 'block';
    practice = false; watching = false;
    mode = 'local';
    newGame((b as HTMLElement).dataset.diff as DifficultyName, 0);
  });
}
const vsAiBtn = document.getElementById('watch') as HTMLButtonElement;
vsAiBtn.addEventListener('click', () => {
  menuEl.style.display = 'none';
  controlsEl.style.display = 'block';
  practice = false; watching = true;
  mode = 'local';
  newGame(currentDiff, null);
});
rematchBtn.addEventListener('click', startRematch);

// net + practice menu
document.getElementById('online')?.addEventListener('click', () => {
  connectNet(HELLO_MODE.QUEUE_1V1, 'queueing 1v1…');
});
document.getElementById('race')?.addEventListener('click', () => {
  connectNet(HELLO_MODE.VS_AI_RACE, 'starting shooting race vs AI…');
});
document.getElementById('createRoom')?.addEventListener('click', () => {
  connectNet(HELLO_MODE.CREATE_ROOM, 'creating private room…');
});
document.getElementById('joinRoom')?.addEventListener('click', () => {
  const code = ((document.getElementById('codeInput') as HTMLInputElement).value || '').toUpperCase().trim();
  if (!/^[A-Z0-9]{4,6}$/.test(code)) { setNetStatus('enter a valid room code first'); return; }
  connectNet(HELLO_MODE.JOIN_ROOM, `joining room ${code}…`, code);
});
document.getElementById('practice')?.addEventListener('click', () => {
  menuEl.style.display = 'none';
  controlsEl.style.display = 'block';
  practice = true; watching = false;
  mode = 'practice';
  newGame(currentDiff, 0);
  const done = practiceProgress();
  const list = DRILLS.map((d: { id: string; label: string }) => `${done[d.id] ? '✔' : '·'} ${d.label}`).join('   |   ');
  coachToast = `PRACTICE — ${list}`;
  coachToastT = 6000;
});

// ---------- render ----------
const W = COURT.courtW, D = COURT.courtD;
function scale(): number {
  return Math.min(canvas.width / (W + 4), canvas.height / (D + 4));
}
function worldToPx(x: number, z: number): [number, number] {
  const s = scale();
  return [canvas.width / 2 + x * s, canvas.height / 2 + z * s];
}

interface RenderView {
  state: MatchState;
  flow: FlowState;
  remoteOverride: { x: number; z: number; fx: number; fz: number } | null;
  race: { rack: number; streak: number; pts: number }[] | null;
  humanSeat: 0 | 1 | null;
  raceMode: boolean;
}

function render(v: RenderView): void {
  const s = scale();
  ctx.fillStyle = '#101418';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const [cx, cz] = worldToPx(0, 0);
  ctx.fillStyle = '#1d2b22';
  ctx.fillRect(cx - (W / 2) * s, cz - (D / 2) * s, W * s, D * s);
  ctx.strokeStyle = '#3a5a44';
  ctx.lineWidth = 2;
  ctx.strokeRect(cx - (W / 2) * s, cz - (D / 2) * s, W * s, D * s);
  ctx.beginPath();
  ctx.strokeStyle = '#2f4a38';
  ctx.arc(cx + rimX * s, cz, 6.75 * s, -Math.PI / 2.6, Math.PI / 2.6, false);
  ctx.stroke();
  const board = DEFAULT_HOOP.boardCenter;
  ctx.strokeStyle = '#c8c8c8';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(cx + board[0] * s, cz + (board[2] - 0.9) * s);
  ctx.lineTo(cx + board[0] * s, cz + (board[2] + 0.9) * s);
  ctx.stroke();
  ctx.strokeStyle = '#e05555';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(cx + rimX * s, cz, 0.2286 * s, 0, Math.PI * 2);
  ctx.stroke();

  // race rack spots + current-spot highlight
  if (v.raceMode) {
    const spots = RACE_SPOTS(rimX);
    const own = v.humanSeat ?? 0;
    const ownRack = v.race ? v.race[own]?.rack ?? 0 : 0;
    spots.forEach((sp: { x: number; z: number }, i: number) => {
      const [px, pz] = worldToPx(sp.x, sp.z);
      ctx.beginPath();
      ctx.strokeStyle = i === ownRack ? '#ffd97a' : '#3a5a44';
      ctx.lineWidth = i === ownRack ? 3 : 1.5;
      ctx.arc(px, pz, 0.9 * s, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = i === ownRack ? '#ffd97a' : '#3a5a44';
      ctx.font = '11px system-ui';
      ctx.fillText(String(i + 1), px - 3, pz + 4);
    });
  }

  const st = v.state;
  for (let i = 0; i < st.players.length; i++) {
    const p = st.players[i];
    const rem = v.remoteOverride && i !== (v.humanSeat ?? 0) && v.humanSeat !== null ? v.remoteOverride : null;
    const [px, pz] = worldToPx(rem ? rem.x : p.x, rem ? rem.z : p.z);
    const r = 0.34 * s;
    const human = v.humanSeat === null ? true : i === v.humanSeat;
    ctx.fillStyle = human ? '#4d8ef0' : '#e07050';
    ctx.beginPath();
    ctx.arc(px, pz, r, 0, Math.PI * 2);
    ctx.fill();
    const fx = rem ? rem.fx : p.fx;
    const fz = rem ? rem.fz : p.fz;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(px + fx * r * 0.4, pz + fz * r * 0.4);
    ctx.lineTo(px + fx * r * 1.35, pz + fz * r * 1.35);
    ctx.stroke();
    if (p.charging && !rem) {
      const frac = Math.min(1, p.charge / (SHOOT.meterMaxCharge * 1.15));
      const ideal = (SHOOT.meterMaxCharge / 2) / (SHOOT.meterMaxCharge * 1.15);
      ctx.strokeStyle = frac >= ideal - 0.045 && frac <= ideal + 0.045 ? '#57e389' : '#f0c04d';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(px, pz, r + 6, -Math.PI / 2, -Math.PI / 2 + frac * Math.PI * 2);
      ctx.stroke();
    }
    if (v.flow.attacker === i && v.flow.phase === 'play') {
      ctx.strokeStyle = '#ffffff55';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(px, pz, r + 10, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
  const b = st.ball;
  const [bx, bz] = worldToPx(b.x, b.z);
  ctx.fillStyle = '#e8a33d';
  ctx.beginPath();
  ctx.arc(bx, bz, Math.max(3, 0.1213 * s * Math.min(1.6, 1 + b.y * 0.35)), 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#00000066';
  ctx.lineWidth = 1;
  ctx.stroke();
}

function renderHud(): void {
  const active = mode === 'net' ? netCtl?.sim : game;
  if (!active) return;
  const f = active.flowState;
  const sc = mode === 'net' && netCtl ? netCtl.authoritativeScore : active.match.state.score;
  const race = mode === 'net' && netCtl?.raceMode ? netCtl.raceInfo() : null;
  if (race && race.length === 2) {
    const own = netCtl!.seat;
    scoreEl.textContent = `YOU ${race[own].pts} — ${race[1 - own].pts} AI  ·  racks ${race[own].rack + 1}/5 · streak ${race[own].streak}`;
  } else {
    const own = mode === 'net' ? netCtl?.seat ?? 0 : 0;
    scoreEl.textContent = scoreLabel(sc, own, mode === 'net' && !netCtl?.raceMode ? 'OPP' : 'AI', watching);
  }
  clockEl.textContent = f.suddenDeath ? 'SUDDEN DEATH' : fmtClock(f.matchClock);
  const sclock = Math.max(0, Math.ceil(f.shotClock));
  shotClockEl.textContent = `shot clock ${sclock}`;
  shotClockEl.style.color = f.shotClock < 5 ? '#ff6b6b' : '#cfd8dc';
  if (f.phase === 'results') {
    const w = f.winner;
    bannerEl.textContent = mode === 'net' && !netCtl?.authoritativeResult ? 'WAITING FOR SERVER' : resultLabel(w, mode === 'net' ? netCtl?.seat ?? 0 : 0, mode === 'net' && !netCtl?.raceMode ? 'OPP' : 'AI', watching);
    bannerEl.style.display = 'block';
  } else if (f.beat && f.beat.text) {
    bannerEl.textContent = f.beat.text;
    bannerEl.style.display = 'block';
  } else if (f.beat) {
    bannerEl.textContent = `${f.beat.kind}${f.beat.byPlayer >= 0 ? ` — P${f.beat.byPlayer + 1}` : ''}`;
    bannerEl.style.display = 'block';
  } else if (f.phase === 'countdown') {
    bannerEl.textContent = `GET READY — ${Math.ceil(f.phaseT)}`;
    bannerEl.style.display = 'block';
  } else {
    bannerEl.style.display = 'none';
    rematchBtn.style.display = 'none';
  }
  const own = mode === 'net' ? netCtl?.seat ?? 0 : 0;
  const stats = mode === 'net' && netCtl?.authoritativeStats ? netCtl.authoritativeStats : active.stats;
  const s0 = stats[own], s1 = stats[1 - own];
  statsEl.textContent = `pts ${s0.fgm * 2 + s0.tpm}/${s1.fgm * 2 + s1.tpm} · fga ${s0.fga}/${s1.fga} · stl ${s0.stl}/${s1.stl} · blk ${s0.blk}/${s1.blk}`;
  const isResults = f.phase === 'results' && (mode !== 'net' || !!netCtl?.authoritativeResult);
  resultsEl.classList.toggle('screen-open', isResults);
  actionsEl.style.display = isResults ? 'none' : 'flex';
  (document.getElementById('forfeit') as HTMLButtonElement).hidden = watching;
  drillEl.style.display = practice && !isResults ? 'block' : 'none';
  (document.getElementById('resTitle') as HTMLElement).textContent = isResults ? bannerEl.textContent : '';
  (document.getElementById('resScore') as HTMLElement).textContent = scoreEl.textContent;
  (document.getElementById('resStats') as HTMLElement).textContent = statsEl.textContent;
  (document.getElementById('resXp') as HTMLElement).textContent = mode === 'net' ? netCtl?.resultReason ?? '' : localReason;
  (document.getElementById('resRematch') as HTMLButtonElement).hidden = mode === 'net';
  rematchBtn.style.display = 'none';
  const meterSeat = mode === 'net' ? netCtl?.seat ?? 0 : 0;
  const p = active.match.state.players[meterSeat];
  if (p.charging) {
    meterEl.style.display = 'block';
    const frac = Math.min(1, p.charge / (SHOOT.meterMaxCharge * 1.15));
    meterFillEl.style.width = `${frac * 100}%`;
    const ideal = (SHOOT.meterMaxCharge / 2) / (SHOOT.meterMaxCharge * 1.15);
    meterFillEl.style.background = Math.abs(frac - ideal) < 0.045 ? '#57e389' : '#f0c04d';
  } else {
    meterEl.style.display = 'none';
  }
  // coach overlay (practice feedback + net events)
  if (coachToastT > 0) {
    coachEl.textContent = coachToast;
    coachEl.style.display = 'block';
  } else {
    coachEl.style.display = 'none';
  }
  if (lastEventText && performance.now() - lastEventT > 1500) lastEventText = '';
}

function fmtClock(s: number): string {
  const t = Math.max(0, Math.ceil(s));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
}

// ---------- main loop (fixed 120 Hz accumulator, clamped) ----------
let last = performance.now();
let acc = 0;
function frame(now: number): void {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (!paused) {
    acc += dt;
    while (acc >= TICK.dt) {
      acc -= TICK.dt;
      const active = mode === 'net' ? netCtl?.sim : game;
      if (active?.flowState.phase === 'play') Object.assign(humanInput, keyboard.next());
      else clearInput();
      if (mode === 'net' && netCtl) {
        netCtl.step();
      } else if (game && (mode === 'local' || mode === 'practice')) {
        if (autopilot && autopilotOn()) {
          autopilot.step(game.match.state, game.flowState, rimX);
          Object.assign(humanInput, autopilot.input);
        }
        const ev = game.step(humanInput);
        if (ev.type !== 'none' && ev.type !== 'bounce') {
          lastEventText = ev.type;
          lastEventT = performance.now();

        }
        if (practice) {
          for (const id of practiceTracker.update(ev, game.match.shotStyle, game.stats[0])) markDrill(id);
          coachFeedback();
        }
        humanInput.shootRelease = false;
      }
      practiceCheck();
    }
  }
  // render + HUD from the active source
  if (mode === 'net' && netCtl?.sim) {
    render({
      state: netCtl.sim.match.state,
      flow: netCtl.sim.flowState,
      remoteOverride: netCtl.remoteInterpolated(),
      race: netCtl.raceInfo(),
      humanSeat: netCtl.seat,
      raceMode: netCtl.raceMode,
    });
  } else if (game) {
    render({
      state: game.match.state,
      flow: game.flowState,
      remoteOverride: null,
      race: null,
      humanSeat: watching ? null : 0,
      raceMode: false,
    });
  }
  renderHud();
  if (coachToastT > 0) coachToastT -= dt * 1000;
  requestAnimationFrame(frame);
}

function autopilotOn(): boolean { return autopilot !== null; }

function resize(): void {
  canvas.width = canvas.clientWidth * (window.devicePixelRatio || 1);
  canvas.height = canvas.clientHeight * (window.devicePixelRatio || 1);
}
window.addEventListener('resize', resize);
resize();

// ---------- hooks (P4 contract superset + P5 net controls) ----------
hooks.summary = () => {
  if (mode === 'net' && netCtl?.sim) {
    const sim = netCtl.sim;
    const f = sim.flowState;
    const race = netCtl.raceInfo();
    return {
      phase: f.phase, score: [...sim.match.state.score], winner: f.winner,
      matchClock: +f.matchClock.toFixed(2), shotClock: +f.shotClock.toFixed(2),
      suddenDeath: f.suddenDeath, illegalTransitions: f.illegalTransitions,
      beat: f.beat?.text ?? null, tick: sim.match.state.tick,
      stats: [{ ...sim.stats[0] }, { ...sim.stats[1] }],
      poss: { kind: sim.match.state.possession.kind, player: sim.match.state.possession.kind === 'FREE' ? -1 : sim.match.state.possession.kind === 'HELD' ? sim.match.state.possession.player : sim.match.state.possession.shooter },
      difficulty: netCtl.diff, humanSlot: netCtl.seat,
      net: {
        seat: netCtl.seat, code: netCtl.code, race: netCtl.raceMode, rttMs: Math.round(netCtl.client.rttMs),
        ackSeq: netCtl.client.serverAckSeq, serverTick: netCtl.client.serverTick,
        pending: netCtl.pending.length, autopilot: netCtl.autopilotOn,
        hashOk: netCtl.hashOk, hashMiss: netCtl.hashMiss,
        racePts: race.length ? [race[0].pts, race[1].pts] : null,
      },
      mode: 'net',
    };
  }
  if (!game) return { phase: 'menu', mode };
  const f = game.flowState;
  return {
    phase: f.phase, score: [...game.match.state.score], winner: f.winner,
    matchClock: +f.matchClock.toFixed(2), shotClock: +f.shotClock.toFixed(2),
    suddenDeath: f.suddenDeath, illegalTransitions: f.illegalTransitions,
    beat: f.beat?.text ?? null, tick: game.match.state.tick,
    stats: [{ ...game.stats[0] }, { ...game.stats[1] }],
    poss: { kind: game.match.state.possession.kind, player: game.match.state.possession.kind === 'FREE' ? -1 : game.match.state.possession.kind === 'HELD' ? game.match.state.possession.player : game.match.state.possession.shooter },
    meter: { charging: game.match.state.players[0].charging, charge: +game.match.state.players[0].charge.toFixed(3), releaseCooldownT: +game.match.state.players[0].releaseCooldownT.toFixed(3) },
    difficulty: currentDiff, humanSlot: practice ? 0 : 0,
    mode, practice: { drills: practiceProgress(), meterRun: practiceTracker.meterRun },
  };
};
hooks.start = (diff, seed) => { menuEl.style.display = 'none'; controlsEl.style.display = 'none'; practice = false; mode = 'local'; newGame(diff, 0, seed); return true; };
hooks.step = (n) => { if (game) for (let i = 0; i < n; i++) game.step(humanInput); };
hooks.queue = (edges) => { Object.assign(humanInput, edges); return true; };
hooks.setPaused = (b) => { paused = b; return true; };
hooks.debug = () => ({ keys: keyboard.pressed(), humanInput: { ...humanInput }, paused, mode });
hooks.autopilot = (on) => {
  if (mode === 'net' && netCtl) { netCtl.autopilotOn = on; return true; }
  if (game) {
    autopilot = on ? createAI('pro', (Math.random() * 0xffffffff) >>> 0, 0) : null;
    return true;
  }
  return false;
};
hooks.net = (action, code) => {
  if (__DD_OFFLINE_BUILD__) {
    if (action === 'practice') { (document.getElementById('practice') as HTMLButtonElement).click(); return true; }
    return false;
  }
  if (OFFLINE_RUNTIME) return false;
  if (action === 'queue') { netCtl = new NetGame(); netCtl.connect(HELLO_MODE.QUEUE_1V1); setNetStatus('queueing 1v1…'); return true; }
  if (action === 'race') { netCtl = new NetGame(); netCtl.connect(HELLO_MODE.VS_AI_RACE); setNetStatus('starting shooting race vs AI…'); return true; }
  if (action === 'practice') { (document.getElementById('practice') as HTMLButtonElement).click(); return true; }
  if (action === 'create') { netCtl = new NetGame(); netCtl.connect(HELLO_MODE.CREATE_ROOM); setNetStatus('creating private room…'); return true; }
  if (action === 'join') { netCtl = new NetGame(); netCtl.connect(HELLO_MODE.JOIN_ROOM, code); setNetStatus(`joining room ${code}…`); return true; }
  if (action === 'forfeit') { netCtl?.client.forfeit(); return true; }
  return false;
};

function boot(): void {
  requestAnimationFrame(frame);
  hooks.ready = true;
  document.body.setAttribute('data-game', 'ok');
}
try {
  boot();
} catch (e) {
  hooks.error = String(e);
  document.body.setAttribute('data-game', 'error');
}
void PROTO_VERSION;
