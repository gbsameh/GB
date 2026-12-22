'use strict';

// Automatic updates through GitHub Releases.
//
// The rule: never interrupt browsing. The updater checks quietly, downloads in
// the background, and then asks the chrome to show one small notice with a
// restart action. It never restarts by itself.
//
// It is silent unless the app was installed from a release build. A developer
// copy (npm start, or the portable dist folder) has no update config to talk
// to, so it must not try.

const { app } = require('electron');

const browserWindows = require('./browser-window');

const FIRST_CHECK_MS = 25 * 1000; // shortly after launch, once the page is up
const INTERVAL_MS = 6 * 60 * 60 * 1000; // then a few times a day
const RETRY_MS = 30 * 60 * 1000; // after a failed check

let started = false;
let updater = null;
let checkTimer = null;
let firstTimer = null;
let listenersBound = false;

const state = {
  status: 'idle', // idle | checking | downloading | ready | current | error | off
  version: '',
  ready: false,
  error: '',
  packaged: false,
};

function loadUpdater() {
  if (updater) return updater;
  try {
    // Required lazily: in a source run this module still loads, it just never runs.
    updater = require('electron-updater').autoUpdater;
  } catch (err) {
    updater = null;
  }
  return updater;
}

function snapshot() {
  return {
    status: state.status,
    version: state.version,
    ready: state.ready,
    error: state.error,
    packaged: state.packaged,
    canUpdate: !!updater,
  };
}

function broadcast() {
  browserWindows.broadcast('update:state', snapshot());
}

function setState(patch) {
  Object.assign(state, patch);
  broadcast();
}

function bind(up) {
  if (listenersBound) return;
  listenersBound = true;

  up.autoDownload = true;
  up.autoInstallOnAppQuit = false; // only the restart button installs
  up.allowPrerelease = false;

  up.on('checking-for-update', () => {
    setState({ status: 'checking', error: '' });
  });

  up.on('update-available', (info) => {
    setState({ status: 'downloading', version: (info && info.version) || '', ready: false, error: '' });
  });

  up.on('update-not-available', () => {
    setState({ status: 'current', version: '', ready: false, error: '' });
  });

  up.on('download-progress', (progress) => {
    // Kept in memory only: the UI shows one notice when the download is done,
    // never a progress bar that interrupts reading.
    state.percent = Math.round((progress && progress.percent) || 0);
  });

  up.on('update-downloaded', (info) => {
    setState({ status: 'ready', version: (info && info.version) || '', ready: true, error: '' });
  });

  up.on('error', (err) => {
    setState({ status: 'error', ready: false, error: String((err && err.message) || err || '') });
  });
}

function schedule(ms) {
  if (checkTimer) clearTimeout(checkTimer);
  checkTimer = setTimeout(check, ms);
  if (checkTimer.unref) checkTimer.unref();
}

function check() {
  const up = loadUpdater();
  if (!up) return;
  try {
    const result = up.checkForUpdates();
    if (result && typeof result.catch === 'function') result.catch(() => {});
  } catch (err) {
    /* an offline machine or a release feed that is not there yet */
  }
  schedule(state.status === 'error' ? RETRY_MS : INTERVAL_MS);
}

function start() {
  if (started) return snapshot();
  started = true;
  state.packaged = !!app.isPackaged;

  if (!app.isPackaged) {
    state.status = 'off';
    return snapshot();
  }

  const up = loadUpdater();
  if (!up) {
    state.status = 'off';
    state.error = 'electron-updater is not installed';
    return snapshot();
  }

  try {
    bind(up);
  } catch (err) {
    state.status = 'off';
    state.error = String((err && err.message) || err);
    return snapshot();
  }

  firstTimer = setTimeout(check, FIRST_CHECK_MS);
  if (firstTimer.unref) firstTimer.unref();
  return snapshot();
}

// Called by the restart action in the chrome notice. This is the only place
// that installs an update, and only after the user asked for it.
function restart() {
  const up = loadUpdater();
  if (!up || !state.ready) return { ok: false, reason: 'no-update-ready' };
  setImmediate(() => {
    try {
      up.quitAndInstall(false, true);
    } catch (err) {
      setState({ status: 'error', error: String((err && err.message) || err) });
    }
  });
  return { ok: true, version: state.version };
}

function stop() {
  if (checkTimer) clearTimeout(checkTimer);
  if (firstTimer) clearTimeout(firstTimer);
  checkTimer = null;
  firstTimer = null;
}

module.exports = { start, restart, status: snapshot, stop, snapshot };
