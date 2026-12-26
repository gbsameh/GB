'use strict';

// Apps: any site in its own window, with no tabs and no address bar.
//
// One mechanism, not a list of supported sites. An app is a name, a site and two
// switches; the window it opens shares the browser's session, so a sign-in made
// in the browser works in the app and survives a restart, and removing an app
// never touches that sign-in data.
//
// What this is not: a native program. The window holds the site, so an app is
// exactly as good as its website is, and nothing here can make it better.

const { BrowserWindow, app, shell } = require('electron');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const MAX_APPS = 100;
const WINDOW_SIZE = { width: 1180, height: 800 };

const windowsByApp = new Map(); // app id -> BrowserWindow
const appByWebContents = new Map(); // web contents id -> app id

function filePath() {
  return path.join(app.getPath('userData'), 'apps.json');
}

function idFor(origin) {
  return crypto.createHash('sha1').update(String(origin)).digest('hex').slice(0, 12);
}

function originOf(url) {
  try {
    const parsed = new URL(String(url || ''));
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    return parsed.origin;
  } catch (err) {
    return '';
  }
}

// The page he installed, kept as the start address, but only while it still
// belongs to the site the app is for.
function startUrl(url, origin) {
  try {
    const parsed = new URL(String(url || ''));
    if (parsed.origin !== origin) return origin;
    parsed.hash = '';
    return parsed.toString();
  } catch (err) {
    return origin;
  }
}

function cleanName(name, fallback) {
  const text = String(name || '').trim().slice(0, 60);
  return text || fallback;
}

function readFile() {
  try {
    const raw = fs.readFileSync(filePath(), 'utf8');
    const parsed = JSON.parse(raw);
    return parsed && Array.isArray(parsed.apps) ? parsed.apps : [];
  } catch (err) {
    return [];
  }
}

// One entry, checked: a bad line in the file drops that app, not the list.
function cleanEntry(entry) {
  if (!entry || typeof entry !== 'object') return null;
  const origin = originOf(entry.url);
  if (!origin) return null;
  const host = (() => {
    try {
      return new URL(origin).host;
    } catch (err) {
      return origin;
    }
  })();
  return {
    id: typeof entry.id === 'string' && entry.id ? entry.id.slice(0, 40) : idFor(origin),
    name: cleanName(entry.name, host),
    url: origin,
    start: startUrl(entry.start || entry.url, origin),
    host,
    startOnLogin: entry.startOnLogin === true,
    notifications: entry.notifications !== false,
    createdAt: Number(entry.createdAt) || Date.now(),
  };
}

function list() {
  const seen = new Set();
  const out = [];
  for (const entry of readFile()) {
    const clean = cleanEntry(entry);
    if (!clean || seen.has(clean.id)) continue;
    seen.add(clean.id);
    out.push(clean);
    if (out.length >= MAX_APPS) break;
  }
  return out;
}

function save(apps) {
  const payload = { version: 1, apps: apps.slice(0, MAX_APPS) };
  try {
    fs.writeFileSync(filePath(), JSON.stringify(payload, null, 2));
  } catch (err) {
    console.error('[apps] could not save the app list', err && err.message);
    return false;
  }
  return true;
}

function get(id) {
  return list().find((entry) => entry.id === String(id || '')) || null;
}

function install(input) {
  const url = String((input && input.url) || '');
  const origin = originOf(url);
  if (!origin) return { ok: false, error: 'bad-url' };
  const apps = list();
  const id = idFor(origin);
  const host = new URL(origin).host;
  const name = cleanName(input && input.name, host);
  const existing = apps.find((entry) => entry.id === id);
  if (existing) {
    // Installing the same site twice renames it rather than making a second app.
    existing.name = name;
    save(apps);
    return { ok: true, app: existing, renamed: true };
  }
  const entry = {
    id,
    name,
    url: origin,
    start: startUrl(url, origin),
    host,
    startOnLogin: false,
    notifications: true,
    createdAt: Date.now(),
  };
  apps.push(entry);
  if (!save(apps)) return { ok: false, error: 'save-failed' };
  return { ok: true, app: entry, renamed: false };
}

function update(id, patch) {
  const apps = list();
  const entry = apps.find((item) => item.id === String(id || ''));
  if (!entry) return { ok: false, error: 'no-app' };
  const input = patch || {};
  if (input.name !== undefined) entry.name = cleanName(input.name, entry.host);
  if (input.startOnLogin !== undefined) entry.startOnLogin = input.startOnLogin === true;
  if (input.notifications !== undefined) entry.notifications = input.notifications !== false;
  if (!save(apps)) return { ok: false, error: 'save-failed' };
  syncLoginItem();
  const win = windowsByApp.get(entry.id);
  if (win && !win.isDestroyed() && input.name !== undefined) win.setTitle(entry.name);
  return { ok: true, app: entry };
}

function remove(id) {
  const key = String(id || '');
  const apps = list();
  const next = apps.filter((entry) => entry.id !== key);
  if (next.length === apps.length) return { ok: false, error: 'no-app' };
  closeWindow(key);
  if (!save(next)) return { ok: false, error: 'save-failed' };
  syncLoginItem();
  // Cookies, storage and the sign-in itself are left exactly as they are: the
  // site is the browser's, not the app's.
  return { ok: true, apps: next };
}

function closeWindow(id) {
  const win = windowsByApp.get(String(id || ''));
  if (!win) return false;
  windowsByApp.delete(String(id || ''));
  if (!win.isDestroyed()) win.destroy();
  return true;
}

function notificationsAllowedFor(contents) {
  if (!contents) return true;
  const appId = appByWebContents.get(contents.id);
  if (!appId) return true;
  const entry = get(appId);
  if (!entry) return true;
  return entry.notifications !== false;
}

// A site is asked "which browser are you?" and several of them refuse anything
// they do not recognise. An app window answers with a plain Chrome string: the
// same engine, without the Electron and GB tokens that trip those checks.
function chromeUserAgent(base) {
  const fallback = String(base || app.userAgentFallback || '');
  return fallback
    .replace(/\sElectron\/[\d.]+/g, '')
    .replace(/\sGB\/[\d.]+/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function openWindow(entry) {
  const existing = windowsByApp.get(entry.id);
  if (existing && !existing.isDestroyed()) {
    if (existing.isMinimized()) existing.restore();
    existing.show();
    existing.focus();
    return { ok: true, focused: true, id: entry.id };
  }
  const win = new BrowserWindow({
    width: WINDOW_SIZE.width,
    height: WINDOW_SIZE.height,
    minWidth: 480,
    minHeight: 360,
    title: entry.name,
    backgroundColor: '#0f1218',
    autoHideMenuBar: true,
    // No tabs, no address bar, and no way to reach the browser's own UI: the
    // window holds one site.
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'tab-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  // The id is taken now: by the time the window has closed, its web contents
  // is already gone and asking for the id throws.
  const contentsId = win.webContents.id;
  windowsByApp.set(entry.id, win);
  appByWebContents.set(contentsId, entry.id);
  win.on('closed', () => {
    windowsByApp.delete(entry.id);
    appByWebContents.delete(contentsId);
  });
  // A link that wants a new window opens in the same window: an app is one page.
  const contents = win.webContents;
  contents.setUserAgent(chromeUserAgent(contents.getUserAgent()));
  contents.setWindowOpenHandler(({ url }) => {
    const origin = originOf(url);
    if (origin && origin === entry.url) {
      win.loadURL(url);
    } else if (origin) {
      shell.openExternal(url).catch(() => {});
    }
    return { action: 'deny' };
  });
  win.loadURL(entry.start || entry.url).catch((err) => {
    console.error('[apps] could not open', entry.url, err && err.message);
  });
  return { ok: true, focused: false, id: entry.id };
}

function open(id) {
  const entry = get(id);
  if (!entry) return { ok: false, error: 'no-app' };
  return openWindow(entry);
}

// Windows starts GB at login only because an app asked to. There is no separate
// "start GB at login" setting, so turning the last one off turns the login item
// off with it.
function syncLoginItem() {
  const wanted = list().some((entry) => entry.startOnLogin);
  try {
    app.setLoginItemSettings({ openAtLogin: wanted, openAsHidden: true, args: ['--gb-apps-startup'] });
  } catch (err) {
    console.error('[apps] could not set the login item', err && err.message);
    return false;
  }
  return wanted;
}

function shortcutPaths(entry) {
  const safe = entry.name.replace(/[\\/:*?"<>|]/g, ' ').trim().slice(0, 60) || entry.host;
  const file = safe + '.lnk';
  const out = {};
  try {
    out.desktop = path.join(app.getPath('desktop'), file);
  } catch (err) {
    /* no desktop folder */
  }
  if (process.platform === 'win32') {
    out.startMenu = path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', file);
  }
  return out;
}

function shortcutTarget(entry) {
  return { target: process.execPath, args: '--gb-app=' + entry.id, description: entry.name, icon: process.execPath, iconIndex: 0 };
}

function canShortcut() {
  return process.platform === 'win32' && typeof shell.writeShortcutLink === 'function';
}

function makeShortcut(id, where) {
  const entry = get(id);
  if (!entry) return { ok: false, error: 'no-app' };
  if (!canShortcut()) return { ok: false, error: 'windows-only' };
  const paths = shortcutPaths(entry);
  const target = where === 'startMenu' ? paths.startMenu : paths.desktop;
  if (!target) return { ok: false, error: 'no-folder' };
  try {
    const ok = shell.writeShortcutLink(target, 'create', shortcutTarget(entry));
    return { ok: ok !== false, path: target };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
}

// The app id a shortcut asked for, if the command line carries one.
function requestedFromArgv(argv) {
  const list_ = Array.isArray(argv) ? argv : [];
  for (const arg of list_) {
    const text = String(arg || '');
    if (text.startsWith('--gb-app=')) return text.slice('--gb-app='.length);
  }
  return '';
}

function wantsStartupApps(argv) {
  return (Array.isArray(argv) ? argv : []).includes('--gb-apps-startup');
}

function startupApps() {
  return list().filter((entry) => entry.startOnLogin);
}

function closeAll() {
  for (const id of Array.from(windowsByApp.keys())) closeWindow(id);
}

module.exports = {
  list,
  get,
  install,
  update,
  remove,
  open,
  closeWindow,
  closeAll,
  notificationsAllowedFor,
  syncLoginItem,
  makeShortcut,
  canShortcut,
  shortcutPaths,
  requestedFromArgv,
  wantsStartupApps,
  startupApps,
  originOf,
  idFor,
  chromeUserAgent,
};
