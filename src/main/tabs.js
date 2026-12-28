'use strict';

// One WebContentsView per tab, owned by one window.
//
// The chrome (tab strip + toolbar) is the window's own webContents and is
// drawn at the top. Every tab is a child view of the window's content view,
// positioned under the chrome. Only the active tab is attached.

const { WebContentsView } = require('electron');
const { EventEmitter } = require('events');
const path = require('path');

const config = require('./config');
const adblock = require('./adblock');
const store = require('./store');
const media = require('./media-sniffer');
const debug = require('./debug');
const { resolveInput, hostnameOf } = require('./urls');
const { actionFor } = require('./shortcuts');

let nextTabId = 1;

// HTTPS-only mode: upgrade a plain http navigation when the site (or the
// global default) asks for it.
function upgradeToHttps(url) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:') return url;
    if (adblock.shieldsFor(parsed.hostname).httpsOnly) {
      parsed.protocol = 'https:';
      return parsed.toString();
    }
  } catch (err) {
    /* not a URL we can parse; leave it alone */
  }
  return url;
}



class TabManager extends EventEmitter {
  constructor(win, options = {}) {
    super();
    this.win = win;
    this.session = options.session;
    this.incognito = !!options.incognito;
    this.tor = !!options.tor;
    this.sleepMs = Number(options.sleepMs) || 0;
    this.sleepTimer = null;
    this.chromeHeight = options.chromeHeight || config.DEFAULT_CHROME_HEIGHT;
    this.tabs = new Map();
    this.order = [];
    this.activeId = null;
    this.disposed = false;
    this.videoFullscreen = false;
    this.savedChromeHeight = this.chromeHeight;
    // Most recently closed last; Ctrl+Shift+T walks back through it.
    this.closedStack = [];
    // The sidebar takes its width out of the page area, on one side. Zero means
    // it is not shown at all.
    this.sidebarWidth = 0;
    this.sidebarSide = 'left';

    if (typeof this.initSplit === 'function') this.initSplit();
    if (typeof this.initPanel === 'function') this.initPanel();

    this.boundLayout = () => this.layout();
    for (const name of ['resize', 'maximize', 'unmaximize', 'restore', 'enter-full-screen', 'leave-full-screen']) {
      win.on(name, this.boundLayout);
    }
    win.on('closed', () => this.dispose());
  }

  emitChange() {
    if (this.disposed) return;
    this.emit('changed');
  }

  create(options = {}) {
    if (this.disposed) return null;
    const startUrl = options.url || config.HOME_URL;
    const id = nextTabId++;
    const webPreferences = {
      session: this.session,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false,
      spellcheck: true,
      // Chromium's own PDF viewer (pdfium) is the PDF reader: scroll, zoom,
      // text selection and search come with it, and nothing is fetched from
      // anywhere to show a file.
      plugins: true,
      backgroundThrottling: false,
      autoplayPolicy: 'no-user-gesture-required',
      safeDialogs: true,
      navigateOnDragDrop: false,
    };
    if (!this.tor) {
      // The per-video download button lives in this preload.
      webPreferences.preload = path.join(__dirname, '..', 'preload', 'tab-preload.js');
    }
    const view = new WebContentsView({ webPreferences });
    try {
      view.setBackgroundColor('#0F1218');
    } catch (err) {
      /* older builds may not support it; harmless */
    }
    // Fingerprint hardening: keep WebRTC from exposing a local address.
    try {
      const site = hostnameOf(startUrl);
      if (adblock.shieldsFor(site).fingerprinting) {
        view.webContents.setWebRTCIPHandlingPolicy('default_public_interface_only');
      }
    } catch (err) {
      /* not fatal */
    }

    if (this.tor) {
      try {
        view.webContents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
      } catch (err) {
        /* not fatal */
      }
    }

    const tab = {
      id,
      view,
      webContents: view.webContents,
      title: '',
      url: startUrl,
      host: hostnameOf(startUrl),
      loading: true,
      progress: 0,
      failed: false,
      phase: 'preparing',
      favicon: null,
      error: null,
      // Filled in by the page's own preload: how many voices the machine has,
      // and whether it is reading aloud right now.
      speechVoices: 0,
      speaking: false,
    };

    this.tabs.set(id, tab);
    this.order.push(id);
    this.wire(tab);
    adblock.setSite(tab.webContents.id, startUrl);

    if (options.activate !== false) {
      this.activate(id);
    } else {
      this.layout();
    }

    this.load(tab, startUrl);
    this.emitChange();
    return tab;
  }

  load(tab, url) {
    if (!tab || !url) return;
    url = upgradeToHttps(url);
    // Focus mode: a blocked site never loads, and the tab is sent to GB's own
    // page that explains it.
    try {
      const focus = require('./focus');
      const decision = focus.decide(url);
      if (decision.blocked) {
        url =
          'gb://focus/?url=' +
          encodeURIComponent(url) +
          '&site=' +
          encodeURIComponent(decision.site) +
          '&until=' +
          encodeURIComponent(String(decision.until));
      }
    } catch (err) {
      /* focus mode must never break navigation */
    }
    // A .docx or .xlsx on disk opens in GB's own viewer instead of being
    // handed to Chromium, which would download it.
    const office = require('./office');
    if (/^file:/i.test(url) && office.isOfficeFile(url)) {
      let filePath = url;
      try {
        filePath = decodeURIComponent(new URL(url).pathname);
      } catch (err) {
        filePath = url.replace(/^file:\/\//i, '');
      }
      if (/^\/[A-Za-z]:/.test(filePath)) filePath = filePath.slice(1);
      url = 'gb://office/?file=' + encodeURIComponent(filePath);
    }
    tab.error = null;
    tab.loading = true;
    tab.progress = 0;
    tab.failed = false;
    tab.phase = 'preparing';
    tab.url = url;
    tab.host = hostnameOf(url);
    adblock.setSite(tab.webContents.id, url);
    const promise = tab.webContents.loadURL(url);
    if (promise && typeof promise.catch === 'function') {
      promise.catch((err) => {
        // did-fail-load carries the user-facing detail; this only stops an
        // unhandled rejection when a load is aborted.
        console.warn('[tabs] load rejected:', (err && err.message) || err);
      });
    }
  }

  // History is for normal sessions only: never incognito, never the Tor window.
  recordVisit(tab) {
    if (!tab || this.incognito || this.tor) return;
    const url = String(tab.url || '');
    if (!/^https?:|^file:/i.test(url)) return;
    try {
      store.historyAdd({ url, title: tab.title || '' });
    } catch (err) {
      /* history must never get in the way of a page load */
    }
  }

  wire(tab) {
    const wc = tab.webContents;

    debug.attach(wc, 'tab');

    wc.on('page-title-updated', (event, title) => {
      tab.title = String(title || '');
      this.emitChange();
    });

    // The loading line is drawn from these, not from a timer: every step is an
    // event the page actually reached.
    const step = (value) => {
      if (!tab.loading) return;
      if (value > (tab.progress || 0)) tab.progress = value;
      this.emitChange();
    };

    // A page can be up and usable while a subresource still hangs, and then
    // neither the page's load event nor did-stop-loading ever comes. The mark
    // gets a bounded life after the document is ready, so it can never outlive
    // the page it is covering.
    let settleTimer = 0;
    const clearSettle = () => {
      if (settleTimer) {
        clearTimeout(settleTimer);
        settleTimer = 0;
      }
    };

    // What the page itself shows while it loads: the same events, said in
    // words, so "preparing", "connecting" and "loading" never look alike.
    const tell = (phase) => {
      tab.phase = phase;
      try {
        if (!wc.isDestroyed()) wc.send('tab:phase', { phase });
      } catch (err) {
        /* the page went away */
      }
    };

    wc.on('did-start-loading', () => {
      tab.loading = true;
      tab.failed = false;
      tab.progress = 0.08;
      clearSettle();
      tell('preparing');
      this.emitChange();
    });

    wc.on('did-start-navigation', (event, url, isInPlace, isMainFrame) => {
      if (isMainFrame) tell('connecting');
    });

    wc.on('dom-ready', () => {
      tell('loading');
      step(0.55);
      clearSettle();
      settleTimer = setTimeout(() => {
        settleTimer = 0;
        if (!tab.failed) tell('done');
      }, 2000);
    });

    wc.on('did-frame-finish-load', (event, isMainFrame) => {
      if (isMainFrame) step(0.85);
    });

    // The end of a load, said out loud. did-stop-loading is the one that always
    // comes: a page can finish with a subresource still hanging, so the page's
    // own load event is not enough to put the loading mark away.
    wc.on('did-finish-load', () => {
      clearSettle();
      if (!tab.failed) tell('done');
    });

    wc.on('did-stop-loading', () => {
      clearSettle();
      tab.loading = false;
      if (!tab.failed) {
        tab.progress = 1;
        tell('done');
      }
      this.recordVisit(tab);
      this.emitChange();
    });

    wc.on('did-navigate', (event, url) => {
      tab.url = url;
      tab.host = hostnameOf(url);
      adblock.setSite(wc.id, url);
      this.recordVisit(tab);
      this.emitChange();
    });

    wc.on('did-navigate-in-page', (event, url, isMainFrame) => {
      if (!isMainFrame) return;
      tab.url = url;
      tab.host = hostnameOf(url);
      adblock.setSite(wc.id, url);
      this.emitChange();
    });

    wc.on('page-favicon-updated', (event, favicons) => {
      tab.favicon = Array.isArray(favicons) && favicons.length ? favicons[0] : null;
      this.emitChange();
    });

    wc.on('did-fail-load', (event, errorCode, errorDescription, validatedURL, isMainFrame) => {
      if (!isMainFrame) return;
      if (errorCode === -3) return; // ERR_ABORTED: the user navigated away
      clearSettle();
      tab.error = { code: errorCode, description: String(errorDescription || ''), url: validatedURL || tab.url };
      tab.loading = false;
      // The line stops where it got to and stays broken there.
      tab.failed = true;
      tab.phase = 'failed';
      try {
        if (!wc.isDestroyed()) wc.send('tab:phase', { phase: 'failed' });
      } catch (err) {
        /* the page went away */
      }
      this.emit('load-error', tab, tab.error);
      this.emitChange();
    });

    wc.on('render-process-gone', (event, details) => {
      tab.error = { code: -1, description: 'render-process-gone: ' + (details && details.reason), url: tab.url };
      tab.loading = false;
      this.emit('load-error', tab, tab.error);
      this.emitChange();
    });

    wc.on('will-navigate', (event, ...rest) => {
      const details = rest[0];
      const target = typeof details === 'string' ? details : details && details.url;
      if (!target) return;
      const upgraded = upgradeToHttps(target);
      if (upgraded !== target) {
        event.preventDefault();
        this.load(tab, upgraded);
      }
    });

    wc.on('enter-html-full-screen', () => this.setVideoFullscreen(true));
    wc.on('leave-html-full-screen', () => this.setVideoFullscreen(false));

    // Every window.open and target=_blank becomes a new tab.
    wc.setWindowOpenHandler(({ url, disposition }) => {
      if (url && !/^(javascript|data):/i.test(url)) {
        this.create({ url, activate: disposition !== 'background-tab' });
      }
      return { action: 'deny' };
    });

    // The click details (link, image, selection, edit flags) decide what the
    // menu offers, so they travel with the event.
    wc.on('context-menu', (event, params) => this.emit('page-context-menu', tab, params || {}));

    wc.on('found-in-page', (event, result) => {
      if (!result) return;
      this.emit('found-in-page', tab, result);
    });

    wc.on('before-input-event', (event, input) => {
      // Any key in a page counts as the user being there, for auto-minimize.
      this.emit('activity');
      const action = actionFor(input);
      if (!action) return;
      event.preventDefault();
      this.emit('shortcut', action);
    });

    wc.on('destroyed', () => {
      adblock.forgetSite(wc.id);
      media.forget(wc.id);
    });
  }

  // The sidebar: width 0 hides it. The side decides which edge of the window
  // the page area steps away from.
  setSidebar(options = {}) {
    const width = Number(options.width);
    const side = options.side === 'right' ? 'right' : 'left';
    const nextWidth = Number.isFinite(width) ? Math.max(0, Math.min(480, width)) : this.sidebarWidth;
    if (nextWidth === this.sidebarWidth && side === this.sidebarSide) return { ok: true, changed: false };
    this.sidebarWidth = nextWidth;
    this.sidebarSide = side;
    this.layout();
    this.emitChange();
    return { ok: true, changed: true, width: this.sidebarWidth, side: this.sidebarSide };
  }

  // Muting is per tab, and it survives a tab sleeping because it is applied to
  // whatever webContents the tab has at the time.
  setMuted(id, muted) {
    const tab = this.tabs.get(id);
    if (!tab || !tab.webContents || tab.webContents.isDestroyed()) return { ok: false, error: 'no-tab' };
    try {
      tab.webContents.setAudioMuted(muted === true);
    } catch (err) {
      return { ok: false, error: String((err && err.message) || err) };
    }
    tab.muted = muted === true;
    this.emitChange();
    return { ok: true, muted: tab.muted };
  }

  // Moves a tab to a new position in the strip and in the sidebar, which share
  // one order.
  move(id, index) {
    const from = this.order.indexOf(id);
    if (from === -1) return { ok: false, error: 'missing' };
    const target = Math.max(0, Math.min(this.order.length - 1, Number(index)));
    if (!Number.isFinite(target) || target === from) return { ok: true, moved: false };
    this.order.splice(from, 1);
    this.order.splice(target, 0, id);
    this.emitChange();
    return { ok: true, moved: true, index: target };
  }

  // Zoom belongs to the tab, so two panes in a split view keep their own level.
  zoom(delta) {
    const tab = this.active();
    if (!tab || !tab.webContents || tab.webContents.isDestroyed()) return { ok: false };
    const current = typeof tab.zoom === 'number' ? tab.zoom : 0;
    const next = delta === 0 ? 0 : Math.max(-3, Math.min(5, current + delta));
    tab.zoom = next;
    try {
      tab.webContents.setZoomLevel(next);
    } catch (err) {
      return { ok: false };
    }
    this.emitChange();
    return { ok: true, zoom: next };
  }

  setVideoFullscreen(on) {
    if (this.videoFullscreen === on) return;
    this.videoFullscreen = on;
    if (on) {
      this.savedChromeHeight = this.chromeHeight;
    }
    this.layout();
    this.emitChange();
  }

  // The 400px ceiling keeps a broken layout from eating the window. The command
  // palette is the one caller allowed past it: it covers the window on purpose,
  // and the page steps out of the way while it is open.
  setChromeHeight(height, allowFull) {
    const value = Number(height);
    const ceiling = allowFull === true ? 10000 : 400;
    if (!Number.isFinite(value) || value < 0 || value > ceiling) return;
    if (Math.abs(value - this.chromeHeight) < 1) return;
    this.chromeHeight = value;
    if (!this.videoFullscreen) this.savedChromeHeight = value;
    this.layout();
  }

  layout() {
    if (this.disposed) return;
    let size;
    try {
      size = this.win.getContentSize();
    } catch (err) {
      return;
    }
    const sidebar = Math.max(0, this.sidebarWidth || 0);
    const leftInset = this.sidebarSide === 'left' ? sidebar : 0;
    const rightInset = (this.sidebarSide === 'right' ? sidebar : 0) + (this.panelWidth || 0);
    const width = Math.max(0, size[0] - leftInset - rightInset);
    const height = Math.max(0, size[1]);
    const top = this.videoFullscreen ? 0 : this.chromeHeight;
    const viewHeight = Math.max(0, height - top);

    for (const tab of this.tabs.values()) {
      const wc = tab.webContents;
      if (!wc || wc.isDestroyed()) continue;
      try {
        tab.view.setBounds({ x: leftInset, y: top, width, height: viewHeight });
      } catch (err) {
        /* view already gone */
      }
    }
  }

  activate(id) {
    if (this.disposed) return;
    const tab = this.tabs.get(id);
    if (!tab || this.activeId === id) return;

    const previous = this.tabs.get(this.activeId);
    if (previous && previous.webContents && !previous.webContents.isDestroyed()) {
      try {
        this.win.contentView.removeChildView(previous.view);
      } catch (err) {
        /* already detached */
      }
      try {
        previous.view.setVisible(false);
      } catch (err) {
        /* ignore */
      }
    }

    this.activeId = id;
    try {
      this.win.contentView.addChildView(tab.view);
      tab.view.setVisible(true);
    } catch (err) {
      console.error('[tabs] could not attach the view:', err && err.message);
    }
    this.layout();
    if (!tab.webContents.isDestroyed()) tab.webContents.focus();
    this.emitChange();
  }

  close(id) {
    if (this.disposed) return;
    const tab = this.tabs.get(id);
    if (!tab) return;

    const index = this.order.indexOf(id);
    const wasActive = this.activeId === id;
    if (tab.url) {
      this.closedStack.push({ url: tab.url, title: tab.title || '' });
      if (this.closedStack.length > 20) this.closedStack.shift();
    }
    this.tabs.delete(id);
    if (index !== -1) this.order.splice(index, 1);
    adblock.forgetSite(tab.webContents.id);

    if (this.splitId === id) {
      if (typeof this.clearSplit === 'function') this.clearSplit();
      this.splitId = null;
    }
    if (wasActive) {
      try {
        this.win.contentView.removeChildView(tab.view);
      } catch (err) {
        /* already detached */
      }
      this.activeId = null;
    }

    try {
      if (!tab.webContents.isDestroyed()) tab.webContents.close();
    } catch (err) {
      /* ignore */
    }

    if (this.order.length === 0) {
      this.emit('empty');
      this.emitChange();
      return;
    }

    if (wasActive) {
      const nextId = this.order[Math.min(Math.max(index, 0), this.order.length - 1)];
      this.activate(nextId);
    }
    this.emitChange();
  }

  closeActive() {
    if (this.activeId != null) this.close(this.activeId);
  }

  // Reopening is a fresh load of the address the tab had; history inside the
  // old tab is gone with it, which is what Chromium does for a closed tab too.
  reopenClosed() {
    while (this.closedStack.length) {
      const entry = this.closedStack.pop();
      if (entry && entry.url) {
        this.create({ url: entry.url, activate: true });
        return { ok: true, url: entry.url };
      }
    }
    return { ok: false, reason: 'none' };
  }

  // Find in page. The request id is Chromium's own, so a second search while
  // the first is still running cannot mix results.
  find(text, options = {}) {
    const tab = this.active();
    if (!tab || !tab.webContents || tab.webContents.isDestroyed()) return { ok: false, error: 'no-tab' };
    const query = String(text || '');
    if (!query) {
      this.stopFind();
      return { ok: true, cleared: true };
    }
    try {
      tab.webContents.findInPage(query, {
        forward: options.forward !== false,
        findNext: options.findNext === true,
      });
    } catch (err) {
      return { ok: false, error: String((err && err.message) || err) };
    }
    return { ok: true };
  }

  stopFind() {
    const tab = this.active();
    if (!tab || !tab.webContents || tab.webContents.isDestroyed()) return { ok: false };
    try {
      tab.webContents.stopFindInPage('clearSelection');
    } catch (err) {
      return { ok: false };
    }
    return { ok: true };
  }

  cycle(direction) {
    if (this.order.length < 2 || this.activeId == null) return;
    const index = this.order.indexOf(this.activeId);
    const next = (index + direction + this.order.length) % this.order.length;
    this.activate(this.order[next]);
  }

  active() {
    return this.activeId == null ? null : this.tabs.get(this.activeId) || null;
  }

  navigate(input) {
    const tab = this.active();
    if (!tab) return { ok: false };
    const resolved = resolveInput(input);
    if (!resolved) return { ok: false };
    this.load(tab, resolved.url);
    return { ok: true, url: resolved.url, isSearch: resolved.isSearch };
  }

  nav(action) {
    const tab = this.active();
    if (!tab) return { ok: false };
    const wc = tab.webContents;
    try {
      if (action === 'back' && wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack();
      else if (action === 'forward' && wc.navigationHistory.canGoForward()) wc.navigationHistory.goForward();
      else if (action === 'reload') wc.reload();
      else if (action === 'reload-hard') wc.reloadIgnoringCache();
      else if (action === 'stop') wc.stop();
      else if (action === 'home') this.load(tab, config.HOME_URL);
      else return { ok: false };
    } catch (err) {
      return { ok: false, error: String((err && err.message) || err) };
    }
    return { ok: true };
  }

  retry() {
    const tab = this.active();
    if (!tab) return { ok: false };
    const target = (tab.error && tab.error.url) || tab.url;
    this.load(tab, target);
    return { ok: true };
  }

  state() {
    const activeTab = this.active();
    const host = activeTab ? activeTab.host : '';
    return {
      incognito: this.incognito,
      activeId: this.activeId,
      videoFullscreen: this.videoFullscreen,
      tabs: this.order.map((id) => {
        const tab = this.tabs.get(id);
        let canGoBack = false;
        let canGoForward = false;
        try {
          canGoBack = tab.webContents.navigationHistory.canGoBack();
          canGoForward = tab.webContents.navigationHistory.canGoForward();
        } catch (err) {
          /* webContents may be gone */
        }
        return {
          id: tab.id,
          title: tab.title,
          url: tab.url,
          host: tab.host,
          favicon: tab.favicon,
          loading: tab.loading,
          progress: tab.progress || 0,
          failed: !!tab.failed,
          error: tab.error,
          active: tab.id === this.activeId,
          muted: !!tab.muted,
          audible: (() => {
            try {
              return !!(tab.webContents && !tab.webContents.isDestroyed() && tab.webContents.isCurrentlyAudible());
            } catch (err) {
              return false;
            }
          })(),
          readerAvailable: !!tab.readerAvailable,
          readerOpen: !!tab.readerOpen,
          canGoBack,
          canGoForward,
        };
      }),
      adblock: adblock.stateFor(host, activeTab && activeTab.webContents ? activeTab.webContents.id : null),
      bookmarked: !!(activeTab && store.findBookmark(activeTab.url)),
      splitId: this.splitId || null,
      sidebar: { width: this.sidebarWidth || 0, side: this.sidebarSide || 'left' },
      panelOpen: !!this.panelWidth,
      splitRatio: this.splitRatio || 0.5,
    };
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    for (const tab of this.tabs.values()) {
      try {
        if (!tab.webContents.isDestroyed()) tab.webContents.close();
      } catch (err) {
        /* ignore */
      }
    }
    this.tabs.clear();
    this.order = [];
    this.activeId = null;
  }
}

require('./split-view')(TabManager);
require('./assistant-panel')(TabManager);
require('./transparency-tabs')(TabManager);
require('./cosmetic-tabs')(TabManager);

module.exports = { TabManager };

/* ---------- tab sleeping ----------
 * A background tab nobody has looked at for a while gives its webContents back.
 * The tab keeps its id, title, favicon, url and scroll position, so waking it is
 * a fresh load of the same URL with the page where it was.
 */

function stubWebContents(tab, id) {
  return {
    id,
    isDestroyed: () => true,
    close: () => {},
    focus: () => {},
    executeJavaScript: () => Promise.resolve(0),
    isCurrentlyAudible: () => false,
    getURL: () => tab.url,
    navigationHistory: { canGoBack: () => false, canGoForward: () => false },
  };
}

TabManager.prototype.startSleepTimer = function startSleepTimer() {
  if (this.sleepTimer || !this.sleepMs) return;
  this.sleepTimer = setInterval(() => {
    if (this.disposed) return;
    const now = Date.now();
    for (const tab of this.tabs.values()) {
      if (tab.sleeping || tab.id === this.activeId) continue;
      if (now - (tab.lastActiveAt || now) < this.sleepMs) continue;
      this.sleep(tab);
    }
  }, Math.max(5000, Math.min(20000, this.sleepMs)));
};

TabManager.prototype.sleep = function sleep(tab) {
  if (!tab || tab.sleeping || tab.id === this.activeId) return;
  const wc = tab.webContents;
  if (!wc || wc.isDestroyed()) return;
  try {
    if (typeof wc.isCurrentlyAudible === 'function' && wc.isCurrentlyAudible()) return;
  } catch (err) {
    /* keep going */
  }
  const id = wc.id;
  const finish = (scrollY) => {
    tab.scrollY = Number(scrollY) || 0;
    adblock.forgetSite(id);
    media.forget(id);
    try {
      wc.close();
    } catch (err) {
      /* already gone */
    }
    tab.view = null;
    tab.webContents = stubWebContents(tab, id);
    tab.sleeping = true;
    this.emitChange();
  };
  try {
    wc.executeJavaScript('window.scrollY || 0', false)
      .then((value) => finish(value))
      .catch(() => finish(0));
  } catch (err) {
    finish(0);
  }
};

TabManager.prototype.wake = function wake(tab) {
  if (!tab || !tab.sleeping) return;
  const webPreferences = {
    session: this.session,
    contextIsolation: true,
    nodeIntegration: false,
    sandbox: true,
    webviewTag: false,
    spellcheck: true,
    backgroundThrottling: false,
    autoplayPolicy: 'no-user-gesture-required',
    safeDialogs: true,
    navigateOnDragDrop: false,
  };
  if (!this.tor) webPreferences.preload = path.join(__dirname, '..', 'preload', 'tab-preload.js');

  const view = new WebContentsView({ webPreferences });
  try {
    view.setBackgroundColor('#0F1218');
  } catch (err) {
    /* ignore */
  }
  if (this.tor) {
    try {
      view.webContents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
    } catch (err) {
      /* ignore */
    }
  }
  tab.view = view;
  tab.webContents = view.webContents;
  tab.sleeping = false;
  tab.lastActiveAt = Date.now();
  this.wire(tab);
  adblock.setSite(tab.webContents.id, tab.url);
  const scrollY = Number(tab.scrollY) || 0;
  if (scrollY) {
    tab.webContents.once('did-finish-load', () => {
      if (tab.webContents && !tab.webContents.isDestroyed()) {
        tab.webContents.executeJavaScript('window.scrollTo(0,' + Math.round(scrollY) + ')', false).catch(() => {});
      }
    });
  }
  this.load(tab, tab.url);
  this.emitChange();
};

const originalCreate = TabManager.prototype.create;
// The page of one tab, for the modules that act on a tab they did not open
// (the audio mixer, for one). Null when the tab is gone or asleep.
TabManager.prototype.contentsOf = function contentsOf(id) {
  const tab = this.tabs.get(Number(id));
  if (!tab || !tab.webContents || tab.webContents.isDestroyed()) return null;
  return tab.webContents;
};

TabManager.prototype.create = function create(options) {
  const tab = originalCreate.call(this, options);
  if (tab) tab.lastActiveAt = Date.now();
  if (this.sleepMs) this.startSleepTimer();
  return tab;
};

const originalActivate = TabManager.prototype.activate;
TabManager.prototype.activate = function activate(id) {
  const tab = this.tabs.get(id);
  if (tab && tab.sleeping) this.wake(tab);
  if (tab) tab.lastActiveAt = Date.now();
  return originalActivate.call(this, id);
};

const originalNavigate = TabManager.prototype.navigate;
TabManager.prototype.navigate = function navigate(input) {
  const tab = this.active();
  if (tab && tab.sleeping) this.wake(tab);
  return originalNavigate.call(this, input);
};

const originalState = TabManager.prototype.state;
TabManager.prototype.state = function state() {
  const result = originalState.call(this);
  let sleeping = 0;
  for (const item of result.tabs) {
    const tab = this.tabs.get(item.id);
    item.sleeping = !!(tab && tab.sleeping);
    if (item.sleeping) sleeping += 1;
  }
  // The paper sounds are a setting, and the strip is the only thing that plays
  // them, so the state carries the switch.
  try {
    result.sounds = require('./settings').get('sounds.tabs') === true;
  } catch (err) {
    result.sounds = false;
  }
  result.sleepingCount = sleeping;
  result.liveCount = result.tabs.length - sleeping;
  return result;
};
