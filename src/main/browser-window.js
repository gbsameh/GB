'use strict';

// Creates browser windows: the frameless window that hosts the chrome UI and
// the tab views, plus the wiring between the two.

const { BrowserWindow, session } = require('electron');
const path = require('path');

const config = require('./config');
const i18n = require('./i18n');
const themes = require('./themes');
const settings = require('./settings');
const adblock = require('./adblock');
const apps = require('./apps');
const tor = require('./tor');
const media = require('./media-sniffer');
const notifications = require('./notifications');
const downloads = require('./downloads');
const { TabManager } = require('./tabs');
const debug = require('./debug');
const { actionFor } = require('./shortcuts');
const contextMenu = require('./context-menu');
const autoMinimize = require('./auto-minimize');

const windows = new Map(); // window id -> entry
let privateCounter = 0;

// A collapsed sidebar keeps a thin rail, so there is always a way back to it.
const SIDEBAR_RAIL = 44;

function sidebarSide() {
  const stored = settings.get('tabs.sidebarSide');
  if (stored === 'left' || stored === 'right') return stored;
  // Auto: right in Arabic, left in English, so the panel is on the reading edge.
  return i18n.current() === 'ar' ? 'right' : 'left';
}

function sidebarWidthFor(entry) {
  const layout = settings.get('tabs.layout');
  if (layout === 'strip') return 0;
  if (entry && entry.sidebarCollapsed) return SIDEBAR_RAIL;
  const stored = Number(settings.get('tabs.sidebarWidth'));
  return Number.isFinite(stored) && stored >= 200 ? stored : 260;
}

function applySidebar(entry) {
  if (!entry || !entry.tabs) return { width: 0, side: sidebarSide(), collapsed: false };
  const side = sidebarSide();
  const width = sidebarWidthFor(entry);
  entry.tabs.setSidebar({ width, side });
  return { width, side, collapsed: !!entry.sidebarCollapsed, rail: width > 0 && width <= SIDEBAR_RAIL };
}

const ALLOWED_PERMISSIONS = new Set(['fullscreen', 'clipboard-sanitized-write', 'pointerLock', 'keyboardLock']);

function homeUrl(incognito, isTor) {
  if (isTor) return config.HOME_URL + '?tor=1';
  return incognito ? config.HOME_URL + '?private=1' : config.HOME_URL;
}

// A partition without the "persist:" prefix lives in memory only: no cookies,
// no cache and no storage are written to disk.
function createPrivateSession() {
  privateCounter += 1;
  const partition = 'gb-private-' + Date.now() + '-' + privateCounter;
  return session.fromPartition(partition, { cache: false });
}

function prepareSession(ses, options = {}) {
  if (options.tor) return; // the Tor session installs its own guards
  ses.setPermissionRequestHandler((contents, permission, callback, details) => {
    if (permission === 'notifications') {
      // An app window can be told not to notify at all, whatever the site is.
      if (!apps.notificationsAllowedFor(contents)) {
        callback(false);
        return;
      }
      // A site asks once. The answer is remembered per site, so a site that was
      // allowed keeps working and a site that was blocked stays blocked.
      const origin = (details && details.requestingUrl) || (contents && contents.getURL ? contents.getURL() : '');
      const entry = entryOfWebContents(contents);
      notifications.requestPermission(origin, (allowed) => callback(allowed), (channel, payload) => {
        send(entry, channel, payload);
      });
      return;
    }
    callback(ALLOWED_PERMISSIONS.has(permission));
  });
  ses.setPermissionCheckHandler((contents, permission, requestingOrigin) => {
    if (permission === 'notifications') {
      if (!apps.notificationsAllowedFor(contents)) return false;
      return notifications.allowed(requestingOrigin || (contents && contents.getURL ? contents.getURL() : ''));
    }
    return ALLOWED_PERMISSIONS.has(permission);
  });
  adblock.attach(ses);
  media.attach(ses);
  downloads.attachSession(ses);
}

function send(entry, channel, payload) {
  if (!entry || !entry.win || entry.win.isDestroyed()) return;
  try {
    entry.win.webContents.send(channel, payload);
  } catch (err) {
    /* the renderer may be gone */
  }
}

function entryOfWindow(win) {
  return win ? windows.get(win.id) || null : null;
}

function entryOfWebContents(webContents) {
  if (!webContents) return null;
  for (const entry of windows.values()) {
    if (entry.win.isDestroyed()) continue;
    for (const tab of entry.tabs.tabs.values()) {
      if (tab.webContents === webContents) return entry;
    }
  }
  return null;
}

function tabOfWebContents(webContents) {
  if (!webContents) return null;
  for (const entry of windows.values()) {
    if (entry.win.isDestroyed()) continue;
    for (const tab of entry.tabs.tabs.values()) {
      if (tab.webContents === webContents) return tab;
    }
  }
  return null;
}

function firstWindow() {
  for (const entry of windows.values()) {
    if (!entry.win.isDestroyed()) return entry;
  }
  return null;
}

function windowCount() {
  let count = 0;
  for (const entry of windows.values()) if (!entry.win.isDestroyed()) count += 1;
  return count;
}

function handleShortcut(entry, action) {
  const tabs = entry.tabs;
  switch (action) {
    case 'new-tab':
      tabs.create();
      break;
    case 'new-window':
      // Same layout and settings, its own sidebar state, and a private session
      // only when it is opened as a private window.
      createBrowserWindow({ incognito: !!entry.incognito });
      break;
    case 'reopen-tab':
      tabs.reopenClosed();
      break;
    case 'find':
      send(entry, 'find:open');
      break;
    case 'mute-tab': {
      const tab = entry.tabs.active();
      const contents = tab ? entry.tabs.contentsOf(tab.id) : null;
      if (contents) {
        require('./audio').toggleMuted(contents);
        send(entry, 'audio:changed');
      }
      break;
    }
    case 'audio-mixer':
      send(entry, 'audio:open');
      break;
    case 'close-tab':
      tabs.closeActive();
      break;
    case 'zoom-in':
      tabs.zoom(0.5);
      break;
    case 'zoom-out':
      tabs.zoom(-0.5);
      break;
    case 'zoom-reset':
      tabs.zoom(0);
      break;
    case 'split-toggle':
      tabs.toggleSplit();
      break;
    case 'open-file':
      send(entry, 'share:open-file');
      break;
    case 'print': {
      const tab = tabs.active();
      if (tab && tab.webContents && !tab.webContents.isDestroyed()) tab.webContents.print({}, () => {});
      break;
    }
    case 'save-pdf':
      send(entry, 'share:save-pdf');
      break;
    case 'screenshot':
      require('./screenshot').start(entry, 'visible');
      break;
    case 'lock-now':
      require('./lock-window').lockNow();
      break;
    case 'new-private':
      createBrowserWindow({ incognito: true });
      break;
    case 'focus-address':
      send(entry, 'ui:focus-address');
      break;
    case 'reload':
    case 'reload-hard':
    case 'back':
    case 'forward':
    case 'stop':
      tabs.nav(action);
      break;
    case 'next-tab':
      tabs.cycle(1);
      break;
    case 'prev-tab':
      tabs.cycle(-1);
      break;
    case 'devtools': {
      const tab = tabs.active();
      if (tab && !tab.webContents.isDestroyed()) {
        if (tab.webContents.isDevToolsOpened()) tab.webContents.closeDevTools();
        else tab.webContents.openDevTools({ mode: 'detach' });
      }
      break;
    }
    default:
      break;
  }
}

function paint(entry, themePayload) {
  const background = (themePayload && themePayload.tokens && themePayload.tokens['--bg']) || '#0F1218';
  const glass = !!(themePayload && themePayload.transparency && themePayload.transparency.window);
  try {
    entry.win.setBackgroundColor(glass ? '#00000000' : background);
  } catch (err) {
    /* ignore */
  }
  for (const tab of entry.tabs.tabs.values()) {
    try {
      tab.view.setBackgroundColor(background);
    } catch (err) {
      /* ignore */
    }
    const url = tab.url || '';
    if (url.startsWith('gb://start')) {
      tab.webContents
        .executeJavaScript('window.gbApplyTheme && window.gbApplyTheme()', true)
        .catch(() => {});
    }
  }
}

async function createBrowserWindow(options = {}) {
  const incognito = !!options.incognito;
  const isTor = !!options.tor;
  let ses;
  if (isTor) {
    // setProxy has to finish before the first request, so this path waits.
    ses = await tor.createTorSession();
  } else {
    ses = incognito ? createPrivateSession() : session.defaultSession;
  }
  prepareSession(ses, { tor: isTor });

  const themePayload = themes.payload();
  const transparency = themePayload.transparency || {};
  // A see-through window has to be created this way; it cannot be switched on
  // afterwards, which is why the setting asks for a restart.
  const glass = transparency.window === true;

  const win = new BrowserWindow({
    icon: path.join(__dirname, '..', '..', 'assets', 'icon.png'),
    width: 1280,
    height: 840,
    minWidth: 720,
    minHeight: 480,
    frame: false,
    show: false,
    transparent: glass,
    backgroundColor: glass ? '#00000000' : themePayload.tokens['--bg'] || '#0F1218',
    title: config.APP_NAME,
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      webviewTag: false,
      navigateOnDragDrop: false,
    },
  });

  win.setMenuBarVisibility(false);

  // Windows 11 can blur what is behind the window; Windows 10 cannot, and the
  // settings row says so rather than pretending.
  if (glass) {
    const t = require('./transparency');
    const mat = t.material();
    if (mat !== 'none') {
      try {
        win.setBackgroundMaterial(mat);
      } catch (err) {
        console.error('[transparency] background material unavailable', err && err.message);
      }
    }
  }

  const sleepMinutes = Number(settings.get('tabs.sleepMinutes')) || 0;
  const sleepMs = process.env.GB_SLEEP_MS ? Number(process.env.GB_SLEEP_MS) : sleepMinutes * 60000;
  const tabs = new TabManager(win, { session: ses, incognito, tor: isTor, sleepMs });
  const entry = {
    win,
    tabs,
    session: ses,
    incognito,
    tor: isTor,
    id: win.id,
    findOpen: false,
    // Per window, as asked: collapsing the sidebar here does not collapse it in
    // another window.
    sidebarCollapsed: false,
  };
  windows.set(win.id, entry);

  tabs.on('changed', () => send(entry, 'tabs:state', tabs.state()));
  tabs.on('load-error', (tab, error) => {
    send(entry, 'app:notice', {
      kind: 'load-error',
      description: error && error.description,
      code: error && error.code,
      url: error && error.url,
    });
  });
  tabs.on('empty', () => {
    if (!win.isDestroyed()) win.close();
  });
  tabs.on('shortcut', (action) => handleShortcut(entry, action));

  // Auto-minimize when idle: this window's own activity clock, and its media
  // paused and resumed around a minimize that we caused.
  autoMinimize.attachWindow(entry);

  tabs.on('page-context-menu', (tab, params) => {
    if (!tab || win.isDestroyed()) return;
    try {
      contextMenu.showForPage(entry, tab, params);
    } catch (err) {
      console.error('[context-menu] could not open the page menu', err && err.message);
    }
  });

  tabs.on('found-in-page', (tab, result) => {
    if (!tab || tab.id !== tabs.activeId) return;
    send(entry, 'find:result', {
      matches: Number(result.matches) || 0,
      active: Number(result.activeMatchOrdinal) || 0,
      final: result.finalUpdate !== false,
    });
  });

  // Right-click inside the chrome itself: the address bar and any other field
  // there get the same edit block a page field gets.
  win.webContents.on('context-menu', (event, params) => {
    if (win.isDestroyed()) return;
    try {
      contextMenu.showForChrome(entry, params || {});
    } catch (err) {
      console.error('[context-menu] could not open the chrome menu', err && err.message);
    }
  });

  win.webContents.on('before-input-event', (event, input) => {
    const action = actionFor(input);
    if (!action) return;
    // Escape closes the find bar in the renderer; it must not also stop a load.
    if (action === 'stop' && entry.findOpen) return;
    event.preventDefault();
    handleShortcut(entry, action);
  });

  const reportWindowState = () => send(entry, 'window:state', { maximized: win.isMaximized() });
  win.on('maximize', reportWindowState);
  win.on('unmaximize', reportWindowState);

  win.on('closed', () => {
    windows.delete(win.id);
    if (incognito) {
      // Belt and braces: the session was memory-only, and we wipe it anyway.
      try {
        ses.clearStorageData().catch(() => {});
        ses.clearCache().catch(() => {});
      } catch (err) {
        /* ignore */
      }
    }
  });

  debug.attach(win.webContents, 'chrome');
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  win.once('ready-to-show', () => {
    if (!win.isDestroyed()) win.show();
  });

  tabs.create({ url: options.url || homeUrl(incognito, isTor) });
  applySidebar(entry);

  return entry;
}

function broadcast(channel, payload) {
  for (const entry of windows.values()) {
    if (entry.win.isDestroyed()) continue;
    send(entry, channel, payload);
  }
}

// Every page, whatever it is: used for the few settings the tab preload needs
// while a page is already open (the notification route, for one).
function broadcastToPages(channel, payload) {
  for (const entry of windows.values()) {
    if (entry.win.isDestroyed()) continue;
    for (const tab of entry.tabs.tabs.values()) {
      const wc = tab.webContents;
      if (!wc || wc.isDestroyed() || tab.sleeping) continue;
      try {
        wc.send(channel, payload);
      } catch (err) {
        /* the tab is going away */
      }
    }
  }
}

// Some channels belong to pages, not to the chrome: internal pages such as
// gb://downloads/ live in a tab, so they need their own delivery.
function broadcastToTabs(channel, payload) {
  for (const entry of windows.values()) {
    if (entry.win.isDestroyed()) continue;
    for (const tab of entry.tabs.tabs.values()) {
      const wc = tab.webContents;
      if (!wc || wc.isDestroyed() || tab.sleeping) continue;
      const url = String(tab.url || '');
      if (!url.startsWith('gb://')) continue;
      try {
        wc.send(channel, payload);
      } catch (err) {
        /* the page may be gone */
      }
    }
  }
}

function broadcastTheme() {
  const payload = themes.payload();
  for (const entry of windows.values()) {
    if (entry.win.isDestroyed()) continue;
    send(entry, 'app:theme', payload);
    paint(entry, payload);
  }
  return payload;
}

function broadcastLanguage() {
  const lang = i18n.current();
  const payload = { lang, dir: lang === 'ar' ? 'rtl' : 'ltr', strings: i18n.stringsFor(lang) };
  for (const entry of windows.values()) {
    if (entry.win.isDestroyed()) continue;
    send(entry, 'app:language', payload);
    for (const tab of entry.tabs.tabs.values()) {
      const url = tab.url || '';
      if (url.startsWith('gb://start')) {
        tab.webContents
          .executeJavaScript('window.gbApplyLanguage && window.gbApplyLanguage()', true)
          .catch(() => {});
      }
    }
  }
  return payload;
}

function broadcastAdblock() {
  for (const entry of windows.values()) {
    if (entry.win.isDestroyed()) continue;
    send(entry, 'tabs:state', entry.tabs.state());
  }
}

function sendToWindowOfWebContents(webContentsId, channel, payload) {
  const entry = entryOfWebContentsByWebContentsId(webContentsId);
  if (!entry) return false;
  send(entry, channel, payload);
  return true;
}

function entryOfWebContentsByWebContentsId(id) {
  for (const entry of windows.values()) {
    if (entry.win.isDestroyed()) continue;
    if (entry.win.webContents && entry.win.webContents.id === id) return entry;
    for (const tab of entry.tabs.tabs.values()) {
      if (tab.webContents && tab.webContents.id === id) return entry;
    }
  }
  return null;
}

// Clicking an alert brings its tab forward: the alert knows the tab's web
// contents id and nothing else.
notifications.setActivator((id) => {
  const entry = entryOfWebContentsByWebContentsId(id);
  if (!entry || !entry.win || entry.win.isDestroyed()) return false;
  if (entry.win.isMinimized()) entry.win.restore();
  entry.win.show();
  entry.win.focus();
  return true;
});

module.exports = {
  windows,
  all: () => Array.from(windows.values()),
  createBrowserWindow,
  broadcast,
  broadcastToTabs,
  broadcastToPages,
  broadcastTheme,
  broadcastLanguage,
  broadcastAdblock,
  send,
  sendToWindowOfWebContents,
  entryOfWindow,
  entryOfWebContents,
  tabOfWebContents,
  applySidebar,
  sidebarSide,
  SIDEBAR_RAIL,
  firstWindow,
  windowCount,
};
