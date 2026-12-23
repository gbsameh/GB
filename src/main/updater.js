'use strict';

// Automatic updates through GitHub Releases.
//
// The rules:
//   - never interrupt browsing: the check is quiet, the download runs in the
//     background, and the only visible sign is a small pill in the toolbar;
//   - never restart on its own: the restart button is the only path, and it is
//     only offered once the update is downloaded and verified;
//   - download as little as possible: electron-updater patches the installed
//     installer against the published .blockmap of the new release, so a few
//     changed blocks come down instead of the whole 120 MB. When that is not
//     possible it falls back to the full download and says so;
//   - open tabs come back after the restart the update needs.
//
// It is silent unless the app was installed from a release build. A developer
// copy (npm start, or the portable dist folder) has no update config to talk
// to, so it must not try.

const { app } = require('electron');
const path = require('path');
const fs = require('fs');

const browserWindows = require('./browser-window');
const settings = require('./settings');
const updateLog = require('./update-log');

const FIRST_CHECK_MS = 20 * 1000; // shortly after launch, once the page is up
const INTERVAL_MS = 6 * 60 * 60 * 1000; // then a few times a day
const RETRY_MS = 30 * 60 * 1000; // after a failed check
const PROGRESS_MIN_GAP_MS = 900; // no more than one UI update a second

let started = false;
let updater = null;
let checkTimer = null;
let firstTimer = null;
let listenersBound = false;
let lastProgressAt = 0;
let lastPercentSent = -1;

const state = {
  status: 'idle', // idle | checking | downloading | ready | current | error | off
  version: '',
  ready: false,
  error: '',
  packaged: false,
  // What the update actually costs, filled from the library's own log lines.
  mode: '', // '' | 'differential' | 'full'
  percent: 0,
  transferred: 0,
  total: 0,
  downloadBytes: 0,
  fullBytes: 0,
  blockmapOldUrl: '',
  blockmapNewUrl: '',
  fallbackReason: '',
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
    mode: state.mode,
    percent: state.percent,
    transferred: state.transferred,
    total: state.total,
    downloadBytes: state.downloadBytes,
    fullBytes: state.fullBytes,
    blockmapOldUrl: state.blockmapOldUrl,
    blockmapNewUrl: state.blockmapNewUrl,
    fallbackReason: state.fallbackReason,
  };
}

function broadcast() {
  browserWindows.broadcast('update:state', snapshot());
}

function setState(patch) {
  Object.assign(state, patch);
  broadcast();
}

// The library logs the blockmap URLs it asked for, the byte plan it computed,
// and any fallback reason. Wrapping its logger is how those become visible.
function watchLogger(up) {
  const previous = up.logger;
  const relay = (level) => (message) => {
    try {
      const fact = updateLog.parse(message);
      if (fact) applyFact(fact);
    } catch (err) {
      /* logging must never break an update */
    }
    if (previous && typeof previous[level] === 'function') {
      try {
        previous[level](message);
      } catch (err) {
        /* ignore */
      }
    }
  };
  up.logger = {
    info: relay('info'),
    warn: relay('warn'),
    error: relay('error'),
    debug: previous && typeof previous.debug === 'function' ? previous.debug.bind(previous) : () => {},
  };
}

function applyFact(fact) {
  if (!fact) return;
  if (fact.kind === 'blockmaps') {
    state.blockmapOldUrl = fact.oldUrl;
    state.blockmapNewUrl = fact.newUrl;
    return;
  }
  if (fact.kind === 'differential') {
    state.mode = 'differential';
    return;
  }
  if (fact.kind === 'plan') {
    state.mode = 'differential';
    state.fullBytes = fact.fullBytes;
    state.downloadBytes = fact.downloadBytes;
    return;
  }
  if (fact.kind === 'fallback') {
    state.mode = 'full';
    state.fallbackReason = fact.reason;
  }
}

function bind(up) {
  if (listenersBound) return;
  listenersBound = true;

  up.autoDownload = true;
  up.autoInstallOnAppQuit = false; // only the restart button installs
  up.allowPrerelease = false;
  up.allowDowngrade = false;
  // The NSIS installer is what ships; the web-installer path is not used, and
  // leaving it on makes the library warn and take a branch that never applies.
  up.disableWebInstaller = true;
  // Explicit, because a differential download is the whole point here.
  up.disableDifferentialDownload = false;

  watchLogger(up);

  up.on('checking-for-update', () => {
    setState({ status: 'checking', error: '' });
  });

  up.on('update-available', (info) => {
    setState({
      status: 'downloading',
      version: (info && info.version) || '',
      ready: false,
      error: '',
      mode: '',
      percent: 0,
      transferred: 0,
      total: 0,
      downloadBytes: 0,
      fullBytes: 0,
      fallbackReason: '',
    });
  });

  up.on('update-not-available', () => {
    setState({ status: 'current', version: '', ready: false, error: '' });
  });

  up.on('download-progress', (progress) => {
    const percent = Math.round(Number(progress && progress.percent) || 0);
    state.percent = percent;
    state.transferred = Number(progress && progress.transferred) || 0;
    state.total = Number(progress && progress.total) || 0;
    const now = Date.now();
    if (percent === lastPercentSent && now - lastProgressAt < PROGRESS_MIN_GAP_MS) return;
    if (now - lastProgressAt < PROGRESS_MIN_GAP_MS && percent < 100) return;
    lastProgressAt = now;
    lastPercentSent = percent;
    broadcast();
  });

  up.on('update-downloaded', (info) => {
    // No plan and no fallback line means the library went straight to a full
    // download; say that rather than claiming a patch that never happened.
    if (!state.mode) state.mode = 'full';
    setState({
      status: 'ready',
      version: (info && info.version) || state.version,
      ready: true,
      error: '',
      percent: 100,
    });
  });

  up.on('error', (err) => {
    const message = String((err && err.message) || err || '');
    setState({ status: 'error', ready: false, error: message });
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

  if (!app.isPackaged && process.env.GB_UPDATE_TEST !== '1') {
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

// Where the update cache lives. The installer that is running sits there, and
// it is what a differential download patches against, so the app keeps it.
function cacheDir(up) {
  try {
    if (up && up.downloadedUpdateHelper && up.downloadedUpdateHelper.cacheDir) {
      return up.downloadedUpdateHelper.cacheDir;
    }
  } catch (err) {
    /* fall through to the default layout */
  }
  try {
    const yml = path.join(process.resourcesPath || '', 'app-update.yml');
    const text = fs.readFileSync(yml, 'utf8');
    const match = /updaterCacheDirName:\s*(.+)/.exec(text);
    const name = match ? match[1].trim() : app.getName();
    return path.join(app.getPath('cache'), name);
  } catch (err) {
    return path.join(app.getPath('cache'), app.getName());
  }
}

// electron-builder's installer replaces this copy when it installs, but that
// only happens if it is there or if the installer does it. Doing it here means
// the next update always has something to patch against, even when this
// install came from a file the user downloaded by hand.
function keepInstallerForNextTime(up, downloadedFile) {
  try {
    if (!downloadedFile || !fs.existsSync(downloadedFile)) return false;
    const target = path.join(cacheDir(up), 'installer.exe');
    if (fs.existsSync(target)) {
      try {
        if (fs.statSync(target).size === fs.statSync(downloadedFile).size) return true;
      } catch (err) {
        /* compare failed; copy anyway */
      }
    }
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.copyFileSync(downloadedFile, target);
    return true;
  } catch (err) {
    console.error('[updater] could not keep the installer for the next update', err && err.message);
    return false;
  }
}

function openTabUrls() {
  const urls = [];
  for (const entry of browserWindows.all()) {
    if (entry.incognito || entry.tor) continue;
    for (const id of entry.tabs.order) {
      const tab = entry.tabs.tabs.get(id);
      if (!tab || !tab.url) continue;
      if (/^gb:\/\//i.test(tab.url)) continue;
      urls.push(tab.url);
    }
  }
  return urls;
}

// Called by the restart action in the chrome pill and notice. This is the only
// place that installs an update, and only after the user asked for it.
function restart() {
  const up = loadUpdater();
  if (!up || !state.ready) return { ok: false, reason: 'no-update-ready' };

  // The restart closes every tab, so the pages are remembered and reopened by
  // the next launch. Only this path sets the marker, so a crash never brings
  // back a session the user did not ask for.
  try {
    const urls = openTabUrls();
    if (urls.length) settings.set('update.restoreTabs', urls.slice(0, 40));
  } catch (err) {
    /* losing the list is not a reason to block the update */
  }

  try {
    keepInstallerForNextTime(up, up.downloadedUpdateHelper && up.downloadedUpdateHelper.file);
  } catch (err) {
    /* the next update simply downloads more */
  }

  setImmediate(() => {
    try {
      up.quitAndInstall(false, true);
    } catch (err) {
      setState({ status: 'error', error: String((err && err.message) || err) });
    }
  });
  return { ok: true, version: state.version };
}

// The pages the update restart set aside, handed to the first window.
function takeRestoredTabs() {
  let urls = null;
  try {
    urls = settings.get('update.restoreTabs');
  } catch (err) {
    urls = null;
  }
  if (!Array.isArray(urls) || !urls.length) return [];
  try {
    settings.set('update.restoreTabs', []);
  } catch (err) {
    /* ignore */
  }
  return urls.filter((url) => typeof url === 'string' && /^https?:/i.test(url));
}

// The manual installer stays the fallback for a fresh machine.
function releasesUrl() {
  let owner = 'gbsameh';
  let repo = 'GB';
  try {
    const pkg = require(path.join(__dirname, '..', '..', 'package.json'));
    const publish = pkg && pkg.build && pkg.build.publish && pkg.build.publish[0];
    if (publish && publish.owner) owner = publish.owner;
    if (publish && publish.repo) repo = publish.repo;
  } catch (err) {
    /* the defaults above are the real repository */
  }
  return 'https://github.com/' + owner + '/' + repo + '/releases/latest';
}

function stop() {
  if (checkTimer) clearTimeout(checkTimer);
  if (firstTimer) clearTimeout(firstTimer);
  checkTimer = null;
  firstTimer = null;
}

module.exports = {
  start,
  restart,
  status: snapshot,
  stop,
  snapshot,
  releasesUrl,
  takeRestoredTabs,
  // exported for the offline test in scripts/test-update-log.js
  _cacheDirName: () => path.basename(cacheDir(loadUpdater())),
};
