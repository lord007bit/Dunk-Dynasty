'use strict';

const path = require('node:path');

const APP_SCHEME = 'app:';
const APP_HOST = 'dunk-dynasty';
const APP_ORIGIN = `${APP_SCHEME}//${APP_HOST}`;
const APP_URL = `${APP_ORIGIN}/`;

const MIME_TYPES = new Map([
  ['.css', 'text/css; charset=utf-8'],
  ['.glb', 'model/gltf-binary'],
  ['.html', 'text/html; charset=utf-8'],
  ['.ico', 'image/x-icon'],
  ['.jpeg', 'image/jpeg'],
  ['.jpg', 'image/jpeg'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.mjs', 'text/javascript; charset=utf-8'],
  ['.mp3', 'audio/mpeg'],
  ['.ogg', 'audio/ogg'],
  ['.png', 'image/png'],
  ['.svg', 'image/svg+xml'],
  ['.txt', 'text/plain; charset=utf-8'],
  ['.wav', 'audio/wav'],
]);

function parseAppUrl(value) {
  try {
    const url = value instanceof URL ? value : new URL(value);
    if (url.protocol !== APP_SCHEME || url.hostname !== APP_HOST || url.port || url.username || url.password) return null;
    return url;
  } catch {
    return null;
  }
}

function isAllowedAppUrl(value) {
  return parseAppUrl(value) !== null;
}

function isPathInside(root, candidate) {
  const relative = path.relative(path.resolve(root), path.resolve(candidate));
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
}

function resolveLocalPath(root, requestUrl) {
  const url = parseAppUrl(requestUrl);
  if (!url) return null;

  let pathname;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    return null;
  }
  if (!pathname.startsWith('/') || pathname.includes('\0') || pathname.includes('\\')) return null;
  if (pathname === '/') pathname = '/index.html';

  const resolvedRoot = path.resolve(root);
  const resolvedFile = path.resolve(resolvedRoot, `.${pathname}`);
  return isPathInside(resolvedRoot, resolvedFile) ? resolvedFile : null;
}

function mimeTypeFor(filePath) {
  return MIME_TYPES.get(path.extname(filePath).toLowerCase()) ?? 'application/octet-stream';
}

function allowRequest(value) {
  // The packaged renderer may load only its own app:// origin. HTTP(S), WS(S), file://,
  // and any other scheme are denied by the Electron session request hook.
  return isAllowedAppUrl(value);
}

module.exports = {
  APP_HOST,
  APP_ORIGIN,
  APP_SCHEME,
  APP_URL,
  allowRequest,
  isAllowedAppUrl,
  isPathInside,
  mimeTypeFor,
  resolveLocalPath,
};
