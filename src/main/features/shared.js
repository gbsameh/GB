'use strict';

// Shared helpers used by more than one feature. Nothing here owns state:
// every helper reads the domain module it belongs to and returns a value.

const { BrowserWindow, app, dialog, session } = require('electron');
const adblock = require('../adblock');
const browserWindows = require('../browser-window');
const config = require('../config');
const downloadQueue = require('../download-queue');
const downloads = require('../downloads');
const focus = require('../focus');
const fs = require('fs');
const i18n = require('../i18n');
const lock = require('../lock');
const media = require('../media-sniffer');
const path = require('path');
const settings = require('../settings');
const settingsWindow = require('../settings-window');
const themes = require('../themes');
const tools = require('../tools');
const tor = require('../tor');
const voiceNote = require('../voice-note');

function readerSettings() {
  const stored = settings.get('reader') || {};
  return {
    fontSize: Number(stored.fontSize) || 19,
    width: stored.width === 'narrow' || stored.width === 'wide' ? stored.width : 'normal',
    theme: stored.theme === 'light' || stored.theme === 'dark' ? stored.theme : 'auto',
  };
}

async function readActivePage(entry) {
  const tab = entry.tabs.active();
  if (!tab || !tab.webContents || tab.webContents.isDestroyed()) return { url: '', title: '', text: '' };
  let text = '';
  try {
    text = await tab.webContents.executeJavaScript('document.body ? document.body.innerText : ""', true);
  } catch (err) {
    text = '';
  }
  return { url: tab.url || '', title: tab.title || '', text: String(text || '').slice(0, 20000) };
}

async function readActiveSelection(entry) {
  const tab = entry.tabs.active();
  if (!tab || !tab.webContents || tab.webContents.isDestroyed()) return '';
  try {
    const text = await tab.webContents.executeJavaScript('window.getSelection ? String(window.getSelection()) : ""', true);
    return String(text || '').trim().slice(0, 4000);
  } catch (err) {
    return '';
  }
}

function focusTargetFor(url) {
  const decision = focus.decide(url);
  if (!decision.blocked) return null;
  return {
    url: 'gb://focus/?url=' + encodeURIComponent(url) + '&site=' + encodeURIComponent(decision.site) + '&until=' + encodeURIComponent(String(decision.until)),
    decision: decision,
  };
}

function recheckFocus() {
  for (const entry of browserWindows.all()) {
    for (const tab of entry.tabs.tabs.values()) {
      const target = focusTargetFor(tab.url);
      if (!target) continue;
      if (String(tab.url || '').indexOf('gb://focus') === 0) continue;
      entry.tabs.load(tab, target.url);
    }
  }
}

function openTabsOf(entry) {
  const tabs = [];
  for (const tab of entry.tabs.tabs.values()) {
    const url = tab.url || '';
    if (!/^https?:|^file:|^gb:/i.test(url)) continue;
    // The workspaces page itself is never part of a saved set.
    if (url.indexOf('gb://workspaces') === 0) continue;
    tabs.push({ url: url, title: tab.title || url });
  }
  return tabs;
}

function suggestedPdfName(tab) {
  const title = String((tab && tab.title) || 'page').replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 60);
  return (title || 'page') + '.pdf';
}

async function saveActiveAsPdf(entry) {
  const tab = entry && entry.tabs.active();
  if (!tab || !tab.webContents || tab.webContents.isDestroyed()) return { ok: false };
  const result = await dialog.showSaveDialog(entry.win, {
    title: i18n.t('share.savePdf'),
    defaultPath: path.join(app.getPath('downloads'), suggestedPdfName(tab)),
    filters: [{ name: 'PDF', extensions: ['pdf'] }],
  });
  if (result.canceled || !result.filePath) return { ok: false, error: 'canceled' };
  const data = await tab.webContents.printToPDF({ printBackground: true, preferCSSPageSize: true });
  fs.writeFileSync(result.filePath, data);
  return { ok: true, path: result.filePath };
}

function lockStatus() {
  return lock.status();
}

function entryOf(event) {
  const win = BrowserWindow.fromWebContents(event.sender);
  return browserWindows.entryOfWindow(win);
}

function activeContentsId(entry) {
  const tab = entry.tabs.active();
  return tab && tab.webContents && !tab.webContents.isDestroyed() ? tab.webContents.id : null;
}

function activeHost(entry) {
  const tab = entry.tabs.active();
  return tab ? tab.host : '';
}

function bootstrapFor(entry) {
  const lang = i18n.current();
  const state = entry.tabs.state();
  return {
    ok: true,
    appName: config.APP_NAME,
    version: config.VERSION,
    platform: process.platform,
    tabsLayout: settings.get('tabs.layout'),
    lang,
    dir: lang === 'ar' ? 'rtl' : 'ltr',
    strings: i18n.stringsFor(lang),
    incognito: entry.incognito,
    reduceMotion: settings.get('reduceMotion') === true,
    tor: entry.tor,
    theme: themes.payload(),
    tabs: state,
    adblock: adblock.stateFor(activeHost(entry), activeContentsId(entry)),
    tools: tools.status(),
    downloads: { status: downloads.status(), dir: downloads.downloadsDir() },
    torStatus: Object.assign({ enabled: settings.get('tor.enabled') === true }, tor.status()),
    window: { maximized: entry.win.isMaximized() },
  };
}

// Two constants that went missing when this file was split out of ipc.js in
// 1.9.0. Their absence did not show up at load: it threw the first time the
// settings screen asked for its payload and the first time a download picked
// its source, which is why the settings screen showed an error instead of the
// panels and the download button did nothing on a page with media on it.
const YOUTUBE_HOST_RE = /(^|[.])+(youtube[.]com|youtu[.]be|youtube-nocookie[.]com)$/i;

const LICENSES = [
  { name: 'Electron', license: 'MIT' },
  { name: '@ghostery/adblocker-electron', license: 'MPL-2.0' },
  { name: 'EasyList (bundled filter list)', license: 'CC BY-SA 3.0 / GPLv3' },
  { name: 'EasyPrivacy (bundled filter list)', license: 'GPLv3 / CC BY-SA 3.0' },
  { name: 'yt-dlp (downloaded on first run, not bundled)', license: 'Unlicense' },
  { name: 'FFmpeg (downloaded on first run, not bundled)', license: 'LGPL-2.1+ / GPLv2+' },
];

function chooseSource(entry) {
  const tab = entry.tabs.active();
  const pageUrl = tab ? tab.url : '';
  const host = tab ? tab.host : '';
  const candidate = tab ? media.best(tab.webContents.id) : null;
  if (candidate && !YOUTUBE_HOST_RE.test(host)) {
    return { url: candidate.url, source: 'stream', size: candidate.size || 0 };
  }
  return { url: pageUrl, source: 'page' };
}

function notifyDownloadError(entry, result) {
  browserWindows.send(entry, 'app:notice', {
    kind: 'download-error',
    title: result.title || '',
    message: result.message || result.code || '',
  });
}

function startDownloadFor(entry, quality, explicitUrl) {
  if (entry.tor) {
    const blocked = { ok: false, code: 'TOR_DOWNLOAD_DISABLED', message: i18n.t('tor.downloadsDisabled') };
    notifyDownloadError(entry, blocked);
    return blocked;
  }
  const source = explicitUrl ? { url: explicitUrl, source: 'page' } : chooseSource(entry);
  // Everything goes through the queue now, so the toolbar panel and the
  // download manager page show the same items.
  const tab = entry.tabs.active();
  const queued = downloadQueue.add({
    url: source.url,
    quality,
    title: source.url,
    sourcePage: tab ? tab.url : '',
  });
  if (!queued.ok) {
    const failure = { ok: false, code: queued.error || 'QUEUE_FAILED', message: i18n.t('downloads.noUrl') };
    notifyDownloadError(entry, failure);
    return Object.assign({ source: source.source, url: source.url }, failure);
  }
  return { ok: true, source: source.source, url: source.url, id: queued.id, queued: true };
}

function perfStats() {
  let memoryKB = 0;
  try {
    for (const metric of app.getAppMetrics()) {
      memoryKB += (metric.memory && metric.memory.workingSetSize) || 0;
    }
  } catch (err) {
    /* metrics are best effort */
  }
  let live = 0;
  let sleeping = 0;
  for (const entry of browserWindows.windows.values()) {
    if (entry.win.isDestroyed()) continue;
    const tabState = entry.tabs.state();
    live += tabState.liveCount || 0;
    sleeping += tabState.sleepingCount || 0;
  }
  return {
    memoryMB: Math.round(memoryKB / 1024),
    live: live,
    sleeping: sleeping,
    downloaded: downloads.sessionBytes(),
    saverBlocked: adblock.saverStats().blocked,
  };
}

function openerEntry() {
  const id = settingsWindow.openerId();
  if (id != null && browserWindows.windows.has(id)) return browserWindows.windows.get(id);
  return browserWindows.firstWindow();
}

function settingsPayload() {
  const opener = openerEntry();
  const tab = opener ? opener.tabs.active() : null;
  const host = tab ? tab.host : '';
  const lang = i18n.current();
  return {
    ok: true,
    version: config.VERSION,
    appName: config.APP_NAME,
    lang,
    dir: lang === 'ar' ? 'rtl' : 'ltr',
    strings: i18n.stringsFor(lang),
    settings: settings.all(),
    themes: themes.list(),
    wallpapers: themes.wallpapers(),
    theme: themes.payload(),
    site: adblock.stateFor(host),
    downloads: downloads.history(),
    downloadsStatus: downloads.status(),
    torStatus: Object.assign({ enabled: settings.get('tor.enabled') === true }, tor.status()),
    voiceNote: voiceNote.status(),
    perf: perfStats(),
    lockFile: lock.file(),
    lock: lock.status(),
    licenses: LICENSES,
  };
}

async function clearBrowsingData(options) {
  const range = options.range === 'hour' || options.range === 'day' || options.range === 'week' ? options.range : 'all';
  const spans = { hour: 3600 * 1000, day: 24 * 3600 * 1000, week: 7 * 24 * 3600 * 1000 };
  const cutoff = range === 'all' ? 0 : Date.now() - spans[range];
  const sessions = new Set([session.defaultSession]);
  for (const entry of browserWindows.windows.values()) {
    if (entry.session) sessions.add(entry.session);
  }
  const result = { cookies: 0, cache: false, storage: false, downloads: false };
  for (const ses of sessions) {
    if (options.cookies) {
      try {
        const cookies = await ses.cookies.get({});
        for (const cookie of cookies) {
          const created = Number(cookie.creationDate) * 1000 || 0;
          if (cutoff && created && created < cutoff) continue;
          const scheme = cookie.secure ? 'https' : 'http';
          const domain = String(cookie.domain || '').replace(/^\./, '');
          const url = scheme + '://' + domain + (cookie.path || '/');
          try {
            await ses.cookies.remove(url, cookie.name);
            result.cookies += 1;
          } catch (err) {
            /* a cookie we cannot address is skipped */
          }
        }
      } catch (err) {
        /* ignore */
      }
    }
    if (options.cache) {
      try {
        await ses.clearCache();
        result.cache = true;
      } catch (err) {
        /* ignore */
      }
    }
    if (options.siteSettings) {
      try {
        await ses.clearStorageData({
          storages: ['localstorage', 'indexdb', 'websql', 'serviceworkers', 'cachestorage', 'shadercache', 'filesystem', 'appcache'],
        });
        result.storage = true;
      } catch (err) {
        /* ignore */
      }
    }
  }
  if (options.downloadsList) {
    settings.set('downloads.history', []);
    result.downloads = true;
  }
  return result;
}

module.exports = {
  readerSettings,
  readActivePage,
  readActiveSelection,
  focusTargetFor,
  recheckFocus,
  openTabsOf,
  suggestedPdfName,
  saveActiveAsPdf,
  lockStatus,
  entryOf,
  activeContentsId,
  activeHost,
  bootstrapFor,
  chooseSource,
  notifyDownloadError,
  startDownloadFor,
  perfStats,
  openerEntry,
  settingsPayload,
  clearBrowsingData,
};
