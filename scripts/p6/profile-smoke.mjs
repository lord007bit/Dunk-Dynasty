/** Phase 6 persistence smoke: vs-AI race room → forfeit → results → /profile recorded. */
import { spawn } from 'node:child_process';
import { rmSync } from 'node:fs';
import WebSocket from 'ws';

const OP = { HELLO: 1, WELCOME: 2, GO: 3, INPUT: 16, EVENT: 18, FORFEIT: 20 };
const FLAG = { SPRINT: 1 };
const PROTO_VERSION = 1;

function encodeFrame(op, payload) {
  const len = payload?.length ?? 0;
  const out = new Uint8Array(3 + len);
  out[0] = op; out[1] = len & 255;
  if (len) out.set(payload, 3);
  return out;
}
function encodeHello(h) {
  const nameB = new TextEncoder().encode(h.name.slice(0, 24));
  const out = new Uint8Array(1 + 1 + 1 + 1 + 1 + nameB.length);
  const dv = new DataView(out.buffer);
  let o = 0;
  dv.setUint8(o, h.ver & 255); o += 1;
  dv.setUint8(o, h.mode); o += 1;
  out[o++] = 0; // codeLen = 0 (no room code)
  dv.setUint8(o, h.difficulty & 255); o += 1;
  out[o++] = nameB.length;
  out.set(nameB, o);
  return out;
}

const PORT = Number(process.env.PORT ?? 4399);
const NAME = process.env.NAME ?? 'smoke-p6';

function decodeFrame(buf) {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const op = dv.getUint8(0);
  const len = dv.getUint8(1) | (dv.getUint8(2) << 8);
  return { op, payload: new Uint8Array(buf.buffer, buf.byteOffset + 3, len) };
}

function wait(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function main() {
  rmSync('data/dd-smoke.sqlite', { force: true });
  rmSync('data/dd-smoke.sqlite-shm', { force: true });
  rmSync('data/dd-smoke.sqlite-wal', { force: true });
  const server = spawn('node', ['dist/server/index.js'], {
    env: { ...process.env, PORT: String(PORT), DD_NET_QUICK: '3,25', DD_DB_PATH: 'data/dd-smoke.sqlite' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const log = [];
  server.stdout.on('data', (d) => log.push(String(d)));
  server.stderr.on('data', (d) => log.push('ERR ' + String(d)));
  await wait(700);

  const ws = new WebSocket(`ws://127.0.0.1:${PORT}/net`);
  let seat = null, go = false;
  const events = [];
  ws.on('message', (data) => {
    const buf = Buffer.from(data);
    const op = buf[0];
    const len = buf[1] | (buf[2] << 8);
    console.log('[client] frame op', op, 'len', len, 'hex', buf.subarray(0, Math.min(24, buf.length)).toString('hex'));
    if (op === OP.WELCOME) seat = buf[4]; // ver(3) seat(4)
    if (op === OP.GO) go = true;
    if (op === OP.EVENT) events.push(buf[3]);
  });
  ws.on('close', (c, r) => console.log('[client] closed', c, String(r?.toString?.() ?? '')));
  ws.on('error', (e) => console.log('[client] error', e.message));
  await new Promise((r) => ws.on('open', r));
  // HELLO_MODE.VS_AI_RACE = 4 (HELLO_MODE: QUEUE_1V1 0, QUEUE_RACE 1, CREATE_ROOM 2, JOIN_ROOM 3, VS_AI_1V1 4, VS_AI_RACE 5, PRACTICE 6)
  ws.send(Buffer.from(encodeFrame(OP.HELLO, encodeHello({ ver: PROTO_VERSION, mode: 5, difficulty: 1, name: NAME }))));
  await wait(1200);
  if (!go) { console.log('events:', JSON.stringify(events), 'seat:', seat); throw new Error('no GO — handshake failed\n' + log.join('')); }
  console.log(`[smoke] seat ${seat}, GO received, ${events.length} events`);

  // drive a few seconds of inputs, then forfeit → results → onMatchEnd
  const inp = new Uint8Array(11);
  const dv = new DataView(inp.buffer);
  for (let seq = 0; seq < 90; seq++) {
    dv.setUint32(0, seq, true);
    dv.setUint16(4, seq, true);
    dv.setInt16(6, 300, true);
    dv.setUint8(10, FLAG.SPRINT);
    ws.send(Buffer.from(encodeFrame(OP.INPUT, inp)));
    await wait(33);
  }
  ws.send(Buffer.from(encodeFrame(OP.FORFEIT)));
  await wait(1500);
  ws.close();
  await wait(300);

  const res = await fetch(`http://127.0.0.1:${PORT}/profile?name=${encodeURIComponent(NAME)}`);
  const prof = await res.json();
  console.log('profile:', JSON.stringify(prof, null, 1));
  // scripted client scores nothing → xp 0 is CORRECT here; the full path is proven by matches/history/losses
  const recorded = prof.matches >= 1 && prof.history.length >= 1 && prof.losses === 1;
  console.log(recorded ? 'PERSISTENCE SMOKE OK' : 'PERSISTENCE SMOKE FAILED');
  console.log('--- server log ---\n' + log.join(''));
  server.kill();
  if (!recorded) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
