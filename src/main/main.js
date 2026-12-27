'use strict';

// Entry point: switches, app lifecycle, and the few things that must be set up
// once before any window exists.

const { app, Menu, nativeTheme } = require('electron');

const config = require('./config');
const themes = require('./themes');
const adblock = require('./adblock');
const apps = require('./apps');
const downloads = require('./downloads');
const startPage = require('./start-page');
const ipc = require('./ipc');
const browserWindows = require('./browser-window');
const floating = require('./floating-video');
const debug = require('./debug');
const updater = require('./updater');
const userAgent = require('./user-agent');
const extensions = require('./extensions');
const palette = require('./palette');
const tools = require('./tools');
const store = require('./store');
const downloadQueue = require('./download-queue');

// The name drives the user-data folder (%APPDATA%\GB on Windows).
app.setName(config.APP_NAME);
app.setAppUserModelId(config.APP_ID);

// Every window reports a plain Chromium identity: sites that refuse an Electron
// user agent (WhatsApp Web, for one) would otherwise show a "use Chrome" wall
// instead of the page. This runs before the first window exists.
userAgent.apply();

// Smooth scrolling and hardware video decode.
app.commandLine.appendSwitch('enable-smooth-scrolling');
app.commandLine.appendSwitch('enable-accelerated-video-decode');
app.commandLine.appendSwitch('ignore-gpu-blocklist');
// The floating window plays videos the user already started, so let them start.
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

// Memory and disk: turn off Chromium subsystems GB does not use (its own
// translator, Cast, autofill), and cap the caches so a long-lived profile
// cannot grow without a ceiling. The caps are generous enough that a page GB
// has visited is still served from disk on the next visit.
app.commandLine.appendSwitch('disable-features', [
  'Translate',
  'MediaRouter',
  'OptimizationHints',
  'InterestFeedContentSuggestions',
  'AutofillServerCommunication',
  'CalculateNativeWinOcclusion',
  'AutofillEnableAccountWalletStorage',
  'AutofillEnablePayments',
  'AutofillEnableProfileDeduplication',
].join(','));
// A crash dump can hold a piece of the page in memory, and GB has no crash
// server to send it to, so none is written.
app.commandLine.appendSwitch('disable-breakpad');
app.commandLine.appendSwitch('disk-cache-size', String(128 * 1024 * 1024));
app.commandLine.appendSwitch('media-cache-size', String(64 * 1024 * 1024));

startPage.registerScheme();

const gotLock = app.requestSingleInstanceLock();

if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', (_event, argv) => {
    // A shortcut for an app asks for that app, not for the browser window.
    const wanted = apps.requestedFromArgv(argv);
    if (wanted && apps.open(wanted).ok) return;
    const entry = browserWindows.firstWindow();
    if (!entry) return;
    if (entry.win.isMinimized()) entry.win.restore();
    entry.win.focus();
  });

  app.whenReady().then(async () => {
    Menu.setApplicationMenu(null);

    // Light/dark/system for Chromium's own UI (menus, dialogs, form controls).
    themes.applyThemeSource();

    startPage.handle();

    // Ordinary page downloads are routed to the window that started them.
    downloads.setRouter((webContentsId, payload) => {
      browserWindows.sendToWindowOfWebContents(webContentsId, 'downloads:event', payload);
    });

    if (process.env.GB_SAVER) {
      const settings = require('./settings');
      settings.set('dataSaver', true);
    }

    ipc.register();

    // The palette's shortcut: one listener that covers every window GB creates,
    // installed before the first one exists.
    palette.install();

    // Extension errors and load-time warnings are collected from the first
    // window on, so the extensions panel can show them instead of a terminal.
    require('./extension-log').install();

    // Auto-minimize when idle: the watcher runs from the first window on, and
    // does nothing at all while the setting is off.
    require('./auto-minimize').install();

    nativeTheme.on('updated', () => {
      if (themes.mode() !== 'system') return;
      const payload = browserWindows.broadcastTheme();
      floating.broadcastTheme(payload);
    });

    // The app lock, when the user has set a password: the lock screen comes up
    // instead of the browser, and every window stays hidden behind it.
    const lockWindow = require('./lock-window');
    const locked = lockWindow.start();
    // Three ways in: a shortcut naming one app, a start at login for the apps
    // that asked for it, or the ordinary browser window.
    const requestedApp = apps.requestedFromArgv(process.argv);
    const loginStart = apps.wantsStartupApps(process.argv);
    let entry = null;
    if (!locked) {
      if (requestedApp && apps.get(requestedApp)) {
        apps.open(requestedApp);
      } else if (loginStart) {
        const startup = apps.startupApps();
        for (const item of startup) apps.open(item.id);
        if (!startup.length) entry = await browserWindows.createBrowserWindow({ incognito: false });
      } else {
        entry = await browserWindows.createBrowserWindow({ incognito: false });
      }
    }

    // Release smoke test: only when --smoke-test is on the command line, and
    // only from here, so a normal launch never reaches this file.
    const smoke = require('./smoke');
    if (entry && smoke.wants(process.argv)) smoke.run(entry);

    // After an update restart, the pages that were open come back. Only the
    // updater's own restart writes that list, so a normal launch is unaffected.
    if (entry) {
      try {
        const restore = updater.takeRestoredTabs();
        for (const url of restore) entry.tabs.create({ url, activate: false });
        if (restore.length) entry.tabs.activate(entry.tabs.order[0]);
      } catch (err) {
        console.error('[updater] could not reopen the tabs from the last update', err && err.message);
      }
    }

    if (debug.enabled() && entry) require('./debug-hooks').run(entry);

    // Extensions that were on last time come back before the first page loads,
    // so a content script is in place on the first visit.
    try {
      extensions.loadAtStartup();
    } catch (err) {
      console.error('[extensions] could not load at startup', err && err.message);
    }

    require('./vault').prime().catch(() => {});

    // Download queue: one broadcast channel for the panel and the manager page.
    downloadQueue.onChange((snapshot) => {
      browserWindows.broadcast('queue:state', snapshot);
      browserWindows.broadcastToTabs('queue:state', snapshot);
    });

    // Updates: quiet check after launch, then on a long interval. Silent in a
    // source run, and it never restarts on its own.
    try {
      updater.start();
    } catch (err) {
      console.error('[updater] could not start', err && err.message);
    }

    // Tools: nothing is fetched at launch. yt-dlp and ffmpeg are only needed to
    // download a video, so the first download asks for them; until then GB keeps
    // about 185 MB of disk to itself that it does not use.
    tools.onChange((info) => browserWindows.broadcast('tools:state', info));

    // Building the filter engine takes a moment; do it after the first paint.
    adblock
      .init()
      .then(() => browserWindows.broadcastAdblock())
      .catch((err) => console.error('[adblock] init failed', err));

    app.on('activate', () => {
      if (browserWindows.windowCount() === 0) browserWindows.createBrowserWindow({});
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });

  app.on('before-quit', () => {
    downloads.cancelAll();
    try {
      const settingsModule = require('./settings');
      const privacy = require('./privacy');
      if (settingsModule.get('clearHistoryOnExit') === true) store.historyClear();
      // Nothing remembered: the download list is a session list by default, so
      // it goes when the session does.
      if (!privacy.allowsDownloads()) settingsModule.set('downloads.history', []);
      downloadQueue.flush();
      store.flush();
    } catch (err) {
      /* a failed write must never block quitting */
    }
  });
}
