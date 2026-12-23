'use strict';

// Auto-minimize when idle.
//
// Off by default. When it is on, a GB window that has had no keyboard or mouse
// input for the time the user chose minimizes itself to the taskbar. Tabs,
// history and everything else stay exactly as they were. The one other thing
// that happens is that media playing in that window's tabs is paused, and it is
// put back where it was when the window comes back.
//
// Idle is measured from two clocks and the larger one wins: the operating
// system's own idle time, which sees the mouse anywhere on the machine, and
// GB's own key events, which keep working on a machine where the OS clock is
// not available. Only the window the user is actually sitting in is
// minimized; a window that is already behind another one is left alone.
//
// Pausing uses the page's own <video> and <audio> elements, so it works on most
// sites. A site that plays through a custom player of its own, or inside a
// cross-origin frame, may keep playing; that limit is in the README rather than
// papered over.

const { powerMonitor } = require('electron');
const settings = require('./settings');

const DEFAULT_MINUTES = 5;
const MIN_MINUTES = 1;
const MAX_MINUTES = 120;
const TICK_MS = 5000;
const SCRIPT_TIMEOUT_MS = 900;

// Pause everything that is playing and remember where each element was, inside
// the page itself, so the resume side does not depend on main-process state.
const PAUSE_SCRIPT = `(() => {
  if (window.__gbIdlePaused) return { paused: 0, already: true };
  const nodes = Array.from(document.querySelectorAll('video, audio'));
  const list = [];
  nodes.forEach((node, index) => {
    try {
      if (!node.paused && !node.ended) {
        list.push({ index: index, time: Number(node.currentTime) || 0 });
        node.pause();
      }
    } catch (err) {
      /* a broken element is skipped, not fatal */
    }
  });
  window.__gbIdlePaused = list;
  return { paused: list.length };
})()`;

const RESUME_SCRIPT = `(() => {
  const list = window.__gbIdlePaused || [];
  window.__gbIdlePaused = null;
  const nodes = Array.from(document.querySelectorAll('video, audio'));
  let resumed = 0;
  for (const item of list) {
    const node = nodes[item.index];
    if (!node) continue;
    try {
      if (Math.abs((Number(node.currentTime) || 0) - item.time) > 0.5) node.currentTime = item.time;
      const playing = node.play();
      if (playing && playing.catch) playing.catch(() => {});
      resumed += 1;
    } catch (err) {
      /* the site refused, nothing to do about it here */
    }
  }
  return { resumed: resumed };
})()`;

const lastActivity = new WeakMap(); // win -> ms timestamp
const pausedByUs = new WeakMap(); // win -> true while this window's media is ours to resume
let timer = null;

function config() {
  const stored = settings.get('autoMinimize') || {};
  const minutes = Number(stored.minutes);
  return {
    enabled: stored.enabled === true,
    minutes: Number.isFinite(minutes) ? Math.min(MAX_MINUTES, Math.max(MIN_MINUTES, Math.round(minutes))) : DEFAULT_MINUTES,
  };
}

function status() {
  return config();
}

function set(values) {
  const current = config();
  const next = {
    enabled: values && typeof values.enabled === 'boolean' ? values.enabled : current.enabled,
    minutes: values && values.minutes != null ? Number(values.minutes) : current.minutes,
  };
  settings.set('autoMinimize', next);
  // A change starts the clock again, so switching it on while sitting here does
  // not minimize the window a second later.
  const browserWindows = require('./browser-window');
  for (const entry of browserWindows.all()) noteActivity(entry.win);
  return config();
}

function noteActivity(win) {
  if (!win || win.isDestroyed()) return;
  lastActivity.set(win, Date.now());
}

function systemIdleSeconds() {
  try {
    const value = Number(powerMonitor.getSystemIdleTime());
    return Number.isFinite(value) && value > 0 ? value : 0;
  } catch (err) {
    return 0;
  }
}

function idleSeconds(win) {
  const last = lastActivity.get(win) || 0;
  const appIdle = last ? (Date.now() - last) / 1000 : 0;
  return Math.max(appIdle, systemIdleSeconds());
}

function withTimeout(promise, ms) {
  const guarded = Promise.resolve(promise).catch(() => null);
  return Promise.race([guarded, new Promise((resolve) => setTimeout(resolve, ms))]);
}

function runInTabs(entry, script) {
  const tasks = [];
  const tabs = entry && entry.tabs ? entry.tabs.tabs : null;
  if (!tabs) return Promise.resolve([]);
  for (const tab of tabs.values()) {
    const wc = tab.webContents;
    if (!wc || wc.isDestroyed() || tab.sleeping) continue;
    tasks.push(withTimeout(wc.executeJavaScript(script, true), SCRIPT_TIMEOUT_MS));
  }
  return Promise.all(tasks);
}

async function pauseWindow(entry) {
  if (!entry || !entry.win || entry.win.isDestroyed()) return { paused: 0 };
  pausedByUs.set(entry.win, true);
  const results = await runInTabs(entry, PAUSE_SCRIPT);
  let paused = 0;
  for (const result of results) {
    if (result && typeof result.paused === 'number') paused += result.paused;
  }
  return { paused: paused };
}

async function resumeWindow(entry) {
  if (!entry || !entry.win || entry.win.isDestroyed()) return { resumed: 0 };
  if (!pausedByUs.get(entry.win)) return { resumed: 0 };
  pausedByUs.delete(entry.win);
  const results = await runInTabs(entry, RESUME_SCRIPT);
  let resumed = 0;
  for (const result of results) {
    if (result && typeof result.resumed === 'number') resumed += result.resumed;
  }
  return { resumed: resumed };
}

// Minimizes the window and pauses its media. The pause runs first, but it is
// bounded: a busy page never holds up the minimize.
async function minimizeWindow(entry) {
  const win = entry.win;
  if (!win || win.isDestroyed() || win.isMinimized()) return false;
  const result = await pauseWindow(entry);
  if (!win.isDestroyed() && !win.isMinimized()) win.minimize();
  console.log('[idle] minimized window', win.id, 'after', Math.round(idleSeconds(win)), 's idle, paused', result.paused, 'media element(s)');
  return true;
}

// One pass over the open windows. forcedIdleSeconds is for the run test, which
// cannot sit and wait five minutes.
async function tick(forcedIdleSeconds) {
  const cfg = config();
  if (!cfg.enabled) return { enabled: false, minimized: [] };
  const browserWindows = require('./browser-window');
  const threshold = cfg.minutes * 60;
  const minimized = [];
  for (const entry of browserWindows.all()) {
    const win = entry.win;
    if (!win || win.isDestroyed()) continue;
    if (win.isMinimized() || !win.isVisible()) continue;
    if (!win.isFocused()) continue;
    const idle = typeof forcedIdleSeconds === 'number' ? forcedIdleSeconds : idleSeconds(win);
    if (idle < threshold) continue;
    // eslint-disable-next-line no-await-in-loop
    const done = await minimizeWindow(entry);
    if (done) minimized.push(win.id);
  }
  return { enabled: true, minutes: cfg.minutes, minimized: minimized };
}

function attachWindow(entry) {
  const win = entry.win;
  noteActivity(win);
  win.on('focus', () => noteActivity(win));
  win.on('show', () => noteActivity(win));
  win.on('restore', () => {
    noteActivity(win);
    resumeWindow(entry).then((result) => {
      if (result.resumed) console.log('[idle] resumed', result.resumed, 'media element(s) after restore');
    });
  });
  win.webContents.on('before-input-event', () => noteActivity(win));
  if (entry.tabs && typeof entry.tabs.on === 'function') {
    entry.tabs.on('activity', () => noteActivity(win));
  }
  win.on('closed', () => {
    pausedByUs.delete(win);
    lastActivity.delete(win);
  });
}

function install() {
  if (timer) return;
  timer = setInterval(() => {
    tick().catch((err) => console.error('[idle] check failed', err && err.message));
  }, TICK_MS);
  if (timer.unref) timer.unref();
  console.log('[idle] watching,', config().enabled ? config().minutes + ' min' : 'off by default');
}

function stop() {
  if (timer) clearInterval(timer);
  timer = null;
}

module.exports = {
  config,
  status,
  set,
  noteActivity,
  attachWindow,
  install,
  stop,
  tick,
  pauseWindow,
  resumeWindow,
  minimizeWindow,
  idleSeconds,
  PAUSE_SCRIPT,
  RESUME_SCRIPT,
};
