'use strict';

const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { mimeTypeFor, isPathInside } = require('../desktop/security.cjs');

const root = path.resolve(process.env.DD_DESKTOP_RENDERER_ROOT ?? 'dist/desktop/app');
const port = Number(process.env.PORT ?? 4174);

const server = http.createServer(async (request, response) => {
  if (request.url === '/health') {
    response.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' }).end('ok');
    return;
  }

  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.writeHead(405).end('method not allowed');
    return;
  }

  let pathname;
  try {
    pathname = decodeURIComponent(new URL(request.url, 'http://desktop-test.invalid').pathname);
  } catch {
    response.writeHead(400).end('bad request');
    return;
  }
  if (pathname === '/') pathname = '/index.html';
  const file = path.resolve(root, `.${pathname}`);
  if (!isPathInside(root, file)) {
    response.writeHead(404).end('not found');
    return;
  }

  try {
    const realRoot = fs.realpathSync(root);
    const realFile = fs.realpathSync(file);
    if (!isPathInside(realRoot, realFile) || !fs.statSync(realFile).isFile()) throw new Error('not a file');
    response.writeHead(200, {
      'cache-control': 'no-store',
      'content-type': mimeTypeFor(realFile),
      'x-content-type-options': 'nosniff',
    });
    if (request.method === 'HEAD') response.end();
    else fs.createReadStream(realFile).pipe(response);
  } catch {
    response.writeHead(404).end('not found');
  }
});

server.listen(port, '127.0.0.1');
