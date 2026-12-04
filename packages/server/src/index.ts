/** DD dev server (Phase 1 spike): single-origin static host + WS heartbeat + client diagnostics collector. */

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT ?? 4173);
const ROOT = path.resolve(__dirname, '..', '..');
const CLIENT_DIR = path.join(ROOT, 'dist', 'client');
const ASSETS_DIR = path.join(ROOT, 'assets');
const LOGS_DIR = process.env.DD_LOG_DIR ? path.resolve(process.env.DD_LOG_DIR) : path.join(ROOT, '.r1-output', 'server-logs');
const CLIENT_LOG = path.join(LOGS_DIR, 'client-log.jsonl');

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript',
  '.map': 'application/json', '.json': 'application/json', '.css': 'text/css',
  '.glb': 'model/gltf-binary', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.mp3': 'audio/mpeg',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
};

function safeJoin(base: string, urlPath: string): string | null {
  const resolved = path.resolve(base, '.' + urlPath);
  if (!resolved.startsWith(path.resolve(base))) return null;
  return resolved;
}

function serveFile(res: http.ServerResponse, file: string): void {
  const ext = path.extname(file).toLowerCase();
  res.writeHead(200, {
    'content-type': MIME[ext] ?? 'application/octet-stream',
    'cache-control': 'no-store', // dev server: always fresh
  });
  fs.createReadStream(file).pipe(res);
}

const startedAt = Date.now();
let wsClients = 0;
let heartbeatsSent = 0;

const server = http.createServer((req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  const p = url.pathname;
  if (p === '/health') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: true, uptimeMs: Date.now() - startedAt, wsClients, heartbeatsSent, net: net.tickStats() }));
    return;
  }
  if (p === '/net/stats') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ...net.tickStats(), ...net.stats }));
    return;
  }
  if (p === '/api/client-log' && req.method === 'POST') {
    let body = '';
    let tooBig = false;
    req.on('data', (chunk: Buffer) => { body += chunk.toString(); if (body.length > 64 * 1024) { tooBig = true; req.destroy(); } });
    req.on('end', () => {
      if (tooBig) return;
      try {
        const parsed = JSON.parse(body) as { ua?: string; entries?: unknown[] };
        const line = JSON.stringify({ t: Date.now(), ua: parsed.ua, entries: parsed.entries }) + '\n';
        if (!fs.existsSync(CLIENT_LOG) || fs.statSync(CLIENT_LOG).size < 2 * 1024 * 1024) {
          fs.mkdirSync(LOGS_DIR, { recursive: true });
          fs.appendFileSync(CLIENT_LOG, line);
        }
        res.writeHead(204); res.end();
      } catch {
        res.writeHead(400); res.end();
      }
    });
    return;
  }
  // static
  let file: string | null = null;
  if (p === '/' || p === '/index.html') file = path.join(CLIENT_DIR, 'index.html');
  else if (p.startsWith('/assets/')) file = safeJoin(ASSETS_DIR, p.slice('/assets'.length));
  else if (p.startsWith('/')) file = safeJoin(CLIENT_DIR, p);
  if (file && fs.existsSync(file) && fs.statSync(file).isFile()) { serveFile(res, file); return; }
  res.writeHead(404, { 'content-type': 'text/plain' });
  res.end('not found');
});

// ---- Phase 5: authoritative multiplayer endpoint (/net) ----
import { NetManager } from './net/manager';
const net = new NetManager();
const wss = new WebSocketServer({ noServer: true });
const wssNet = new WebSocketServer({ noServer: true });
// explicit path routing: two WSS on one HTTP server — the legacy per-server upgrade
// handler 400-rejects foreign paths, so BOTH endpoints route through this handler
server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  if (url.pathname === '/ws') {
    wss.handleUpgrade(req, socket as never, head, (ws) => wss.emit('connection', ws, req));
  } else if (url.pathname === '/net') {
    wssNet.handleUpgrade(req, socket as never, head, (ws) => {
      net.addSocket(ws as never, req.headers.origin, req.headers.host);
    });
  } else {
    socket.destroy();
  }
});
let tick = 0;
wss.on('connection', (ws: WebSocket) => {
  wsClients++;
  ws.send(JSON.stringify({ type: 'hello', t: Date.now(), tick }));
  let lastPing = 0;
  ws.on('message', (data) => {
    try {
      const msg = JSON.parse(String(data)) as { type: string; t?: number };
      if (msg.type === 'ping' && msg.t) { ws.send(JSON.stringify({ type: 'ping-ack', t: msg.t })); lastPing = Date.now() - msg.t; }
    } catch { /* ignore */ }
  });
  ws.on('close', () => { wsClients--; });
  const hb = setInterval(() => {
    if (ws.readyState !== WebSocket.OPEN) { clearInterval(hb); return; }
    heartbeatsSent++;
    ws.send(JSON.stringify({ type: 'heartbeat', tick: tick++, t: Date.now() }));
    ws.send(JSON.stringify({ type: 'rtt-ack', rttMs: lastPing }));
  }, 1000);
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[dd-server] listening on http://0.0.0.0:${PORT} (client: dist/client, assets: assets/)`);
});
