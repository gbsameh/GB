'use strict';

// Every channel the preload is allowed to reach, and nothing else.

const { app, ipcMain, BrowserWindow, Menu, dialog, shell, session, clipboard } = require('electron');
const path = require('path');
const fs = require('fs');

const config = require('./config');
const settings = require('./settings');
const i18n = require('./i18n');
const themes = require('./themes');
const adblock = require('./adblock');
const downloads = require('./downloads');
const floating = require('./floating-video');
const tor = require('./tor');
const media = require('./media-sniffer');
const browserWindows = require('./browser-window');
const settingsWindow = require('./settings-window');
const voiceNote = require('./voice-note');
const imageSaver = require('./image-saver');
const pickerWindow = require('./picker-window');
const updater = require('./updater');
const tools = require('./tools');
const store = require('./store');
const vault = require('./vault');
const translate = require('./translate');
const downloadQueue = require('./download-queue');
const assistant = require('./assistant');
const lock = require('./lock');
const office = require('./office');
const focus = require('./focus');
const autoMinimize = require('./auto-minimize');
const virtualCamera = require('./virtual-camera');
const importBrowsers = require('./import-browsers');

// Reader defaults, overridable from settings.
function readerSettings() {
  const stored = settings.get('reader') || {};
  return {
    fontSize: Number(stored.fontSize) || 19,
    width: stored.width === 'narrow' || stored.width === 'wide' ? stored.width : 'normal',
    theme: stored.theme === 'light' || stored.theme === 'dark' ? stored.theme : 'auto',
  };
}

// Reads the page the panel is talking about. Nothing leaves the machine until
// the user presses a button in the panel; this only gathers the text.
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

// The tabs of one window, in strip order, as workspaces store them.
// Focus mode: a blocked site never loads. The tab goes to GB's own page
// instead, which says which site and until when, and can turn the mode off.
function focusTargetFor(url) {
  const decision = focus.decide(url);
  if (!decision.blocked) return null;
  return {
    url: 'gb://focus/?url=' + encodeURIComponent(url) + '&site=' + encodeURIComponent(decision.site) + '&until=' + encodeURIComponent(String(decision.until)),
    decision: decision,
  };
}

// Re-checks every open tab, so a window that starts while a tab is already
// sitting on a blocked site still takes effect.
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

let pendingLogin = null;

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

function handle(channel, fn) {
  ipcMain.handle(channel, async (event, payload) => {
    try {
      return await fn(event, payload || {});
    } catch (err) {
      console.error('[ipc] ' + channel + ' failed:', err && err.stack ? err.stack : err);
      return { ok: false, error: String((err && err.message) || err) };
    }
  });
}

function register() {
  handle('app:bootstrap', (event) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false, error: 'no-window' };
    return bootstrapFor(entry);
  });

  handle('app:state', (event) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false, error: 'no-window' };
    return { ok: true, tabs: entry.tabs.state(), theme: themes.payload() };
  });

  handle('app:set-language', (event, payload) => {
    const lang = payload.lang === 'en' ? 'en' : 'ar';
    settings.setLanguage(lang);
    browserWindows.broadcastLanguage();
    return { ok: true, lang };
  });

  handle('app:set-theme', (event, payload) => {
    const id = themes.setActive(String(payload.id || ''));
    return { ok: true, id, theme: browserWindows.broadcastTheme() };
  });

  handle('app:set-mode', (event, payload) => {
    const mode = themes.setMode(String(payload.mode || 'dark'));
    return { ok: true, mode, theme: browserWindows.broadcastTheme() };
  });

  handle('theme:active', () => ({ ok: true, theme: themes.payload() }));

  handle('chrome:set-height', (event, payload) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false };
    entry.tabs.setChromeHeight(payload.height);
    return { ok: true };
  });

  handle('win:control', (event, payload) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false };
    const win = entry.win;
    if (payload.action === 'minimize') win.minimize();
    else if (payload.action === 'maximize') {
      if (win.isMaximized()) win.unmaximize();
      else win.maximize();
    } else if (payload.action === 'close') win.close();
    else return { ok: false, error: 'unknown-action' };
    return { ok: true, maximized: win.isMaximized() };
  });

  handle('win:new-private', () => {
    browserWindows.createBrowserWindow({ incognito: true });
    return { ok: true };
  });

  registerTabs();
  registerOverlay();
  registerSettings();
  registerTools();
  registerImages();
  registerAdblock();
  registerDownloads();
  registerVideo();
  registerTor();
  registerPlayer();
}

module.exports = { register, handle, entryOf, activeHost, bootstrapFor };

const QUALITY_ITEMS = [
  { quality: 'best', key: 'downloads.best' },
  { quality: '1080', key: 'downloads.p1080' },
  { quality: '720', key: 'downloads.p720' },
  { quality: 'audio', key: 'downloads.audio' },
];

const YOUTUBE_HOST_RE = /(^|[.])+(youtube[.]com|youtu[.]be|youtube-nocookie[.]com)$/i;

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

function registerTabs() {
  handle('tabs:create', (event, payload) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false };
    const tab = entry.tabs.create({ url: payload.url });
    return { ok: true, id: tab ? tab.id : null };
  });

  handle('tabs:close', (event, payload) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false };
    entry.tabs.close(Number(payload.id));
    return { ok: true };
  });

  handle('tabs:activate', (event, payload) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false };
    entry.tabs.activate(Number(payload.id));
    return { ok: true };
  });

  handle('tabs:navigate', (event, payload) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false };
    return entry.tabs.navigate(String(payload.input || ''));
  });

  handle('tabs:nav', (event, payload) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false };
    return entry.tabs.nav(String(payload.action || ''));
  });

  handle('tabs:retry', (event) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false };
    return entry.tabs.retry();
  });
}

function registerAdblock() {
  // --- auto-minimize when idle ---------------------------------------------
  handle('autoMinimize:status', () => ({ ok: true, autoMinimize: autoMinimize.status() }));

  handle('autoMinimize:set', (event, payload) => ({ ok: true, autoMinimize: autoMinimize.set(payload || {}) }));

  // --- focus mode ---------------------------------------------------------
  handle('focus:status', () => ({ ok: true, focus: focus.status() }));

  handle('focus:enable', (event, payload) => {
    const state = focus.setEnabled(payload && payload.enabled === true);
    if (state.enabled) recheckFocus();
    return { ok: true, focus: state };
  });

  handle('focus:sites', (event, payload) => ({ ok: true, focus: focus.setSites(payload && payload.text) }));

  handle('focus:add-window', (event, payload) => {
    const result = focus.addWindow(payload && payload.spec);
    recheckFocus();
    return result;
  });

  handle('focus:remove-window', (event, payload) => {
    const result = focus.removeWindow(payload && payload.spec);
    recheckFocus();
    return result;
  });

  // --- read later ---------------------------------------------------------
  handle('readlater:list', (event, payload) => {
    const readLater = require('./read-later');
    const items = payload && payload.query ? readLater.search(payload.query) : readLater.list();
    return { ok: true, items: items, status: readLater.status() };
  });

  handle('readlater:save', async (event) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false, error: 'no-window' };
    return require('./read-later').save(entry);
  });

  handle('readlater:open', (event, payload) => {
    const entry = entryOf(event);
    return require('./read-later').open(entry, String((payload && payload.id) || ''));
  });

  handle('readlater:remove', (event, payload) =>
    require('./read-later').remove(String((payload && payload.id) || ''))
  );

  handle('readlater:open-page', (event) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false };
    entry.tabs.create({ url: 'gb://readlater/', activate: true });
    return { ok: true };
  });

  // --- workspaces ---------------------------------------------------------
  handle('workspaces:open-page', (event) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false };
    entry.tabs.create({ url: 'gb://workspaces/', activate: true });
    return { ok: true };
  });

  handle('workspaces:list', () => ({ ok: true, workspaces: store.workspaces() }));

  handle('workspaces:save', (event, payload) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false };
    const tabs = payload && Array.isArray(payload.tabs) ? payload.tabs : openTabsOf(entry);
    return store.saveWorkspace({ name: payload && payload.name, tabs: tabs });
  });

  handle('workspaces:open', (event, payload) => {
    const entry = entryOf(event);
    const workspace = store.findWorkspace(String((payload && payload.id) || ''));
    if (!entry || !workspace) return { ok: false, error: 'not-found' };
    const tabs = workspace.tabs.slice(0, 30);
    tabs.forEach((tab, index) => {
      entry.tabs.create({ url: tab.url, activate: index === 0 });
    });
    return { ok: true, opened: tabs.length };
  });

  handle('workspaces:rename', (event, payload) =>
    store.renameWorkspace(String((payload && payload.id) || ''), payload && payload.name)
  );

  handle('workspaces:remove', (event, payload) => store.removeWorkspace(String((payload && payload.id) || '')));

  handle('workspaces:add-tab', (event, payload) => {
    const entry = entryOf(event);
    const tab = entry && entry.tabs.active();
    const target = (payload && payload.tab) || (tab ? { url: tab.url, title: tab.title } : null);
    if (!target) return { ok: false, error: 'no-tab' };
    return store.addTabToWorkspace(String((payload && payload.id) || ''), target);
  });

  handle('workspaces:remove-tab', (event, payload) =>
    store.removeTabFromWorkspace(String((payload && payload.id) || ''), String((payload && payload.url) || ''))
  );

  // --- shields: filter lists and the blocked log -------------------------
  handle('shields:lists', () => ({ ok: true, lists: require('./filter-lists').status() }));

  handle('shields:update-lists', async () => {
    const lists = require('./filter-lists');
    const result = await lists.update();
    if (result.lists.ads && result.lists.ads.ok) {
      await adblock.reload();
      require('./cosmetic').reset();
      for (const entry of browserWindows.all()) {
        if (entry.tabs && typeof entry.tabs.applyCosmetic === 'function') entry.tabs.applyCosmetic();
      }
    }
    return { ok: result.ok, result: result, lists: lists.status() };
  });

  handle('shields:blocked', (event, payload) => {
    const entry = entryOf(event);
    const tab = entry && entry.tabs.active();
    const asked = payload || {};
    const rows = adblock.blockedFor({
      webContentsId: asked.tab != null ? Number(asked.tab) : tab && tab.webContents ? tab.webContents.id : undefined,
      host: asked.site || undefined,
      limit: asked.limit,
    });
    return { ok: true, blocked: rows, site: asked.site || activeHost(entry) };
  });

  handle('shields:allow', (event, payload) => {
    const result = adblock.allowRequest(payload && payload.url);
    return result;
  });

  handle('shields:forget', (event, payload) => {
    const result = adblock.forgetAllowed(payload && payload.url);
    return result;
  });

  handle('adblock:state', (event) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false };
    return { ok: true, adblock: adblock.stateFor(activeHost(entry), activeContentsId(entry)) };
  });

  handle('adblock:toggle-site', (event) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false };
    const state = adblock.toggleSite(activeHost(entry));
    entry.tabs.nav('reload');
    // Turning shields off for a site has to take the hidden elements back too,
    // otherwise the page would stay broken with no way to see it.
    for (const other of browserWindows.all()) {
      if (other.tabs && typeof other.tabs.applyCosmetic === 'function') other.tabs.applyCosmetic();
    }
    return { ok: true, adblock: state };
  });

  handle('store:boot', () => {
    const lang = i18n.current();
    return {
      ok: true,
      lang,
      dir: lang === 'ar' ? 'rtl' : 'ltr',
      strings: i18n.stringsFor(lang),
      theme: themes.payload(),
      stats: store.stats(),
    };
  });

  handle('store:bookmarks', () => ({
    ok: true,
    folders: store.folders(),
    bookmarks: store.bookmarks(),
    stats: store.stats(),
  }));

  handle('store:bookmark', (event, payload) => {
    const op = String((payload && payload.op) || '');
    if (op === 'add') return { ok: true, result: store.addBookmark(payload) };
    if (op === 'toggle') return { ok: true, result: store.toggleBookmark(payload) };
    if (op === 'update') return { ok: true, result: store.updateBookmark(payload.id, payload.patch || {}) };
    if (op === 'remove') return { ok: true, result: store.removeBookmark(payload.id) };
    if (op === 'reorder') return { ok: true, result: store.reorderBookmarks(payload.folderId, payload.ids) };
    return { ok: false, error: 'unknown-op' };
  });

  handle('store:folder', (event, payload) => {
    const op = String((payload && payload.op) || '');
    if (op === 'add') return { ok: true, result: store.addFolder(payload.name) };
    if (op === 'rename') return { ok: true, result: store.renameFolder(payload.id, payload.name) };
    if (op === 'remove') return { ok: true, result: store.removeFolder(payload.id) };
    if (op === 'move') return { ok: true, result: store.moveFolder(payload.id, payload.index) };
    return { ok: false, error: 'unknown-op' };
  });

  handle('store:history', (event, payload) => {
    const op = String((payload && payload.op) || 'list');
    if (op === 'list') return { ok: true, entries: store.historyList(payload), stats: store.stats() };
    if (op === 'delete') return { ok: true, result: store.historyDelete(payload.id) };
    if (op === 'clear') return { ok: true, result: store.historyClear() };
    if (op === 'range') return { ok: true, result: store.historyDeleteRange(payload.from, payload.to) };
    return { ok: false, error: 'unknown-op' };
  });

  handle('store:open', (event, payload) => {
    const entry = entryOf(event);
    const page = payload && payload.page === 'history' ? 'gb://history/' : 'gb://bookmarks/';
    if (entry) entry.tabs.create({ url: page, activate: true });
    return { ok: !!entry };
  });

  handle('store:export', async () => {
    const win = BrowserWindow.getFocusedWindow() || browserWindows.firstWindow();
    const target = await dialog.showSaveDialog(win && !win.isDestroyed() ? win : undefined, {
      title: i18n.t('bookmarks.exportTitle'),
      defaultPath: 'gb-bookmarks.html',
      filters: [{ name: 'HTML', extensions: ['html', 'htm'] }],
    });
    if (target.canceled || !target.filePath) return { ok: false, canceled: true };
    try {
      require('fs').writeFileSync(target.filePath, store.exportNetscape(), 'utf8');
      return { ok: true, path: target.filePath };
    } catch (err) {
      return { ok: false, error: String((err && err.message) || err) };
    }
  });

  handle('store:import', async () => {
    const win = BrowserWindow.getFocusedWindow() || browserWindows.firstWindow();
    const picked = await dialog.showOpenDialog(win && !win.isDestroyed() ? win : undefined, {
      title: i18n.t('bookmarks.importTitle'),
      properties: ['openFile'],
      filters: [{ name: 'HTML', extensions: ['html', 'htm'] }],
    });
    if (picked.canceled || !picked.filePaths || !picked.filePaths.length) return { ok: false, canceled: true };
    try {
      const html = require('fs').readFileSync(picked.filePaths[0], 'utf8');
      return { ok: true, result: store.importNetscape(html) };
    } catch (err) {
      return { ok: false, error: String((err && err.message) || err) };
    }
  });

  handle('bookmarks:menu', (event) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false };
    const tab = entry.tabs.active();
    if (!tab || !/^https?:/i.test(tab.url || '')) return { ok: false, error: 'not-bookmarkable' };
    const existing = store.findBookmark(tab.url);
    const folders = store.folders();
    const template = [];
    if (existing) {
      template.push({
        label: i18n.t('bookmarks.removeHere'),
        click: () => {
          store.removeBookmark(existing.id);
          browserWindows.broadcast('tabs:state', entry.tabs.state());
        },
      });
      template.push({ type: 'separator' });
    }
    for (const folder of folders) {
      template.push({
        label: folder.name,
        type: existing ? 'radio' : 'normal',
        checked: !!(existing && existing.folderId === folder.id),
        click: () => {
          if (existing) store.updateBookmark(existing.id, { folderId: folder.id });
          else store.addBookmark({ url: tab.url, title: tab.title, folderId: folder.id });
          browserWindows.broadcast('tabs:state', entry.tabs.state());
        },
      });
    }
    template.push({ type: 'separator' });
    template.push({
      label: i18n.t('bookmarks.newFolder'),
      click: () => {
        const created = store.addFolder(i18n.t('bookmarks.newFolderName', { n: folders.length + 1 }));
        if (created.ok && !existing) store.addBookmark({ url: tab.url, title: tab.title, folderId: created.folder.id });
        browserWindows.broadcast('tabs:state', entry.tabs.state());
      },
    });
    template.push({
      label: i18n.t('bookmarks.manage'),
      click: () => entry.tabs.create({ url: 'gb://bookmarks/', activate: true }),
    });
    Menu.buildFromTemplate(template).popup({ window: entry.win });
    return { ok: true };
  });

  handle('vault:status', () => ({ ok: true, vault: vault.status() }));

  handle('vault:fill', (event, payload) => {
    const entry = entryOf(event);
    if (!entry || entry.incognito || entry.tor) return { ok: false, error: 'private-window' };
    const origin = vault.originOf(payload && payload.url ? payload.url : payload && payload.origin);
    const credential = vault.match(origin);
    if (!credential) return { ok: false, error: 'none' };
    return { ok: true, credential: { username: credential.username, password: credential.password } };
  });

  handle('vault:submit', (event, payload) => {
    const entry = entryOf(event);
    if (!entry || entry.incognito || entry.tor) return { ok: false, error: 'private-window' };
    const origin = vault.originOf(payload && payload.url ? payload.url : payload && payload.origin);
    if (!origin || !payload || !payload.password) return { ok: false, error: 'incomplete' };
    pendingLogin = {
      origin,
      url: String((payload && payload.url) || origin),
      username: String((payload && payload.username) || ''),
      password: String(payload.password),
      signup: !!(payload && payload.signup),
      at: Date.now(),
    };
    for (const item of browserWindows.windows.values()) {
      if (item.win.isDestroyed()) continue;
      browserWindows.send(item, 'vault:offer', {
        origin,
        username: pendingLogin.username,
        available: vault.available(),
        reason: vault.reason(),
      });
    }
    return { ok: true };
  });

  handle('vault:save-pending', () => {
    if (!pendingLogin) return { ok: false, error: 'nothing-pending' };
    const result = vault.save(pendingLogin);
    pendingLogin = null;
    return result;
  });

  handle('vault:dismiss', () => {
    pendingLogin = null;
    return { ok: true };
  });

  handle('vault:list', () => ({ ok: true, vault: vault.status(), entries: vault.list() }));

  handle('vault:reveal', (event, payload) => {
    const revealed = vault.reveal(payload && payload.id);
    return revealed ? { ok: true, entry: revealed } : { ok: false };
  });

  handle('vault:update', (event, payload) =>
    vault.update(payload && payload.id, { username: payload && payload.username, password: payload && payload.password })
  );

  handle('vault:remove', (event, payload) => vault.remove(payload && payload.id));

  handle('vault:generate', (event, payload) => ({ ok: true, password: vault.generate(payload && payload.length) }));

  handle('translate:texts', async (event, payload) => {
    const cfg = translate.config();
    if (!cfg.enabled) return { ok: false, error: 'disabled' };
    const target = translate.targetLang();
    const result = await translate.translateAll(payload && payload.texts, target);
    if (result.total && result.failures === result.total) return { ok: false, error: 'unavailable' };
    return { ok: true, translations: result.translations, failures: result.failures, target };
  });

  handle('translate:result', (event, payload) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false };
    if (payload && payload.ok === false) {
      browserWindows.send(entry, 'translate:notice', { error: payload.error || 'unavailable' });
    }
    return { ok: true };
  });

  handle('translate:menu', (event) => {
    const entry = entryOf(event);
    const tab = entry && entry.tabs.active();
    if (!entry || !tab || !tab.webContents || tab.webContents.isDestroyed()) return { ok: false };
    const send = (action) => {
      try {
        tab.webContents.send('translate:command', { action });
      } catch (err) {
        /* the tab may have gone */
      }
    };
    const status = translate.status();
    Menu.buildFromTemplate([
      { label: i18n.t('translate.toLanguage', { lang: status.target }), enabled: status.enabled, click: () => send('translate') },
      { label: i18n.t('translate.restore'), click: () => send('restore') },
      { type: 'separator' },
      { label: i18n.t('translate.settings'), click: () => settingsWindow.open(entry) },
    ]).popup({ window: entry.win });
    return { ok: true };
  });

  handle('queue:state', () => ({ ok: true, queue: downloadQueue.state() }));

  handle('queue:add', (event, payload) => {
    const entry = entryOf(event);
    const tab = entry && entry.tabs.active();
    const result = downloadQueue.add({
      url: payload && payload.url,
      quality: payload && payload.quality,
      title: payload && payload.title,
      sourcePage: (payload && payload.sourcePage) || (tab ? tab.url : ''),
    });
    return result;
  });

  handle('queue:action', (event, payload) => {
    const op = String((payload && payload.op) || '');
    const id = payload && payload.id;
    if (op === 'pause') return downloadQueue.pause(id);
    if (op === 'resume') return downloadQueue.resume(id);
    if (op === 'cancel') return downloadQueue.cancel(id);
    if (op === 'retry') return downloadQueue.retry(id);
    if (op === 'remove') return downloadQueue.remove(id);
    if (op === 'reorder') return downloadQueue.reorder(id, payload.index);
    if (op === 'clear-completed') return downloadQueue.clearCompleted();
    if (op === 'resume-interrupted') return downloadQueue.resumeInterrupted();
    return { ok: false, error: 'unknown-op' };
  });

  handle('queue:open', (event, payload) => {
    const file = payload && payload.path;
    if (!file) return { ok: false };
    shell.openPath(file).catch(() => {});
    return { ok: true };
  });

  handle('queue:show', (event, payload) => {
    const file = payload && payload.path;
    if (!file) return { ok: false };
    shell.showItemInFolder(file);
    return { ok: true };
  });

  handle('queue:copy', (event, payload) => {
    const text = String((payload && payload.text) || '');
    if (!text) return { ok: false };
    clipboard.writeText(text);
    return { ok: true };
  });

  handle('split:toggle', (event) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false };
    return entry.tabs.toggleSplit();
  });

  handle('split:close', (event) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false };
    return entry.tabs.clearSplit();
  });

  handle('split:ratio', (event, payload) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false };
    return entry.tabs.setSplitRatio(payload && payload.ratio);
  });

  handle('split:detach', (event, payload) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false };
    const tab = entry.tabs.tabs.get(Number(payload && payload.id));
    if (!tab) return { ok: false };
    entry.tabs.clearSplit();
    entry.tabs.close(tab.id);
    const created = browserWindows.createBrowserWindow({ incognito: entry.incognito });
    return Promise.resolve(created).then((next) => {
      if (next && tab.url) next.tabs.load(next.tabs.active(), tab.url);
      return { ok: !!next };
    });
  });

  handle('split:menu', (event) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false };
    const tabs = entry.tabs.state().tabs.filter((tab) => tab.id !== entry.tabs.activeId);
    const template = [];
    if (entry.tabs.splitId) {
      template.push({ label: i18n.t('split.close'), click: () => entry.tabs.clearSplit() });
      template.push({ type: 'separator' });
    }
    if (!tabs.length) {
      template.push({ label: i18n.t('split.needsTwo'), enabled: false });
    }
    for (const tab of tabs) {
      template.push({
        label: (tab.title || tab.url || '').slice(0, 60),
        type: entry.tabs.splitId === tab.id ? 'radio' : 'normal',
        checked: entry.tabs.splitId === tab.id,
        click: () => entry.tabs.setSplit(tab.id),
      });
    }
    if (entry.tabs.splitId) {
      template.push({ type: 'separator' });
      template.push({
        label: i18n.t('split.detachThis'),
        click: () => {
          const tab = entry.tabs.active();
          const url = tab ? tab.url : '';
          const id = tab ? tab.id : null;
          entry.tabs.clearSplit();
          if (id != null) entry.tabs.close(id);
          Promise.resolve(browserWindows.createBrowserWindow({ incognito: entry.incognito })).then((next) => {
            if (next && url) next.tabs.load(next.tabs.active(), url);
          });
        },
      });
      template.push({
        label: i18n.t('split.detachOther'),
        click: () => {
          const id = entry.tabs.splitId;
          const tab = entry.tabs.tabs.get(id);
          const url = tab ? tab.url : '';
          entry.tabs.clearSplit();
          entry.tabs.close(id);
          Promise.resolve(browserWindows.createBrowserWindow({ incognito: entry.incognito })).then((next) => {
            if (next && url) next.tabs.load(next.tabs.active(), url);
          });
        },
      });
    }
    Menu.buildFromTemplate(template).popup({ window: entry.win });
    return { ok: true };
  });

  handle('reader:state', (event, payload) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false };
    const senderId = event.sender.id;
    for (const tab of entry.tabs.tabs.values()) {
      if (tab.webContents && tab.webContents.id === senderId) {
        tab.readerAvailable = !!(payload && payload.available);
        tab.readerOpen = !!(payload && payload.open);
        break;
      }
    }
    browserWindows.broadcast('tabs:state', entry.tabs.state());
    return { ok: true };
  });

  handle('reader:toggle', (event) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false };
    const tab = entry.tabs.active();
    if (!tab || !tab.webContents || tab.webContents.isDestroyed()) return { ok: false };
    tab.webContents.send('reader:command', { action: 'toggle', settings: readerSettings() });
    return { ok: true };
  });

  // --- app lock -----------------------------------------------------------
  handle('lock:boot', () => {
    const lockWindow = require('./lock-window');
    return Object.assign({ ok: true }, lockWindow.bootPayload());
  });

  handle('lock:unlock', (event, payload) => {
    const lock = require('./lock');
    const lockWindow = require('./lock-window');
    const result = lock.verify(payload && payload.password);
    if (result.ok) {
      lockWindow.unlockSucceeded();
      return { ok: true };
    }
    return { ok: false, error: result.error || 'wrong-password', retryInMs: result.retryInMs || 0 };
  });

  handle('lock:status', () => ({ ok: true, lock: lockStatus() }));

  // --- Office viewer ------------------------------------------------------
  handle('office:load', (event, payload) => {
    const file = String((payload && payload.file) || '');
    if (!file) return { ok: false, error: 'noFile' };
    if (!office.isOfficeFile(file)) return { ok: false, error: 'unsupported' };
    try {
      const parsed = office.parseFile(file);
      if (parsed.error) return { ok: false, error: parsed.error, name: parsed.name };
      return { ok: true, document: parsed };
    } catch (err) {
      console.error('[office] could not read', file, err && err.message);
      return { ok: false, error: 'failed' };
    }
  });

  handle('share:open-file', async (event) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false };
    const picked = await dialog.showOpenDialog(entry.win, {
      title: i18n.t('office.openFile'),
      properties: ['openFile'],
      filters: [
        { name: 'Office', extensions: ['docx', 'xlsx'] },
        { name: 'All files', extensions: ['*'] },
      ],
    });
    if (picked.canceled || !picked.filePaths || !picked.filePaths.length) return { ok: false, error: 'canceled' };
    const file = picked.filePaths[0];
    entry.tabs.create({ url: 'gb://office/?file=' + encodeURIComponent(file), activate: true });
    return { ok: true, file };
  });

  handle('office:save', async (event, payload) => {
    const entry = entryOf(event);
    const file = String((payload && payload.file) || '');
    const edits = (payload && payload.edits) || [];
    if (!file) return { ok: false, error: 'noFile' };
    if (!edits.length) return { ok: false, error: 'noChanges' };
    const writer = require('./office-write');
    const suggested = writer.suggestedCopyName(file);
    const result = await dialog.showSaveDialog(entry && entry.win ? entry.win : undefined, {
      title: i18n.t('office.saveCopy'),
      defaultPath: path.join(path.dirname(file), suggested),
      filters: [{ name: path.extname(file).replace('.', '').toUpperCase(), extensions: [path.extname(file).replace('.', '')] }],
    });
    if (result.canceled || !result.filePath) return { ok: false, error: 'canceled' };
    try {
      const saved = writer.saveCopy(file, result.filePath, edits);
      return Object.assign({ ok: true }, saved);
    } catch (err) {
      console.error('[office] save failed', err && err.message);
      return { ok: false, error: 'saveFailed' };
    }
  });

  handle('office:open-external', (event, payload) => {
    const file = String((payload && payload.file) || '');
    if (!file) return { ok: false };
    shell.openPath(file).catch(() => {});
    return { ok: true, file };
  });

  // --- print, save as PDF, share ------------------------------------------
  handle('page:print', async (event) => {
    const entry = entryOf(event);
    const tab = entry && entry.tabs.active();
    if (!tab || !tab.webContents || tab.webContents.isDestroyed()) return { ok: false, error: 'no-tab' };
    return new Promise((resolve) => {
      tab.webContents.print({}, (success, reason) => {
        resolve({ ok: !!success, error: success ? null : reason || 'print-failed' });
      });
    });
  });

  handle('page:save-pdf', async (event) => {
    const entry = entryOf(event);
    const tab = entry && entry.tabs.active();
    if (!tab || !tab.webContents || tab.webContents.isDestroyed()) return { ok: false, error: 'no-tab' };
    const suggested = suggestedPdfName(tab);
    const result = await dialog.showSaveDialog(entry.win, {
      title: i18n.t('share.savePdf'),
      defaultPath: path.join(app.getPath('downloads'), suggested),
      filters: [{ name: 'PDF', extensions: ['pdf'] }],
    });
    if (result.canceled || !result.filePath) return { ok: false, error: 'canceled' };
    try {
      const data = await tab.webContents.printToPDF({ printBackground: true, preferCSSPageSize: true });
      fs.writeFileSync(result.filePath, data);
      return { ok: true, path: result.filePath };
    } catch (err) {
      return { ok: false, error: String((err && err.message) || err) };
    }
  });

  handle('share:link', (event) => {
    const entry = entryOf(event);
    const tab = entry && entry.tabs.active();
    return { ok: !!tab, url: (tab && tab.url) || '', title: (tab && tab.title) || '' };
  });

  handle('share:open-external', (event) => {
    const entry = entryOf(event);
    const tab = entry && entry.tabs.active();
    if (!tab || !/^https?:|^file:/i.test(tab.url || '')) return { ok: false, error: 'no-url' };
    shell.openExternal(tab.url).catch(() => {});
    return { ok: true, url: tab.url };
  });

  handle('share:copy', (event) => {
    const entry = entryOf(event);
    const tab = entry && entry.tabs.active();
    if (!tab || !tab.url) return { ok: false };
    clipboard.writeText(tab.url);
    return { ok: true, url: tab.url };
  });

  handle('share:menu', (event) => {
    const entry = entryOf(event);
    const tab = entry && entry.tabs.active();
    if (!entry || !tab) return { ok: false };
    const template = [
      { label: i18n.t('share.openExternal'), click: () => { if (/^https?:|^file:/i.test(tab.url || '')) shell.openExternal(tab.url).catch(() => {}); } },
      { label: i18n.t('share.copy'), click: () => clipboard.writeText(tab.url || '') },
      {
        label: i18n.t('share.qrShow'),
        click: () => {
          const target = 'gb://share/?url=' + encodeURIComponent(tab.url || '') + '&title=' + encodeURIComponent(tab.title || '');
          entry.tabs.create({ url: target, activate: true });
        },
      },
      { type: 'separator' },
      {
        label: i18n.t('readlater.save'),
        click: () => {
          require('./read-later').save(entry).catch(() => {});
        },
      },
      {
        label: i18n.t('readlater.openPage'),
        click: () => entry.tabs.create({ url: 'gb://readlater/', activate: true }),
      },
      { type: 'separator' },
      { label: i18n.t('share.print'), click: () => { if (tab.webContents && !tab.webContents.isDestroyed()) tab.webContents.print({}, () => {}); } },
      { label: i18n.t('share.savePdf'), click: () => { saveActiveAsPdf(entry).catch(() => {}); } },
    ];
    Menu.buildFromTemplate(template).popup({ window: entry.win });
    return { ok: true };
  });

  handle('transparency:status', () => ({ ok: true, transparency: require('./transparency').status() }));

  handle('lock:enable', (event, payload) => {
    const result = lock.setPassword(payload && payload.password, payload && payload.idleMinutes);
    if (!result.ok) return result;
    const lockWindow = require('./lock-window');
    lockWindow.startIdleWatch();
    browserWindows.broadcast('lock:state', lockStatus());
    return result;
  });

  handle('lock:set-idle', (event, payload) => {
    const result = lock.setIdle(payload && payload.minutes);
    const lockWindow = require('./lock-window');
    lockWindow.startIdleWatch();
    browserWindows.broadcast('lock:state', lockStatus());
    return result;
  });

  handle('lock:disable', (event, payload) => {
    const result = lock.disable(payload && payload.password);
    if (result.ok) {
      const lockWindow = require('./lock-window');
      lockWindow.stopIdleWatch();
      browserWindows.broadcast('lock:state', lockStatus());
    }
    return result;
  });

  handle('lock:now', () => {
    const lockWindow = require('./lock-window');
    const result = lockWindow.lockNow();
    return result;
  });

  handle('assistant:status', () => ({ ok: true, assistant: assistant.status() }));

  handle('assistant:toggle', (event) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false };
    return entry.tabs.togglePanel();
  });

  handle('assistant:close', (event) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false };
    return entry.tabs.closePanel();
  });

  handle('assistant:open-settings', (event) => {
    const entry = entryOf(event);
    if (entry) settingsWindow.open(entry);
    return { ok: !!entry };
  });

  handle('assistant:config', (event, payload) => {
    const stored = settings.get('assistant') || {};
    const next = Object.assign({}, stored);
    if (payload && typeof payload.endpoint === 'string') next.endpoint = payload.endpoint.trim();
    if (payload && typeof payload.model === 'string') next.model = payload.model.trim();
    if (payload && typeof payload.hidden === 'boolean') next.hidden = payload.hidden;
    settings.set('assistant', next);
    let keyResult = null;
    if (payload && typeof payload.key === 'string') keyResult = assistant.setKey(payload.key);
    return { ok: true, assistant: assistant.status(), key: keyResult };
  });

  handle('assistant:summarize', async (event) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false, error: 'no-window' };
    const page = await readActivePage(entry);
    return assistant.summarize(page);
  });

  handle('assistant:ask', async (event, payload) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false, error: 'no-window' };
    const page = await readActivePage(entry);
    return assistant.ask(page, payload && payload.question);
  });

  handle('assistant:selection', async (event) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false, error: 'no-window' };
    const text = await readActiveSelection(entry);
    return { ok: !!text, text };
  });

  handle('assistant:translate', async (event) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false, error: 'no-window' };
    const text = await readActiveSelection(entry);
    if (!text) return { ok: false, error: 'no-text' };
    return assistant.translateText(text);
  });

  handle('tools:state', () => ({ ok: true, tools: tools.status() }));

  handle('tools:retry', (event, payload) => {
    const which = payload && (payload.which === 'yt-dlp' || payload.which === 'ffmpeg') ? payload.which : undefined;
    tools.retry(which).catch(() => {});
    return { ok: true, tools: tools.status() };
  });

  handle('update:state', () => ({ ok: true, update: updater.status() }));

  handle('update:restart', () => updater.restart());

  // The manual installer stays available for a fresh machine, or for when an
  // in-place update cannot be downloaded at all.
  handle('update:open-page', () => {
    shell.openExternal(updater.releasesUrl()).catch(() => {});
    return { ok: true, url: updater.releasesUrl() };
  });

  // --- vertical tab sidebar -----------------------------------------------
  handle('sidebar:state', (event) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false };
    return { ok: true, sidebar: browserWindows.applySidebar(entry) };
  });

  handle('sidebar:set', (event, payload) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false };
    if (typeof payload.collapsed === 'boolean') entry.sidebarCollapsed = payload.collapsed;
    if (payload.width != null && Number.isFinite(Number(payload.width))) {
      settings.set('tabs.sidebarWidth', Math.max(200, Math.min(480, Number(payload.width))));
    }
    return { ok: true, sidebar: browserWindows.applySidebar(entry) };
  });

  handle('tabs:mute', (event, payload) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false };
    return entry.tabs.setMuted(Number(payload.id), payload.muted === true);
  });

  handle('tabs:move', (event, payload) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false };
    return entry.tabs.move(Number(payload.id), Number(payload.index));
  });

  // --- import from another browser ----------------------------------------
  handle('import:scan', () => importBrowsers.discover());

  handle('import:run', (event, payload) =>
    importBrowsers.runImport({
      profileId: String(payload.profileId || ''),
      bookmarks: payload.bookmarks === true,
      history: payload.history === true,
    })
  );

  handle('import:passwords-csv', async (event) => {
    const entry = entryOf(event);
    const result = await dialog.showOpenDialog(entry && entry.win ? entry.win : null, {
      title: i18n.t('import.passwordsTitle'),
      properties: ['openFile'],
      filters: [{ name: 'CSV', extensions: ['csv'] }],
    });
    if (!result || result.canceled || !result.filePaths || !result.filePaths.length) {
      return { ok: false, error: 'canceled' };
    }
    const imported = importBrowsers.importPasswordsCsv(result.filePaths[0], vault);
    return Object.assign({ file: result.filePaths[0] }, imported);
  });

  handle('import:open-page', (event) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false, error: 'no-window' };
    entry.tabs.create({ url: 'gb://import/', activate: true });
    return { ok: true };
  });

  // --- virtual camera (OBS) -----------------------------------------------
  handle('camera:state', () => ({ ok: true, camera: virtualCamera.state() }));

  handle('camera:test', () => virtualCamera.test());

  handle('camera:start', () => virtualCamera.start());

  handle('camera:stop', () => virtualCamera.stop());

  handle('camera:play', () => virtualCamera.playPause());

  handle('camera:update', (event, payload) => virtualCamera.update(payload || {}));

  handle('camera:pick-file', (event) => virtualCamera.pickFile(entryOf(event)));

  handle('camera:pick-folder', (event) => virtualCamera.pickFolder(entryOf(event)));

  handle('camera:open-download', () => virtualCamera.openDownloadPage());

  handle('camera:open-obs', () => virtualCamera.openObs());

  handle('camera:open-page', (event) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false, error: 'no-window' };
    entry.tabs.create({ url: 'gb://camera/', activate: true });
    return { ok: true };
  });

  // --- find in page -------------------------------------------------------
  handle('find:start', (event, payload) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false, error: 'no-window' };
    entry.findOpen = true;
    return entry.tabs.find(payload.text, { forward: payload.forward !== false, findNext: false });
  });

  handle('find:next', (event, payload) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false, error: 'no-window' };
    return entry.tabs.find(payload.text, { forward: payload.forward !== false, findNext: true });
  });

  handle('find:stop', (event) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false, error: 'no-window' };
    entry.findOpen = false;
    return entry.tabs.stopFind();
  });

  // --- reading aloud and translating a selection --------------------------
  // Both come from a page's own preload, so the tab is found from the sender.
  handle('speech:state', (event, payload) => {
    const tab = browserWindows.tabOfWebContents(event.sender);
    if (!tab) return { ok: false };
    if (typeof payload.voices === 'number') tab.speechVoices = payload.voices;
    if (typeof payload.speaking === 'boolean') tab.speaking = payload.speaking;
    return { ok: true };
  });

  handle('saver:toggle', (event, payload) => {
    settings.set('dataSaver', !!payload.enabled);
    const entry = entryOf(event);
    if (entry) entry.tabs.nav('reload');
    return { ok: true, enabled: settings.get('dataSaver') === true };
  });

  handle('saver:allow-site', (event) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false };
    const tab = entry.tabs.active();
    if (!tab) return { ok: false };
    adblock.setSaverAllow(tab.webContents.id, true);
    entry.tabs.nav('reload');
    return { ok: true };
  });

  handle('adblock:toggle-global', (event, payload) => {
    const entry = entryOf(event);
    const state = adblock.toggleGlobal(!!payload.enabled);
    if (entry) entry.tabs.nav('reload');
    for (const other of browserWindows.all()) {
      if (other.tabs && typeof other.tabs.applyCosmetic === 'function') other.tabs.applyCosmetic();
    }
    browserWindows.broadcastAdblock();
    return { ok: true, adblock: state };
  });
}

function registerDownloads() {
  handle('downloads:status', (event) => {
    const entry = entryOf(event);
    return { ok: true, status: downloads.status(), disabled: !!(entry && entry.tor) };
  });

  handle('downloads:start', (event, payload) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false, error: 'no-window' };
    return startDownloadFor(entry, payload.quality, payload.url ? String(payload.url) : '');
  });

  handle('downloads:manager', (event) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false };
    entry.tabs.create({ url: 'gb://downloads/', activate: true });
    return { ok: true };
  });

  handle('downloads:cancel', (event, payload) => ({
    ok: true,
    result: downloads.cancel(Number(payload.jobId)),
  }));

  handle('downloads:open-folder', async () => {
    const dir = downloads.downloadsDir();
    const error = await shell.openPath(dir);
    return { ok: !error, error: error || null, dir };
  });
}

function registerVideo() {
  handle('video:float', async (event) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false, error: 'no-window' };
    const tab = entry.tabs.active();
    if (!tab) return { ok: false, reason: 'no-video' };
    return floating.openFloating(tab.webContents);
  });

  handle('video:native-pip', async (event) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false, error: 'no-window' };
    const tab = entry.tabs.active();
    if (!tab) return { ok: false, reason: 'no-video' };
    return floating.nativePictureInPicture(tab.webContents);
  });
}

function registerTor() {
  handle('tor:status', async (event, payload) => {
    const enabled = settings.get('tor.enabled') === true;
    const available = enabled ? await tor.isAvailable(!!payload.force) : false;
    return { ok: true, enabled, available, host: tor.TOR_HOST, port: tor.TOR_PORT };
  });

  handle('tor:set-enabled', async (event, payload) => {
    const enabled = !!payload.enabled;
    settings.set('tor.enabled', enabled);
    const available = enabled ? await tor.isAvailable(true) : false;
    return { ok: true, enabled, available };
  });

  handle('tor:open', async () => {
    if (settings.get('tor.enabled') !== true) {
      return {
        ok: false,
        code: 'TOR_DISABLED',
        title: i18n.t('tor.unavailableTitle'),
        message: i18n.t('tor.disabledBody'),
      };
    }
    const available = await tor.isAvailable(true);
    if (!available) {
      return {
        ok: false,
        code: 'TOR_UNAVAILABLE',
        title: i18n.t('tor.unavailableTitle'),
        message: i18n.t('tor.unavailableBody'),
      };
    }
    await browserWindows.createBrowserWindow({ tor: true });
    return { ok: true };
  });
}

function registerPlayer() {
  handle('player:close', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (win && !win.isDestroyed()) win.close();
    return { ok: true };
  });

  handle('player:theme', () => ({ ok: true, theme: themes.payload() }));
}

// Channels used by the page content script (tab-preload.js). The sender must be
// one of our own tab webContents, so a random page cannot drive them.
function registerOverlay() {
  handle('overlay:theme', (event) => {
    if (!browserWindows.entryOfWebContents(event.sender)) return { ok: false };
    const theme = themes.payload();
    return { ok: true, tokens: theme.tokens, dark: theme.dark };
  });

  handle('overlay:menu', (event) => {
    const entry = browserWindows.entryOfWebContents(event.sender);
    if (!entry) return { ok: false };
    if (entry.tor) return { ok: false, code: 'TOR_DOWNLOAD_DISABLED' };
    const source = chooseSource(entry);
    const label = i18n.t('downloads.source') + ': ' + i18n.t(source.source === 'stream' ? 'downloads.sourceStream' : 'downloads.sourcePage');
    const template = [
      { label, enabled: false },
      { type: 'separator' },
      ...QUALITY_ITEMS.map((item) => ({
        label: i18n.t(item.key),
        click: () => startDownloadFor(entry, item.quality),
      })),
    ];
    Menu.buildFromTemplate(template).popup({ window: entry.win });
    return { ok: true, source: source.source };
  });

  handle('overlay:best', (event) => {
    const entry = browserWindows.entryOfWebContents(event.sender);
    if (!entry) return { ok: false };
    return startDownloadFor(entry, 'best');
  });
}

const LICENSES = [
  { name: 'Electron', license: 'MIT' },
  { name: '@ghostery/adblocker-electron', license: 'MPL-2.0' },
  { name: 'EasyList (bundled filter list)', license: 'CC BY-SA 3.0 / GPLv3' },
  { name: 'EasyPrivacy (bundled filter list)', license: 'GPLv3 / CC BY-SA 3.0' },
  { name: 'yt-dlp (downloaded on first run, not bundled)', license: 'Unlicense' },
  { name: 'FFmpeg (downloaded on first run, not bundled)', license: 'LGPL-2.1+ / GPLv2+' },
];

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

function registerSettings() {
  handle('settings:open', (event) => {
    const entry = entryOf(event);
    settingsWindow.open(entry);
    return { ok: true };
  });

  handle('settings:load', () => settingsPayload());

  handle('settings:set', (event, payload) => {
    const key = String(payload.key || '');
    const value = payload.value;
    if (key === 'theme') themes.setActive(String(value));
    else if (key === 'mode') themes.setMode(String(value));
    else if (key === 'language') settings.setLanguage(value === 'en' ? 'en' : 'ar');
    else if (key) settings.set(key, value);

    // Tab layout and sidebar side apply to the windows that are open now, not
    // just to the next one.
    if (key.indexOf('tabs.') === 0) {
      for (const entry of browserWindows.all()) {
        browserWindows.applySidebar(entry);
        browserWindows.send(entry, 'tabs:state', entry.tabs.state());
      }
    }

    if (key.indexOf('transparency.') === 0) {
      // Chrome transparency is a token change; the page dim is a CSS rule on
      // every live tab; the window itself needs a restart, which the UI says.
      const themePayload = browserWindows.broadcastTheme();
      floating.broadcastTheme(themePayload);
      settingsWindow.broadcastTheme(themePayload);
      for (const entry of browserWindows.all()) {
        if (entry.tabs && typeof entry.tabs.applyPageDim === 'function') entry.tabs.applyPageDim();
      }
    }
    if (key === 'theme' || key === 'mode' || key === 'wallpaperPath') {
      const themePayload = browserWindows.broadcastTheme();
      floating.broadcastTheme(themePayload);
      settingsWindow.broadcastTheme(themePayload);
    }
    if (key === 'language') {
      const langPayload = browserWindows.broadcastLanguage();
      settingsWindow.broadcastLanguage(langPayload);
    }
    return { ok: true, settings: settings.all(), theme: themes.payload() };
  });

  handle('settings:set-site', (event, payload) => {
    const state = adblock.setOverride(String(payload.origin || ''), String(payload.key || ''), payload.value);
    browserWindows.broadcastAdblock();
    return { ok: true, site: state };
  });

  handle('settings:clear-site', (event, payload) => {
    const state = adblock.clearOverride(String(payload.origin || ''));
    browserWindows.broadcastAdblock();
    return { ok: true, site: state };
  });
}

function registerTools() {
  handle('settings:pick-wallpaper', async () => {
    const win = settingsWindow.current();
    const result = await dialog.showOpenDialog(win || undefined, {
      title: i18n.t('settings.pickWallpaper'),
      properties: ['openFile'],
      filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'avif'] }],
    });
    if (result.canceled || !result.filePaths.length) return { ok: false, canceled: true };
    settings.set('wallpaperPath', result.filePaths[0]);
    const themePayload = browserWindows.broadcastTheme();
    settingsWindow.broadcastTheme(themePayload);
    return { ok: true, path: result.filePaths[0], settings: settings.all() };
  });

  handle('settings:clear-wallpaper', () => {
    settings.set('wallpaperPath', '');
    const themePayload = browserWindows.broadcastTheme();
    settingsWindow.broadcastTheme(themePayload);
    return { ok: true, settings: settings.all() };
  });

  handle('settings:pick-download-folder', async () => {
    const win = settingsWindow.current();
    const result = await dialog.showOpenDialog(win || undefined, {
      title: i18n.t('settings.pickDownloadFolder'),
      properties: ['openDirectory', 'createDirectory'],
    });
    if (result.canceled || !result.filePaths.length) return { ok: false, canceled: true };
    settings.set('downloads.dir', result.filePaths[0]);
    return { ok: true, dir: result.filePaths[0], settings: settings.all() };
  });

  handle('settings:clear-data', async (event, payload) => {
    const result = await clearBrowsingData({
      cookies: !!payload.cookies,
      cache: !!payload.cache,
      siteSettings: !!payload.siteSettings,
      downloadsList: !!payload.downloadsList,
      range: payload.range,
    });
    return { ok: true, result, settings: settings.all(), downloads: downloads.history() };
  });

  handle('settings:download-list', () => ({ ok: true, downloads: downloads.history() }));

  handle('settings:download-open', async (event, payload) => {
    const error = await shell.openPath(String(payload.path || ''));
    return { ok: !error, error: error || null };
  });

  handle('settings:download-show', (event, payload) => {
    shell.showItemInFolder(String(payload.path || ''));
    return { ok: true };
  });

  handle('settings:download-remove', (event, payload) => {
    const list = downloads.removeHistory(String(payload.path || ''));
    return { ok: true, downloads: list };
  });

  handle('settings:open-folder', async (event, payload) => {
    const target = String(payload.path || downloads.downloadsDir());
    const error = await shell.openPath(target);
    return { ok: !error, error: error || null };
  });

  handle('settings:reset', () => {
    settings.reset();
    themes.applyThemeSource();
    const themePayload = browserWindows.broadcastTheme();
    floating.broadcastTheme(themePayload);
    settingsWindow.broadcastTheme(themePayload);
    const langPayload = browserWindows.broadcastLanguage();
    settingsWindow.broadcastLanguage(langPayload);
    return settingsPayload();
  });

  handle('settings:close', () => {
    settingsWindow.close();
    return { ok: true };
  });

  handle('voicenote:status', () => ({ ok: true, status: voiceNote.status() }));

  handle('voicenote:pick', async () => {
    const win = settingsWindow.current();
    const result = await dialog.showOpenDialog(win || undefined, {
      title: i18n.t('voiceNote.pick'),
      properties: ['openFile'],
      filters: [{ name: 'Audio', extensions: ['mp3', 'wav', 'm4a', 'aac', 'ogg', 'oga', 'opus', 'flac', 'webm', 'mp4'] }],
    });
    if (result.canceled || !result.filePaths.length) return { ok: false, canceled: true };
    return { ok: true, path: result.filePaths[0] };
  });

  handle('voicenote:convert', (event, payload) => {
    const sender = settingsWindow.current();
    const emit = (data) => {
      if (!sender || sender.isDestroyed()) return;
      try {
        sender.webContents.send('voicenote:event', data);
      } catch (err) {
        /* window closed */
      }
    };
    return voiceNote.convert(String(payload.input || ''), emit);
  });

  handle('voicenote:cancel', (event, payload) => ({ ok: true, result: voiceNote.cancel(Number(payload.jobId)) }));

  ipcMain.on('tab:config', (event) => {
    try {
      const entry = browserWindows.entryOfWebContents(event.sender);
      const themePayload = themes.payload();
      if (!entry) {
        event.returnValue = { tokens: themePayload.tokens, fingerprinting: false, httpsOnly: false };
        return;
      }
      let host = '';
      for (const tab of entry.tabs.tabs.values()) {
        if (tab.webContents === event.sender) host = tab.host;
      }
      const shields = adblock.shieldsFor(host);
      event.returnValue = {
        tokens: themePayload.tokens,
        fingerprinting: shields.fingerprinting,
        httpsOnly: shields.httpsOnly,
      };
    } catch (err) {
      event.returnValue = { tokens: {}, fingerprinting: false, httpsOnly: false };
    }
  });

  ipcMain.on('overlay:audio', (event, payload) => {
    try {
      const entry = browserWindows.entryOfWebContents(event.sender);
      if (!entry || !payload || typeof payload.src !== 'string') return;
      if (!/^https?:/i.test(payload.src)) return;
      media.recordManual(event.sender.id, payload.src, 'audio');
    } catch (err) {
      /* ignore */
    }
  });

  handle('shield:menu', (event) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false };
    const tab = entry.tabs.active();
    const host = tab ? tab.host : '';
    const state = adblock.stateFor(host);
    const origin = state.origin || (host ? 'https://' + host : '');
    const toggle = (key, labelKey) => ({
      label: i18n.t(labelKey),
      type: 'checkbox',
      checked: !!state.effective[key],
      enabled: !!origin,
      click: () => {
        adblock.setOverride(origin, key, !state.effective[key]);
        for (const other of browserWindows.all()) {
          if (other.tabs && typeof other.tabs.applyCosmetic === 'function') other.tabs.applyCosmetic();
        }
        entry.tabs.nav('reload');
        browserWindows.broadcastAdblock();
      },
    });
    const template = [
      { label: i18n.t('shield.blockedCount', { n: state.blocked.total }), enabled: false },
      { type: 'separator' },
      {
        label: i18n.t('shields.showBlocked'),
        click: () => {
          const host = activeHost(entry) || '';
          const tab = entry.tabs.active();
          const tabId = tab && tab.webContents ? tab.webContents.id : '';
          entry.tabs.create({ url: 'gb://shields/?site=' + encodeURIComponent(host) + '&tab=' + encodeURIComponent(String(tabId)), activate: true });
        },
      },
      { type: 'separator' },
      toggle('ads', 'shields.ads'),
      toggle('trackers', 'shields.trackers'),
      toggle('thirdPartyCookies', 'shields.thirdPartyCookies'),
      toggle('fingerprinting', 'shields.fingerprinting'),
      toggle('httpsOnly', 'shields.httpsOnly'),
      { type: 'separator' },
      {
        label: i18n.t('shield.resetSite'),
        enabled: !!state.override,
        click: () => {
          adblock.clearOverride(origin);
          entry.tabs.nav('reload');
          browserWindows.broadcastAdblock();
        },
      },
      { label: i18n.t('settings.open'), click: () => settingsWindow.open(entry) },
    ];
    Menu.buildFromTemplate(template).popup({ window: entry.win });
    return { ok: true };
  });
}

// Image saving: the toolbar button opens the picker, the page context menu can
// save everything at once. Everything reads the DOM the page already loaded.
function registerImages() {
  handle('images:pick', (event) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false, code: 'NO_WINDOW' };
    const tab = entry.tabs.active();
    if (!tab) return { ok: false, code: 'NO_TAB' };
    pickerWindow.open(entry);
    return { ok: true };
  });

  handle('images:save-all', async (event) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false, code: 'NO_WINDOW' };
    const tab = entry.tabs.active();
    if (!tab) return { ok: false, code: 'NO_TAB' };
    if (entry.tor) return { ok: false, code: 'TOR_DOWNLOAD_DISABLED', message: i18n.t('tor.downloadsDisabled') };
    const result = await imageSaver.save(entry, tab.webContents, {});
    return result;
  });

  handle('images:cancel', (event) => {
    const entry = entryOf(event);
    const tab = entry ? entry.tabs.active() : null;
    if (!tab) return { ok: false };
    return imageSaver.cancel(tab.webContents.id);
  });

  handle('images:state', (event) => {
    const entry = entryOf(event);
    const tab = entry ? entry.tabs.active() : null;
    if (!tab) return { ok: false };
    return { ok: true, state: imageSaver.stateFor(tab.webContents.id) };
  });

  handle('picker:load', async () => {
    const opener = pickerWindow.context();
    const entry = opener.windowId != null ? browserWindows.windows.get(opener.windowId) : null;
    if (!entry) return { ok: false, code: 'NO_WINDOW' };
    const tab = entry.tabs.active();
    if (!tab) return { ok: false, code: 'NO_TAB' };
    const collected = await imageSaver.collect(tab.webContents);
    const lang = i18n.current();
    const allOptions = settings.get('images.picker') || {};
    return {
      ok: true,
      images: collected.images || [],
      skipped: collected.skipped || {},
      host: tab.host,
      folder: imageSaver.baseDir(),
      options: allOptions[tab.host] || {},
      theme: themes.payload(),
      lang,
      dir: lang === 'ar' ? 'rtl' : 'ltr',
      strings: i18n.stringsFor(lang),
    };
  });

  handle('picker:save', (event, payload) => {
    const opener = pickerWindow.context();
    const entry = opener.windowId != null ? browserWindows.windows.get(opener.windowId) : null;
    if (!entry) return { ok: false, code: 'NO_WINDOW' };
    const tab = entry.tabs.active();
    if (!tab) return { ok: false, code: 'NO_TAB' };
    if (entry.tor) return { ok: false, code: 'TOR_DOWNLOAD_DISABLED', message: i18n.t('tor.downloadsDisabled') };
    const urls = Array.isArray(payload.urls) ? payload.urls : [];
    return imageSaver.saveSelection(entry, tab.webContents, urls);
  });

  handle('picker:open-image', (event, payload) => {
    const opener = pickerWindow.context();
    const entry = opener.windowId != null ? browserWindows.windows.get(opener.windowId) : null;
    if (!entry) return { ok: false };
    const url = String(payload.url || '');
    if (!/^https?:/i.test(url)) return { ok: false };
    entry.tabs.create({ url });
    return { ok: true };
  });

  handle('picker:remember', (event, payload) => {
    const host = String(payload.host || '');
    if (!host) return { ok: false };
    const all = Object.assign({}, settings.get('images.picker') || {});
    all[host] = {
      minWidth: Number(payload.minWidth) || 0,
      minHeight: Number(payload.minHeight) || 0,
      sort: String(payload.sort || 'none'),
    };
    settings.set('images.picker', all);
    return { ok: true };
  });

  handle('picker:close', () => {
    pickerWindow.close();
    return { ok: true };
  });
}
