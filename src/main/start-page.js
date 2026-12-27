'use strict';

// The local start page, served from a private gb:// scheme so it can load its
// own CSS, JS and translation files without a network connection and without
// file:// access to the rest of the disk.

const { protocol, net } = require('electron');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const { Readable } = require('stream');

const i18n = require('./i18n');
const themes = require('./themes');

const SRC_DIR = path.join(__dirname, '..');
const START_DIR = path.join(SRC_DIR, 'start');
const PAGES_DIR = path.join(SRC_DIR, 'pages');
const PAGE_HOSTS = {
  start: START_DIR,
  bookmarks: path.join(PAGES_DIR, 'bookmarks'),
  history: path.join(PAGES_DIR, 'history'),
  downloads: path.join(PAGES_DIR, 'downloads'),
  split: path.join(PAGES_DIR, 'split'),
  assistant: path.join(PAGES_DIR, 'assistant'),
  share: path.join(PAGES_DIR, 'share'),
  office: path.join(PAGES_DIR, 'office'),
  shields: path.join(PAGES_DIR, 'shields'),
  workspaces: path.join(PAGES_DIR, 'workspaces'),
  readlater: path.join(PAGES_DIR, 'readlater'),
  camera: path.join(PAGES_DIR, 'camera'),
  import: path.join(PAGES_DIR, 'import'),
  focus: path.join(PAGES_DIR, 'focus'),
};
const LOCALES_DIR = path.join(SRC_DIR, 'locales');
// The brand mark is shared by the start page, the settings window and the lock
// screen. Those two load it as ../renderer/... over file://; this route gives the
// start page, which runs on gb://, the same two files.
const RENDERER_DIR = path.join(SRC_DIR, 'renderer');
const WALLPAPERS_DIR = path.join(SRC_DIR, '..', 'assets', 'wallpapers');

const VIDEO_MIME = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mkv': 'video/x-matroska',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.avi': 'video/x-msvideo',
};

// The camera page shows a still of the file the user picked. Only files the
// user chose for the camera can be read this way, and the answer carries byte
// ranges so the browser can show the first frame without the whole file.
function serveCameraFile(request) {
  let target = '';
  try {
    target = new URL(request.url).searchParams.get('path') || '';
  } catch (err) {
    return notFound();
  }
  if (!target) return notFound();
  let allowed = [];
  try {
    const settings = require('./settings');
    const camera = settings.get('camera') || {};
    allowed = [String(camera.file || '')].concat(Array.isArray(camera.files) ? camera.files : []);
  } catch (err) {
    return notFound();
  }
  const resolved = path.resolve(target);
  if (!allowed.some((item) => item && path.resolve(item) === resolved)) return notFound();
  let stat;
  try {
    stat = fs.statSync(resolved);
  } catch (err) {
    return notFound();
  }
  if (!stat.isFile()) return notFound();
  const type = VIDEO_MIME[path.extname(resolved).toLowerCase()] || 'application/octet-stream';
  const range = request.headers.get('range');
  if (range) {
    const match = /bytes=(\d*)-(\d*)/.exec(range);
    if (match) {
      const start = match[1] ? Number(match[1]) : 0;
      const end = match[2] ? Math.min(Number(match[2]), stat.size - 1) : stat.size - 1;
      if (start <= end && start < stat.size) {
        const stream = fs.createReadStream(resolved, { start, end });
        return new Response(Readable.toWeb(stream), {
          status: 206,
          headers: {
            'content-type': type,
            'content-length': String(end - start + 1),
            'content-range': 'bytes ' + start + '-' + end + '/' + stat.size,
            'accept-ranges': 'bytes',
          },
        });
      }
    }
  }
  return new Response(Readable.toWeb(fs.createReadStream(resolved)), {
    status: 200,
    headers: {
      'content-type': type,
      'content-length': String(stat.size),
      'accept-ranges': 'bytes',
    },
  });
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

function registerScheme() {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: 'gb',
      privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, bypassCSP: false },
    },
  ]);
}

function notFound() {
  return new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } });
}

function inside(parent, candidate) {
  const rel = path.relative(parent, candidate);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function resolveTarget(pathname, host) {
  const root = PAGE_HOSTS[host || 'start'] || START_DIR;
  if (pathname === '/lang' || pathname === '/lang/') return { json: { lang: i18n.current() } };
  if (pathname === '/theme' || pathname === '/theme/') return { json: themes.payload() };
  if (pathname === '/wallpaper') {
    const file = themes.wallpaper();
    return file ? { file, root: null } : null;
  }
  if (pathname.indexOf('/wallpaper/') === 0) {
    const name = path.basename(pathname);
    const file = path.join(WALLPAPERS_DIR, name);
    return inside(WALLPAPERS_DIR, file) ? { file } : null;
  }
  const clean = pathname === '/' || pathname === '' ? '/index.html' : pathname;
  if (clean.startsWith('/locales/')) {
    const name = path.basename(clean);
    const file = path.join(LOCALES_DIR, name);
    return inside(LOCALES_DIR, file) ? { file } : null;
  }
  if (clean.startsWith('/renderer/')) {
    const name = path.basename(clean);
    const file = path.join(RENDERER_DIR, name);
    return inside(RENDERER_DIR, file) ? { file } : null;
  }
  const file = path.join(root, clean.replace(/^\/+/, ''));
  return inside(root, file) ? { file } : null;
}

function handle() {
  protocol.handle('gb', async (request) => {
    try {
      const url = new URL(request.url);
      if (!PAGE_HOSTS[url.hostname]) return notFound();
      if (url.hostname === 'camera' && url.pathname === '/file') return serveCameraFile(request);
      const target = resolveTarget(decodeURIComponent(url.pathname || '/'), url.hostname);
      if (!target) return notFound();
      if (target.json) {
        return new Response(JSON.stringify(target.json), {
          headers: { 'content-type': 'application/json; charset=utf-8' },
        });
      }
      if (!fs.existsSync(target.file) || !fs.statSync(target.file).isFile()) return notFound();
      const response = await net.fetch(pathToFileURL(target.file).toString());
      if (!response.ok) return notFound();
      const type = MIME[path.extname(target.file).toLowerCase()] || 'application/octet-stream';
      return new Response(response.body, { status: 200, headers: { 'content-type': type } });
    } catch (err) {
      console.error('[start-page] could not serve', request.url, err && err.message);
      return notFound();
    }
  });
}

module.exports = { registerScheme, handle };
