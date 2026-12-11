'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { app, BrowserWindow, protocol, session } = require('electron');
const {
  APP_URL,
  allowRequest,
  isAllowedAppUrl,
  isPathInside,
  mimeTypeFor,
  resolveLocalPath,
} = require('./security.cjs');

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' data: blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

protocol.registerSchemesAsPrivileged([{
  scheme: 'app',
  privileges: {
    standard: true,
    secure: true,
    supportFetchAPI: true,
  },
}]);

function response(body, status = 200, contentType = 'text/plain; charset=utf-8') {
  return new Response(body, {
    status,
    headers: {
      'Cache-Control': 'no-store',
      'Content-Security-Policy': CSP,
      'Content-Type': contentType,
      'Permissions-Policy': 'camera=(), geolocation=(), microphone=()',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
    },
  });
}

function getRendererRoot() {
  return path.resolve(app.getAppPath(), 'dist', 'desktop', 'app');
}

async function handleAppRequest(request) {
  if (!isAllowedAppUrl(request.url)) return response('Forbidden', 403);
  if (request.method !== 'GET' && request.method !== 'HEAD') return response('Method not allowed', 405);

  const root = getRendererRoot();
  const requestedPath = resolveLocalPath(root, request.url);
  if (!requestedPath) return response('Not found', 404);

  try {
    const realRoot = fs.realpathSync(root);
    const realFile = fs.realpathSync(requestedPath);
    if (!isPathInside(realRoot, realFile) || !fs.statSync(realFile).isFile()) return response('Not found', 404);
    const data = request.method === 'HEAD' ? null : await fs.promises.readFile(realFile);
    return response(data, 200, mimeTypeFor(realFile));
  } catch {
    return response('Not found', 404);
  }
}

function installWindowGuards(window) {
  const contents = window.webContents;
  contents.on('will-navigate', (event, url) => {
    if (!isAllowedAppUrl(url)) event.preventDefault();
  });
  contents.on('will-redirect', (event, url) => {
    if (!isAllowedAppUrl(url)) event.preventDefault();
  });
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.on('will-attach-webview', (event) => event.preventDefault());
}

async function installOfflinePolicies() {
  const appSession = session.defaultSession;

  // Defense in depth: renderer requests may reach only the packaged app scheme/host.
  // The opt-in audit path is used by the Windows smoke test to record blocked external origins.
  appSession.webRequest.onBeforeRequest({ urls: ['<all_urls>'] }, (details, callback) => {
    const allowed = allowRequest(details.url);
    if (!allowed && process.env.DD_DESKTOP_EGRESS_AUDIT_PATH) {
      let origin = 'invalid-url';
      try { origin = new URL(details.url).origin; } catch { /* Keep the audit free of full request data. */ }
      fs.appendFileSync(path.resolve(process.env.DD_DESKTOP_EGRESS_AUDIT_PATH), `${details.method} ${origin}\n`);
    }
    callback({ cancel: !allowed });
  });
  appSession.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false));
  appSession.on('will-download', (event) => event.preventDefault());
  await protocol.handle('app', handleAppRequest);
}

async function createWindow() {
  const appSession = session.defaultSession;
  const window = new BrowserWindow({
    width: 1280,
    height: 800,
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      allowRunningInsecureContent: false,
      contextIsolation: true,
      devTools: process.env.DD_DESKTOP_DEVTOOLS === '1',
      nodeIntegration: false,
      preload: path.join(__dirname, 'preload.cjs'),
      sandbox: true,
      session: appSession,
      webSecurity: true,
    },
  });
  installWindowGuards(window);
  window.once('ready-to-show', () => window.show());
  await window.loadURL(APP_URL);
  return window;
}

app.whenReady().then(async () => {
  await installOfflinePolicies();
  await createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) void createWindow();
  });
}).catch((error) => {
  console.error('[dunk-dynasty] failed to start the offline desktop shell:', error);
  app.exit(1);
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
