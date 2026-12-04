import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { build } from 'esbuild';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import WebSocket from 'ws';
import { decodeFrame, decodeWelcomePayload, encodeFrame, encodeHello, HELLO_MODE, OP, PROTO_VERSION } from '@dd/net';

let child: ChildProcess;
let temp: string;
let port: number;
const allowedOrigin = 'https://example.test';

beforeAll(async () => {
  const output = path.resolve('.r1-output'); fs.mkdirSync(output, { recursive: true });
  temp = fs.mkdtempSync(path.join(output, 'r2-production-'));
  const entry = path.join(temp, 'dist/server/index.js');
  await build({ entryPoints: ['packages/server/src/index.ts'], bundle: true, format: 'esm', platform: 'node', target: 'node20', external: ['ws', 'better-sqlite3'], outfile: entry, logLevel: 'silent' });
  const reserve = http.createServer();
  await new Promise<void>((resolve) => reserve.listen(0, '127.0.0.1', resolve));
  port = (reserve.address() as { port: number }).port;
  await new Promise<void>((resolve) => reserve.close(() => resolve()));
  child = spawn(process.execPath, [entry], { stdio: 'ignore', env: { ...process.env, NODE_ENV: 'production', PORT: String(port), DD_ALLOWED_HOSTS: `127.0.0.1:${port}`, DD_NET_ALLOW_ORIGIN: allowedOrigin, DD_NET_QUICK: '2,5' } });
  const deadline = Date.now() + 5000;
  while (true) {
    try { if ((await fetch(`http://127.0.0.1:${port}/health`)).ok) break; } catch { /* starting */ }
    if (child.exitCode !== null || Date.now() > deadline) throw new Error('production test server failed to start');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
});
afterAll(async () => {
  if (child && child.exitCode === null) { const exited = new Promise<void>((resolve) => child.once('exit', () => resolve())); child.kill(); await exited; }
  if (temp) fs.rmSync(temp, { recursive: true, force: true });
});

async function open(endpoint: string, origin?: string, host?: string): Promise<{ ws: WebSocket; closed: Promise<number> }> {
  const ws = new WebSocket(`ws://127.0.0.1:${port}${endpoint}`, { origin, headers: host ? { Host: host } : undefined });
  ws.on('error', () => {});
  const closed = new Promise<number>((resolve) => ws.once('close', resolve));
  return { ws, closed };
}

describe('R2 actual production server boundaries', () => {
  it('restricts hosts and disables development endpoints', async () => {
    const base = `http://127.0.0.1:${port}`;
    const health = await fetch(`${base}/health`);
    expect(health.status).toBe(200); expect(await health.json()).toEqual({ ok: true });
    const badHost = await new Promise<number | undefined>((resolve, reject) => {
      http.get(`${base}/health`, { headers: { host: 'evil.test' } }, (res) => { res.resume(); resolve(res.statusCode); }).on('error', reject);
    });
    expect(badHost).toBe(403);
    expect((await fetch(`${base}/net/stats`)).status).toBe(404);
    for (const url of ['/dev-engine.html', '/bench.html', '/sandbox.html', '/decode-probe.html', '/game.js.map']) expect((await fetch(base + url)).status).toBe(404);
    expect((await fetch(`${base}/api/client-log`, { method: 'POST', body: '{}' })).status).toBe(404);
    const legacy = await open('/ws', allowedOrigin); expect(await legacy.closed).toBe(1006);
    const wrongHost = await open('/net', allowedOrigin, 'evil.test'); expect(await wrongHost.closed).toBe(1006);
  });

  it('requires allowlisted Origin and ignores development quick-match settings', async () => {
    const absent = await open('/net'); expect(await absent.closed).toBe(1008);
    const evil = await open('/net', 'https://evil.test'); expect(await evil.closed).toBe(1008);
    const insecure = await open('/net', 'http://example.test'); expect(await insecure.closed).toBe(1008);
    const peer = await open('/net', allowedOrigin);
    const message = new Promise<Buffer>((resolve) => peer.ws.once('message', (data) => resolve(data as Buffer)));
    await new Promise<void>((resolve) => peer.ws.once('open', resolve));
    peer.ws.send(encodeFrame(OP.HELLO, encodeHello({ ver: PROTO_VERSION, mode: HELLO_MODE.VS_AI_1V1, code: '', difficulty: 1, name: 'P' })));
    const f = decodeFrame(new Uint8Array(await message))!;
    expect(f.op).toBe(OP.WELCOME);
    const welcome = decodeWelcomePayload(f.dv, f.off, f.len)!;
    expect(welcome.targetScore).not.toBe(2); expect(welcome.capS).not.toBe(5);
    peer.ws.close(); await peer.closed;
  });

  it('fails closed at startup without required production allowlists', async () => {
    const env = { ...process.env, NODE_ENV: 'production', DD_ALLOWED_HOSTS: '', DD_NET_ALLOW_ORIGIN: '' };
    const denied = spawn(process.execPath, [path.join(temp, 'dist/server/index.js')], { stdio: 'ignore', env });
    const exit = await new Promise<number | null>((resolve) => denied.once('exit', resolve));
    expect(exit).not.toBe(0);
  });

  it('enforces the actual transport payload ceiling', async () => {
    const peer = await open('/net', allowedOrigin);
    await new Promise<void>((resolve) => peer.ws.once('open', resolve));
    peer.ws.send(Buffer.alloc(1401)); expect(await peer.closed).toBe(1009);
    expect((await fetch(`http://127.0.0.1:${port}/health`)).status).toBe(200);
  });
});
