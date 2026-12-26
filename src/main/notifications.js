'use strict';

// Notifications: what a site may raise, and where the alert appears.
//
// Two routes to the screen. "windows" hands the alert to the operating system
// through Electron's native presenter: Windows decides the corner, the size,
// the sound and how long it stays, and the alert also lands in the Action
// Center. "window" draws GB's own small window, the only route where the
// corner, the size, the sound and the duration chosen in the panel are the ones
// actually used.
//
// The page's own Notification API is routed here by the tab preload, so this
// module is the one place that decides whether an alert may be shown, and the
// one place that shows it.

const { BrowserWindow, Notification, screen, webContents } = require('electron');
const path = require('path');
const settings = require('./settings');

const MODES = ['windows', 'window'];
const CORNERS = ['top-right', 'top-left', 'bottom-right', 'bottom-left'];
const SOUNDS = ['chime', 'ding', 'pop', 'none'];
const MAX_WINDOWS = 4;
const ASK_TIMEOUT_MS = 45000;
const MARGIN = 16;
const WINDOW_HEIGHT = 132;

let askSeq = 0;
let windowSeq = 0;
const pendingAsks = new Map(); // ask id -> { respond, origin, timer }
const openWindows = new Map(); // window id -> { win, timer, target }
let activator = null;

function clamp(value, min, max) {
  const number = Math.round(Number(value));
  if (!Number.isFinite(number)) return min;
  return Math.min(max, Math.max(min, number));
}

// The key a permission is remembered under: scheme + host + port, never a path,
// so every page of one site shares one answer.
function originKey(origin) {
  const text = String(origin || '').trim();
  if (!text) return '';
  try {
    return new URL(text).origin;
  } catch (err) {
    return text;
  }
}

function hostOf(origin) {
  const key = originKey(origin);
  try {
    return new URL(key).host;
  } catch (err) {
    return key;
  }
}

function state() {
  const stored = settings.get('notifications') || {};
  const sites = stored.sites && typeof stored.sites === 'object' ? stored.sites : {};
  return {
    mode: MODES.includes(stored.mode) ? stored.mode : 'windows',
    corner: CORNERS.includes(stored.corner) ? stored.corner : 'top-right',
    width: clamp(stored.width === undefined ? 380 : stored.width, 300, 560),
    sound: SOUNDS.includes(stored.sound) ? stored.sound : 'chime',
    seconds: clamp(stored.seconds === undefined ? 6 : stored.seconds, 3, 30),
    sites: Object.assign({}, sites),
  };
}

function set(patch) {
  const input = patch || {};
  if (input.mode !== undefined && MODES.includes(input.mode)) settings.set('notifications.mode', input.mode);
  if (input.corner !== undefined && CORNERS.includes(input.corner)) settings.set('notifications.corner', input.corner);
  if (input.sound !== undefined && SOUNDS.includes(input.sound)) settings.set('notifications.sound', input.sound);
  if (input.width !== undefined) settings.set('notifications.width', clamp(input.width, 300, 560));
  if (input.seconds !== undefined) settings.set('notifications.seconds', clamp(input.seconds, 3, 30));
  return state();
}

function setSite(origin, decision) {
  const key = originKey(origin);
  if (!key) return { ok: false, error: 'no-origin' };
  const sites = Object.assign({}, state().sites);
  if (decision === 'allow' || decision === 'deny') sites[key] = decision;
  else delete sites[key];
  settings.set('notifications.sites', sites);
  return { ok: true, sites: state().sites };
}

function decisionFor(origin) {
  const value = state().sites[originKey(origin)];
  return value === 'allow' || value === 'deny' ? value : 'ask';
}

// What Chromium's permission check answers. An unknown site reports "granted"
// so a site that only checks still tries to notify; the real gate is the request
// handler below, which asks once and remembers the answer.
function allowed(origin) {
  return decisionFor(origin) !== 'deny';
}

function requestPermission(origin, respond, route) {
  const decision = decisionFor(origin);
  if (decision === 'allow') return respond(true);
  if (decision === 'deny') return respond(false);
  if (typeof route !== 'function') return respond(false);
  askSeq += 1;
  const id = 'notify-ask-' + askSeq;
  const timer = setTimeout(() => {
    if (!pendingAsks.has(id)) return;
    pendingAsks.delete(id);
    respond(false);
  }, ASK_TIMEOUT_MS);
  if (timer.unref) timer.unref();
  pendingAsks.set(id, { respond, origin: originKey(origin), timer });
  route('notify:ask', { id, origin: originKey(origin), host: hostOf(origin) });
  return true;
}

function answer(id, allow) {
  const key = String(id || '');
  const item = pendingAsks.get(key);
  if (!item) return { ok: false, error: 'no-ask' };
  clearTimeout(item.timer);
  pendingAsks.delete(key);
  setSite(item.origin, allow === true ? 'allow' : 'deny');
  item.respond(allow === true);
  return { ok: true, sites: state().sites };
}

function setActivator(fn) {
  activator = typeof fn === 'function' ? fn : null;
}

// Bring the tab that raised the alert to the front. The alert carries only the
// tab's web contents id, so the window is found through it.
function activate(target) {
  if (!target) return false;
  if (activator && target.webContentsId && activator(target.webContentsId)) return true;
  if (!webContents || !target.webContentsId) return false;
  try {
    const contents = webContents.fromId(target.webContentsId);
    if (contents && !contents.isDestroyed()) {
      contents.focus();
      return true;
    }
  } catch (err) {
    /* the tab is gone */
  }
  return false;
}

function supported() {
  try {
    return !!(Notification && Notification.isSupported());
  } catch (err) {
    return false;
  }
}

function showNative(payload) {
  if (!supported()) return { ok: false, reason: 'unsupported' };
  const alert = new Notification({
    title: String(payload.title || '').slice(0, 300),
    body: String(payload.body || '').slice(0, 1200),
    silent: payload.silent === true,
  });
  const target = payload.target || null;
  alert.on('click', () => activate(target));
  alert.show();
  return { ok: true, route: 'windows' };
}

function cornerPoint(corner, width, height, index) {
  let area = { x: 0, y: 0, width: 1440, height: 900 };
  try {
    const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    if (display && display.workArea) area = display.workArea;
    else if (display && display.workAreaSize) area = { x: 0, y: 0, width: display.workAreaSize.width, height: display.workAreaSize.height };
  } catch (err) {
    /* a headless run has no display */
  }
  const right = corner === 'top-right' || corner === 'bottom-right';
  const bottom = corner === 'bottom-left' || corner === 'bottom-right';
  const x = right ? area.x + area.width - width - MARGIN : area.x + MARGIN;
  const offset = index * (height + 8);
  const y = bottom ? area.y + area.height - height - MARGIN - offset : area.y + MARGIN + offset;
  return { x: Math.round(x), y: Math.round(y) };
}

function closeWindow(id) {
  const item = openWindows.get(id);
  if (!item) return;
  if (item.timer) clearTimeout(item.timer);
  openWindows.delete(id);
  if (item.win && !item.win.isDestroyed()) item.win.destroy();
}

function closeAll() {
  for (const id of Array.from(openWindows.keys())) closeWindow(id);
}

function showOwnWindow(payload) {
  const config = state();
  const height = WINDOW_HEIGHT;
  const width = config.width;
  while (openWindows.size >= MAX_WINDOWS) closeWindow(openWindows.keys().next().value);
  const point = cornerPoint(config.corner, width, height, openWindows.size);
  windowSeq += 1;
  const id = 'notify-window-' + windowSeq;
  const win = new BrowserWindow({
    x: point.x,
    y: point.y,
    width,
    height,
    frame: false,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    show: false,
    transparent: true,
    roundedCorners: true,
    backgroundColor: '#00000000',
    title: 'GB',
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'notify-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
      autoplayPolicy: 'no-user-gesture-required',
    },
  });
  const entry = { win, timer: null, target: payload.target || null, id };
  openWindows.set(id, entry);
  win.setAlwaysOnTop(true, 'floating');
  win.loadFile(path.join(__dirname, '..', 'renderer', 'notify.html'), {
    query: {
      id,
      title: String(payload.title || '').slice(0, 300),
      body: String(payload.body || '').slice(0, 1200),
      host: String(payload.host || ''),
      sound: config.sound,
      seconds: String(config.seconds),
      test: payload.test ? '1' : '',
    },
  });
  win.once('ready-to-show', () => win.show());
  win.on('closed', () => {
    if (entry.timer) clearTimeout(entry.timer);
    openWindows.delete(id);
  });
  entry.timer = setTimeout(() => closeWindow(id), (config.seconds + 1) * 1000);
  if (entry.timer.unref) entry.timer.unref();
  return { ok: true, route: 'window', id, corner: config.corner, width, seconds: config.seconds, sound: config.sound };
}

function show(payload) {
  const config = state();
  if (config.mode === 'window') return showOwnWindow(payload || {});
  return showNative(payload || {});
}

function windowClicked(id) {
  const key = String(id || '');
  const item = openWindows.get(key);
  const target = item ? item.target : null;
  closeWindow(key);
  if (target) activate(target);
  return { ok: true };
}

function windowClosed(id) {
  closeWindow(String(id || ''));
  return { ok: true };
}

module.exports = {
  MODES,
  CORNERS,
  SOUNDS,
  originKey,
  hostOf,
  state,
  set,
  setSite,
  decisionFor,
  allowed,
  requestPermission,
  answer,
  setActivator,
  activate,
  supported,
  show,
  windowClicked,
  windowClosed,
  closeAll,
};
