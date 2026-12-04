/**
 * packages/server/net/room.ts — authoritative match room (Phase 5, G.1/G.2/G.3).
 *
 * The room owns the ONLY authoritative Game (packages/sim). Clients are authorities over
 * their own intent (60 Hz INPUT frames); the server:
 *   - steps the sim at 120 Hz (D-19) and broadcasts 30 Hz chunk-delta snapshots (G.2)
 *   - applies lag compensation to steal/block reach checks (RTT/2, bounded 250 ms)
 *   - validates every frame (rate caps, action caps, framing) → violations → kick
 *   - runs Shooting Race scoring (racks/streaks — mode layer above the sim)
 *   - handles disconnect (30 s rejoin window → forfeit) and reconnect (token + baseline)
 *
 * Clients NEVER report outcomes: there is no protocol op that can mutate score/winner.
 */
import { randomBytes, timingSafeEqual } from 'node:crypto';
import {
  createGame, createAI, NEUTRAL_INPUT, TICK, RULES, DEFAULT_HOOP, RACE_SPOTS,
  serializeMatchSnapshot,
  type Game, type PlayerInput, type AIController, type DifficultyName,
} from '@dd/sim';
import {
  OP, FLAG, DISCONNECT_REASON, EVENT_KIND, MAX_FRAME, CHUNK, MAX_CHUNKS,
  encodeFrame, encodeSnapshot, encodeEvent, encodeWelcome, decodeInputPayload,
  type QuantInput, type DecodedFrame,
} from '@dd/net';

const DIFFS: DifficultyName[] = ['rookie', 'pro', 'allstar', 'legend'];
const TICK_MS = TICK.dt * 1000; // 8.333… ms at 120 Hz
const SNAP_EVERY = 4; // 30 Hz snapshots (G.2)
const BASELINE_EVERY = 60; // snapshots between forced full baselines (2 s)
const REJOIN_WINDOW_MS = 30_000;
const VIOLATION_KICK = 8;
const VIOLATION_WINDOW_MS = 5_000;
const MAX_INPUT_RATE_PER_S = 300; // frames/s per seat (2.5× the 120/s budget, dev headroom)
const ACTION_CAP_PER_S = 3; // steal/block edges honored per second (sim cooldowns gate too)

export type RoomMode = '1v1' | 'race';

export interface RoomSeat {
  seat: 0 | 1;
  name: string;
  token: Uint8Array;
  socket: {
    send(data: Uint8Array): void;
    close(code?: number): void;
    readonly readyState: number;
  } | null;
  connected: boolean;
  disconnectAt: number;
  lastInput: QuantInput;
  /** unprocessed edge flags from the newest input (applied once, on the next sim tick) */
  pendingEdges: number | null;
  inputTimes: number[];
  actionTimes: number[];
  violations: Array<number>;
  ackSeq: number;
  isAi: boolean;
  ai: AIController | null;
}

export interface RaceProgress {
  rackIndex: number;
  streak: number;
  pts: number;
}

export type MatchFinalized = Readonly<{
  roomId: string; mode: RoomMode; winner: number | null; score: readonly [number, number];
  names: readonly [string, string]; aiSeats: readonly [boolean, boolean];
  stats: readonly [Readonly<Game['stats'][number]>, Readonly<Game['stats'][number]>];
  racePoints: readonly [number, number] | null; reason: string;
}>;
export type RoomHooks = {
  onClosed: (roomId: string) => void;
  onFinalized?: (result: MatchFinalized) => void;
};

let nextRoomId = 1;

export class Room {
  readonly id: string;
  readonly code: string | null;
  readonly mode: RoomMode;
  readonly difficulty: DifficultyName;
  readonly game: Game;
  readonly quick: { targetScore?: number; matchCapS?: number };
  seats: [RoomSeat | null, RoomSeat | null];
  race: [RaceProgress, RaceProgress];
  private acc = 0;
  private lastUpdate: number;
  private tickCount = 0;
  private snapCount = 0;
  private prevFull: Uint8Array | null = null;
  private started = false;
  private overAt: number | null = null;
  private hooks: RoomHooks;
  private finalized = false;
  private closed = false;
  private lastResultSnapshot = 0;
  /** server tick-cost telemetry (D-13 experiment) */
  tickMsSamples = 0;
  tickMsCount = 0;

  constructor(opts: { mode: RoomMode; difficulty: DifficultyName; seed: number; code: string | null; seat0Name: string; hooks: RoomHooks; aiSeat?: 0 | 1 | null; quick?: { targetScore?: number; matchCapS?: number } }) {
    this.id = `r${nextRoomId++}`;
    this.code = opts.code;
    this.mode = opts.mode;
    this.difficulty = opts.difficulty;
    this.hooks = opts.hooks;
    this.race = [
      { rackIndex: 0, streak: 0, pts: 0 },
      { rackIndex: 0, streak: 0, pts: 0 },
    ];
    this.quick = opts.quick ?? {};
    this.game = createGame({ difficulty: opts.difficulty, seed: opts.seed, humanSlot: 'both', quick: this.quick });
    const token = (): Uint8Array => randomBytes(16);
    const mkSeat = (seat: 0 | 1, name: string): RoomSeat => ({
      seat, name, token: token(), socket: null, connected: false, disconnectAt: 0,
      lastInput: { seq: 0, clientTick: 0, mx: 0, mz: 0, flags: 0 },
      pendingEdges: null, inputTimes: [], actionTimes: [], violations: [], ackSeq: 0, isAi: false, ai: null,
    });
    const s0 = mkSeat(0, opts.seat0Name);
    const s1 = mkSeat(1, opts.aiSeat === 1 ? 'AI' : 'waiting');
    if (opts.aiSeat === 1) {
      s1.isAi = true;
      s1.ai = createAI(opts.difficulty, (opts.seed ^ 0x9e3779b9) >>> 0, 1);
      s1.connected = true;
    }
    this.seats = [s0, s1];
    this.lastUpdate = Date.now();
  }

  /** attach a human to a free (or reconnecting) seat; returns the seat or null */
  attach(seat: 0 | 1, socket: RoomSeat['socket'], name: string): RoomSeat | null {
    const s = this.seats[seat];
    if (!s || !socket || s.isAi || s.connected || this.finalized) return null;
    s.socket = socket;
    s.connected = true;
    s.name = name || s.name;
    s.disconnectAt = 0;
    this.sendWelcome(s);
    if (s.connected && this.started) this.sendBaseline(s);
    if (!s.isAi) this.broadcastEvent(EVENT_KIND.OPPONENT_JOINED, seat, this.humanCount(), `${s.name} joined`);
    return s;
  }

  humanCount(): number {
    let n = 0;
    for (const s of this.seats) if (s && !s.isAi && s.connected) n++;
    return n;
  }

  freeSeat(): 0 | 1 | null {
    for (const seat of [0, 1] as const) {
      const s = this.seats[seat];
      if (s && s.isAi) continue;
      if (!this.started && !this.finalized && s && s.socket === null && s.disconnectAt === 0) return seat;
    }
    return null;
  }

  hasSeatToken(tokenHex: string): 0 | 1 | null {
    if (!/^[0-9a-f]{32}$/.test(tokenHex)) return null;
    const candidate = Buffer.from(tokenHex, 'hex');
    for (const seat of [0, 1] as const) {
      const s = this.seats[seat];
      if (s && timingSafeEqual(Buffer.from(s.token), candidate)) return seat;
    }
    return null;
  }

  /** A bearer token may only reclaim its disconnected seat during the rejoin window. */
  reconnect(tokenHex: string, socket: RoomSeat['socket'], now = Date.now()): 0 | 1 | null {
    const seat = this.hasSeatToken(tokenHex);
    if (seat === null || this.finalized) return null;
    const s = this.seats[seat]!;
    if (s.isAi || s.connected || s.disconnectAt === 0 || now - s.disconnectAt >= REJOIN_WINDOW_MS) return null;
    s.token = randomBytes(16); // invalidate the old token before sending the new one
    return this.attach(seat, socket, s.name) ? seat : null;
  }

  private sendWelcome(s: RoomSeat): void {
    if (!s.socket) return;
    const payload = encodeWelcome({
      ver: 1, seat: s.seat, token: s.token, seed: this.recordedSeed,
      difficulty: DIFFS.indexOf(this.difficulty),
      targetScore: this.quick.targetScore ?? (this.mode === 'race' ? 21 : RULES.targetScore),
      capS: this.quick.matchCapS ?? RULES.matchCapS, mode: this.mode === 'race' ? 1 : 0, code: this.code ?? '',
    });
    this.sendToSeat(s, encodeFrame(OP.WELCOME, payload));
  }

  /** the room's match seed — set by the manager at spawn; WELCOME carries it to clients */
  recordedSeed = 0;

  /** begin the match: flow.start + GO to all seats (clients spawn their prediction sims) */
  start(): void {
    if (this.started) return;
    this.started = true;
    this.game.start();
    for (const s of this.seats) {
      if (s && !s.isAi) this.sendToSeat(s, encodeFrame(OP.GO));
    }
  }

  handleFrame(seat: 0 | 1, frame: DecodedFrame): void {
    const s = this.seats[seat];
    if (!s || !s.connected || this.finalized) return;
    const now = Date.now();
    switch (frame.op) {
      case OP.INPUT: {
        if (!rateOk(s.inputTimes, now, MAX_INPUT_RATE_PER_S)) {
          this.violate(seat, 'input rate');
          return;
        }
        const inp = decodeInputPayload(frame.dv, frame.off, frame.len);
        if (!inp) { this.violate(seat, 'input decode'); return; }
        // action-rate cap: strip steal/block edges beyond 3/s (sim cooldowns gate too)
        let flags = inp.flags;
        for (const bit of [FLAG.STEAL, FLAG.BLOCK]) {
          if (flags & bit) {
            if (!rateOk(s.actionTimes, now, ACTION_CAP_PER_S, false)) flags &= ~bit;
            else s.actionTimes.push(now);
          }
        }
        if (flags !== inp.flags) this.violate(seat, 'action rate');
        // edges (release/steal/block/moves) apply once; axes persist
        const edgeMask = FLAG.SHOOT_RELEASE | FLAG.STEAL | FLAG.BLOCK | FLAG.CROSSOVER | FLAG.FAKE | FLAG.STEP_BACK;
        s.pendingEdges = flags & edgeMask;
        s.lastInput = { seq: inp.seq, clientTick: inp.clientTick, mx: inp.mx, mz: inp.mz, flags };
        s.ackSeq = inp.seq; // snapshots echo this → client replays only unacked inputs
        break;
      }
      case OP.FORFEIT: {
        this.forfeit(seat, 'forfeit');
        break;
      }
      case OP.PING: {
        // server-reflect for symmetric RTT (client also self-probes via PONG)
        if (frame.len !== 4) { this.violate(seat, 'invalid ping'); return; }
        const t = frame.dv.getUint32(frame.off, true);
        const payload = new Uint8Array(4);
        new DataView(payload.buffer).setUint32(0, t, true);
        this.sendToSeat(s, encodeFrame(OP.PONG, payload));
        break;
      }
      default:
        this.violate(seat, `unexpected op 0x${frame.op.toString(16)}`);
    }
  }

  /** protocol violation → count; kick at 8 within 5 s (G.2). `what` logs to violations[] */
  violate(seat: 0 | 1, what: string): void {
    void what;
    const s = this.seats[seat];
    if (!s) return;
    const now = Date.now();
    s.violations.push(now);
    while (s.violations.length && now - s.violations[0] > VIOLATION_WINDOW_MS) s.violations.shift();
    if (s.violations.length >= VIOLATION_KICK) {
      this.sendToSeat(s, encodeFrame(OP.DISCONNECT, new Uint8Array([DISCONNECT_REASON.VIOLATIONS])));
      this.dropSeat(seat, 'violations');
    }
  }

  dropSeat(seat: 0 | 1, _why: string): void {
    const s = this.seats[seat];
    if (!s || s.isAi) return;
    const socket = s.socket;
    s.socket = null;
    s.connected = false;
    s.lastInput = { seq: s.ackSeq, clientTick: 0, mx: 0, mz: 0, flags: 0 };
    s.pendingEdges = null;
    if (_why === 'violations') { try { socket?.close(1008); } catch { /* already closed */ } }
    s.disconnectAt = Date.now();
    this.broadcastEvent(EVENT_KIND.OPPONENT_LEFT, seat, 0, `${s.name} disconnected`);
  }

  forfeit(seat: 0 | 1, why: string): void {
    if (this.finalized || this.game.flowState.phase === 'results') return;
    this.game.flowState.winner = 1 - seat;
    this.forceResults();
    this.broadcastEvent(EVENT_KIND.FORFEIT, seat, 1 - seat, `${this.seats[seat]?.name ?? 'P' + seat} ${why}`);
    this.finalize(why);
  }

  /** Walk only legal edges from intro, countdown, beat or play to results. */
  private forceResults(): void {
    const f = this.game.flowState;
    if (f.phase === 'intro') this.game.flow.transition('countdown');
    if (f.phase === 'countdown' || f.phase === 'beat') this.game.flow.transition('play');
    if (f.phase === 'play') this.game.flow.transition('results');
  }

  private finalize(reason: string): void {
    if (this.finalized || this.game.flowState.phase !== 'results') return;
    this.finalized = true;
    this.overAt = Date.now() + 8000;
    const score = Object.freeze([...this.game.match.state.score]) as readonly [number, number];
    const names = Object.freeze(this.seats.map((s) => s?.name ?? '')) as unknown as readonly [string, string];
    const aiSeats = Object.freeze(this.seats.map((s) => s?.isAi ?? false)) as unknown as readonly [boolean, boolean];
    const stats = Object.freeze([Object.freeze({ ...this.game.stats[0] }), Object.freeze({ ...this.game.stats[1] })]) as MatchFinalized['stats'];
    const racePoints = this.mode === 'race' ? Object.freeze([this.race[0].pts, this.race[1].pts]) as readonly [number, number] : null;
    try { this.hooks.onFinalized?.(Object.freeze({ roomId: this.id, mode: this.mode, winner: this.game.flowState.winner, score, names, aiSeats, stats, racePoints, reason })); }
    catch { console.error('[dd-server] finalization hook failed'); }
    this.sendSnapshots(Date.now());
    this.lastResultSnapshot = Date.now();
  }

  disconnectLater(seat: 0 | 1, socket: unknown): void {
    const s = this.seats[seat];
    if (s && s.socket === socket) this.dropSeat(seat, 'socket closed');
  }

  /** per-frame update from the manager loop; steps the sim on a clamped accumulator */
  update(now: number): void {
    // disconnect timeouts → forfeit (G.3: 30 s rejoin window)
    for (const seat of [0, 1] as const) {
      const s = this.seats[seat];
      if (s && !s.isAi && !s.connected && s.disconnectAt > 0 && now - s.disconnectAt >= REJOIN_WINDOW_MS) {
        this.forfeit(seat, 'timeout forfeit');
        s.disconnectAt = 0;
      }
    }
    if (this.overAt !== null && now > this.overAt) {
      if (!this.closed) { this.closed = true; this.hooks.onClosed(this.id); }
      return;
    }
    if (this.game.flowState.phase === 'results') {
      this.finalize('completed');
      if (now - this.lastResultSnapshot >= 1000) { this.sendSnapshots(now); this.lastResultSnapshot = now; }
      return;
    }
    if (!this.started) return;
    this.acc += now - this.lastUpdate;
    this.lastUpdate = now;
    if (this.acc > 100) this.acc = 100; // server hitch clamp (no catch-up cascades)
    while (this.acc >= TICK_MS) {
      this.acc -= TICK_MS;
      const t0 = performance.now();
      this.tickSim();
      const dt = performance.now() - t0;
      this.tickMsSamples += dt;
      this.tickMsCount++;
      this.tickCount++;
      if ((this.game.flowState.phase as string) === 'results') { this.finalize('completed'); break; }
      if (this.tickCount % SNAP_EVERY === 0) this.sendSnapshots(now);
    }
  }

  private tickSim(): void {
    const ins: [PlayerInput, PlayerInput] = [{ ...NEUTRAL_INPUT }, { ...NEUTRAL_INPUT }];
    const lag: { [defender: number]: number } = {};
    const rtt = this.avgRttMs();
    for (const seat of [0, 1] as const) {
      const s = this.seats[seat];
      if (!s) continue;
      const dst = ins[seat];
      if (s.isAi && s.ai) {
        s.ai.step(this.game.match.state, this.game.flowState, DEFAULT_HOOP.rimCenter[0]);
        Object.assign(dst, s.ai.input);
        continue;
      }
      // human seat: newest input drives this tick; edges apply exactly once
      const edgeMask = FLAG.SHOOT_RELEASE | FLAG.STEAL | FLAG.BLOCK | FLAG.CROSSOVER | FLAG.FAKE | FLAG.STEP_BACK;
      let flags = s.lastInput.flags & ~edgeMask;
      if (s.pendingEdges !== null) {
        flags |= s.pendingEdges;
        s.pendingEdges = null;
        if (flags & (FLAG.STEAL | FLAG.BLOCK)) {
          lag[seat] = Math.max(0, Math.min(40, Math.round((rtt / 2) / TICK.dt)));
        }
      }
      dst.mx = s.lastInput.mx;
      dst.mz = s.lastInput.mz;
      dst.sprint = (flags & FLAG.SPRINT) !== 0;
      dst.shootHeld = (flags & FLAG.SHOOT_HELD) !== 0;
      dst.shootRelease = (flags & FLAG.SHOOT_RELEASE) !== 0;
      dst.crossover = (flags & FLAG.CROSSOVER) !== 0;
      dst.fake = (flags & FLAG.FAKE) !== 0;
      dst.stepBack = (flags & FLAG.STEP_BACK) !== 0;
      dst.steal = (flags & FLAG.STEAL) !== 0;
      dst.block = (flags & FLAG.BLOCK) !== 0;
    }
    const ev = this.game.stepInputs(ins, Object.keys(lag).length ? lag : undefined);
    if (this.mode === 'race') this.raceRules(ev);
  }

  /** Shooting Race scoring layer: rack spots, streaks, live points (server-authoritative) */
  private raceRules(ev: ReturnType<Game['stepInputs']>): void {
    const spots = RACE_SPOTS(this.game.match.hoop.rimCenter[0]);
    if (ev.type === 'score') {
      const p = ev.player;
      const rp = this.race[p];
      const spot = spots[Math.min(rp.rackIndex, spots.length - 1)];
      const d = Math.hypot(this.game.match.shotReleaseX - spot.x, this.game.match.shotReleaseZ - spot.z);
      rp.streak++;
      if (d <= 1.2) {
        rp.pts += 2;
        rp.rackIndex++;
        this.broadcastEvent(EVENT_KIND.RACK_ADVANCE, p, rp.rackIndex, `rack ${Math.min(rp.rackIndex, 5)}/5`);
        if (rp.rackIndex >= 5) {
          rp.rackIndex = 0;
          rp.pts += 3; // rack bonus
        }
        if (rp.streak >= 3) {
          rp.pts += 1;
          this.broadcastEvent(EVENT_KIND.STREAK, p, rp.streak, `streak ${rp.streak}`);
        }
      } else {
        rp.pts += 1; // off-spot make still counts, but less
      }
      const raceTarget = this.quick.targetScore ?? 21;
      if (rp.pts >= raceTarget) {
        this.game.flowState.winner = p;
        this.broadcastEvent(EVENT_KIND.RACE_WIN, p, rp.pts, `race won ${this.race[0].pts}-${this.race[1].pts}`);
        this.forceResults();
        this.finalize('race win');
      }
    } else if (ev.type === 'rimout' || ev.type === 'block') {
      const shooter = ev.type === 'rimout' ? (ev.player ?? -1) : ev.shooter;
      if (shooter >= 0) this.race[shooter].streak = 0;
    }
  }

  private avgRttMs(): number {
    // client-reported RTT is unavailable server-side without echo timing; use a conservative
    // 80 ms default until the client PING echo gives per-seat values (P5 dev scope)
    return 80;
  }

  /** serialize → chunk-delta → per-seat frames (ackSeq differs per seat) */
  private sendSnapshots(_now: number): void {
    const ext = this.mode === 'race' ? raceExt(this.race) : undefined;
    const full = serializeMatchSnapshot(
      { match: this.game.match, flow: this.game.flowState, stats: this.game.stats }, ext,
    );
    const forceBaseline = this.snapCount % BASELINE_EVERY === 0;
    const prev = forceBaseline ? null : this.prevFull;
    const srvHash = this.game.hash();
    const frame0 = encodeSnapshot(this.game.match.state.tick, this.seats[0]?.ackSeq ?? 0, full, prev, ext, srvHash);
    const frame1 = encodeSnapshot(this.game.match.state.tick, this.seats[1]?.ackSeq ?? 0, full, prev, ext, srvHash);
    for (const seat of [0, 1] as const) {
      const s = this.seats[seat];
      if (!s || s.isAi || !s.connected || !s.socket) continue;
      this.sendToSeat(s, encodeFrame(OP.SNAPSHOT, seat === 0 ? frame0 : frame1));
    }
    this.prevFull = full;
    this.snapCount++;
  }

  /** full baseline to one seat (reconnect / late join). MUST advance prevFull: the next
   *  delta is encoded against what the client now holds (this baseline), not the old stream. */
  private sendBaseline(s: RoomSeat): void {
    if (!s.socket) return;
    const ext = this.mode === 'race' ? raceExt(this.race) : undefined;
    const full = serializeMatchSnapshot({ match: this.game.match, flow: this.game.flowState, stats: this.game.stats }, ext);
    const frame = encodeSnapshot(this.game.match.state.tick, s.ackSeq, full, null, ext, this.game.hash());
    this.sendToSeat(s, encodeFrame(OP.SNAPSHOT, frame));
    this.prevFull = full;
  }

  private broadcastEvent(kind: number, a: number, b: number, text: string): void {
    const payload = encodeEvent(kind, a, b, text);
    for (const s of this.seats) {
      if (s && !s.isAi && s.connected) this.sendToSeat(s, encodeFrame(OP.EVENT, payload));
    }
  }

  private sendToSeat(s: RoomSeat, bytes: Uint8Array): void {
    const socket = s.socket;
    if (!socket || !s.connected) return;
    if (socket.readyState !== 1) { this.dropSeat(s.seat, 'socket unavailable'); return; }
    try { socket.send(toBuffer(bytes)); }
    catch {
      this.dropSeat(s.seat, 'send failure');
      try { socket.close(1011); } catch { /* already closed */ }
    }
  }

  /** room is joinable until it is over (manager checks before attaching joiners) */
  overAtNull(): boolean {
    return this.overAt === null;
  }

  maxFrameLen(): number {
    return MAX_FRAME;
  }

  static chunkSize(): number {
    return CHUNK;
  }

  static maxChunks(): number {
    return MAX_CHUNKS;
  }
}

function raceExt(race: [RaceProgress, RaceProgress]): Uint8Array {
  const out = new Uint8Array(8);
  out[0] = 1; // race ext version
  out[1] = race[0].rackIndex; out[2] = Math.min(255, race[0].streak); out[3] = Math.min(255, race[0].pts);
  out[4] = race[1].rackIndex; out[5] = Math.min(255, race[1].streak); out[6] = Math.min(255, race[1].pts);
  out[7] = 0;
  return out;
}

function rateOk(times: number[], now: number, cap: number, record = true): boolean {
  while (times.length && now - times[0] > 1000) times.shift();
  if (times.length >= cap) return false;
  if (record) times.push(now);
  return true;
}

function toBuffer(bytes: Uint8Array): Uint8Array {
  return bytes; // 'ws' accepts Uint8Array directly
}
