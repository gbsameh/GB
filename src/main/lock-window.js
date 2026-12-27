'use strict';

// The lock window and the idle watch behind it.
//
// Locking hides every GB window and shows this one. It is a screen lock over the
// app, not profile encryption: the profile on disk is untouched, and the lock
// screen says so. A second instance cannot get past it, because the app takes a
// single-instance lock before any window exists and the second launch only
// focuses what is already running.

const { BrowserWindow, powerMonitor, app } = require('electron');
const path = require('path');

const i18n = require('./i18n');
const themes = require('./themes');
const lock = require('./lock');

let lockWindow = null;
let idleTimer = null;
let onUnlocked = null;

function createWindow() {
  if (lockWindow && !lockWindow.isDestroyed()) return lockWindow;
  const theme = themes.payload();
  lockWindow = new BrowserWindow({
    icon: path.join(__dirname, '..', '..', 'assets', 'icon.png'),
    width: 460,
    height: 520,
    resizable: false,
    maximizable: false,
    minimizable: true,
    fullscreenable: false,
    frame: false,
    show: false,
    backgroundColor: theme.tokens['--bg'],
    title: i18n.t('lock.windowTitle'),
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'lock-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      webviewTag: false,
    },
  });
  lockWindow.setMenuBarVisibility(false);
  lockWindow.loadFile(path.join(__dirname, '..', 'lock', 'index.html'));
  lockWindow.once('ready-to-show', () => {
    if (lockWindow && !lockWindow.isDestroyed()) lockWindow.show();
  });
  lockWindow.on('closed', () => {
    lockWindow = null;
  });
  return lockWindow;
}

function browserWindows() {
  return require('./browser-window');
}

function settingsWindow() {
  return require('./settings-window');
}

// Hide every other GB window, so nothing can be read behind the lock screen.
function hideOthers() {
  const { BrowserWindow } = require('electron');
  for (const win of BrowserWindow.getAllWindows()) {
    if (win === lockWindow) continue;
    if (win.isDestroyed()) continue;
    try {
      win.hide();
    } catch (err) {
      /* already gone */
    }
  }
}

function showOthers() {
  const { BrowserWindow } = require('electron');
  for (const win of BrowserWindow.getAllWindows()) {
    if (win === lockWindow) continue;
    if (win.isDestroyed()) continue;
    try {
      win.show();
    } catch (err) {
      /* already gone */
    }
  }
}

function lockNow() {
  const result = lock.lock();
  if (!result.ok) return result;
  const win = createWindow();
  hideOthers();
  if (win && !win.isDestroyed()) {
    win.show();
    win.focus();
  }
  return { ok: true };
}

function unlockSucceeded() {
  if (lockWindow && !lockWindow.isDestroyed()) {
    const win = lockWindow;
    lockWindow = null;
    win.destroy();
  }
  const windows = browserWindows();
  if (windows.windowCount() === 0) {
    windows.createBrowserWindow({ incognito: false });
  } else {
    showOthers();
    const entry = windows.firstWindow();
    if (entry && !entry.win.isDestroyed()) entry.win.focus();
  }
  if (typeof onUnlocked === 'function') onUnlocked();
  return { ok: true };
}

function startIdleWatch() {
  stopIdleWatch();
  if (!lock.isEnabled()) return;
  const status = lock.status();
  if (!status.idleMinutes) return;
  idleTimer = setInterval(() => {
    if (!lock.isEnabled() || lock.status().locked) return;
    let idleSeconds = 0;
    try {
      idleSeconds = powerMonitor.getSystemIdleTime();
    } catch (err) {
      return;
    }
    if (idleSeconds >= status.idleMinutes * 60) lockNow();
  }, 15000);
}

function stopIdleWatch() {
  if (idleTimer) clearInterval(idleTimer);
  idleTimer = null;
}

// Called once at startup: show the lock screen instead of the browser when a
// password is set.
function start(onUnlockedCallback) {
  onUnlocked = onUnlockedCallback;
  if (!lock.isEnabled()) {
    startIdleWatch();
    return false;
  }
  lock.lock();
  const win = createWindow();
  hideOthers();
  if (win && !win.isDestroyed()) win.show();
  startIdleWatch();
  return true;
}

function current() {
  return lockWindow && !lockWindow.isDestroyed() ? lockWindow : null;
}

function bootPayload() {
  const payload = themes.payload();
  const lang = i18n.current();
  return {
    lang: lang,
    dir: lang === 'ar' ? 'rtl' : 'ltr',
    strings: i18n.stringsFor(lang),
    theme: payload,
    lockFile: lock.file(),
    status: lock.status(),
    appName: app.getName(),
  };
}

module.exports = {
  start,
  lockNow,
  unlockSucceeded,
  startIdleWatch,
  stopIdleWatch,
  current,
  bootPayload,
};
