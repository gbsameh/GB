'use strict';

// Entry point: switches, app lifecycle, and the few things that must be set up
// once before any window exists.

const { app, Menu, nativeTheme } = require('electron');

const config = require('./config');
const themes = require('./themes');
const adblock = require('./adblock');
const downloads = require('./downloads');
const startPage = require('./start-page');
const ipc = require('./ipc');
const browserWindows = require('./browser-window');
const floating = require('./floating-video');
const debug = require('./debug');
const updater = require('./updater');
const tools = require('./tools');

// The name drives the user-data folder (%APPDATA%\GB on Windows).
app.setName(config.APP_NAME);
app.setAppUserModelId(config.APP_ID);

// Smooth scrolling and hardware video decode.
app.commandLine.appendSwitch('enable-smooth-scrolling');
app.commandLine.appendSwitch('enable-accelerated-video-decode');
app.commandLine.appendSwitch('ignore-gpu-blocklist');
// The floating window plays videos the user already started, so let them start.
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

startPage.registerScheme();

const gotLock = app.requestSingleInstanceLock();

if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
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

    nativeTheme.on('updated', () => {
      if (themes.mode() !== 'system') return;
      const payload = browserWindows.broadcastTheme();
      floating.broadcastTheme(payload);
    });

    const entry = await browserWindows.createBrowserWindow({ incognito: false });

    if (debug.enabled()) {
      const shotBase = process.env.GB_SHOT;
      const targetUrl = process.env.GB_URL;
      setTimeout(async () => {
        try {
          if (targetUrl) {
            const active = entry.tabs.active();
            if (active) entry.tabs.load(active, targetUrl);
            await new Promise((resolve) => setTimeout(resolve, 7000));
          }
          if (process.env.GB_TOOLS_TEST) {
            const pending = tools.ensure();
            await new Promise((resolve) => setTimeout(resolve, 3000));
            await debug.capture(entry.win.webContents, shotBase + '-tools.png');
            const st = await pending;
            console.log('[tools] status', JSON.stringify({ status: st.status, source: st.source, ytdlp: st.versions.ytdlp, ffmpeg: st.versions.ffmpeg, missing: st.missing, error: st.error, dir: st.toolsDir }));
            for (const name of ['yt-dlp.exe', 'ffmpeg.exe', 'ffprobe.exe']) {
              try {
                console.log('[tools] file', name, require('fs').statSync(require('path').join(st.toolsDir, name)).size);
              } catch (err) {
                console.log('[tools] missing', name);
              }
            }
          }
          if (process.env.GB_UPDATE_TEST) {
            browserWindows.broadcast('update:state', { status: 'ready', version: '1.0.1', ready: true, packaged: true, canUpdate: true });
            await new Promise((resolve) => setTimeout(resolve, 800));
            await debug.capture(entry.win.webContents, shotBase + '-update.png');
            const shown = await entry.win.webContents.executeJavaScript("({hidden: document.getElementById('notice').hidden, text: document.getElementById('notice-text').textContent, action: document.getElementById('notice-action').textContent})", true);
            console.log('[update] notice', JSON.stringify(shown));
          }
          if (process.env.GB_NOTICE_TEST) {
            await entry.win.webContents.executeJavaScript("document.getElementById('saver') && document.getElementById('saver').click(); true", true);
            await new Promise((resolve) => setTimeout(resolve, 600));
            await debug.capture(entry.win.webContents, shotBase + '-notice.png');
            console.log('[notice] clicked saver, visible:', await entry.win.webContents.executeJavaScript("!document.getElementById('notice').hidden", true));
          }
          if (process.env.GB_SLEEP_TEST) {
            if (process.env.GB_TEST_PAGE) entry.tabs.create({ url: process.env.GB_TEST_PAGE, activate: false });
            await new Promise((resolve) => setTimeout(resolve, 9000));
            const summary = entry.tabs.state();
            await debug.capture(entry.win.webContents, shotBase + '-sleeping.png');
            console.log('[sleep] tabs', summary.tabs.length, 'live', summary.liveCount, 'sleeping', summary.sleepingCount, JSON.stringify(summary.tabs.map((t) => ({ id: t.id, sleeping: !!t.sleeping }))));
            entry.tabs.activate(2);
            await new Promise((resolve) => setTimeout(resolve, 3000));
            const after = entry.tabs.state();
            console.log('[sleep] after wake: live', after.liveCount, 'sleeping', after.sleepingCount, 'active', after.activeId, JSON.stringify(after.tabs.map((t) => ({ id: t.id, sleeping: !!t.sleeping, title: t.title }))));
          }
          await debug.capture(entry.win.webContents, shotBase + '-chrome.png');
          const tab = entry.tabs.active();
          if (tab) await debug.capture(tab.webContents, shotBase + '-page.png');
          if (process.env.GB_PICKER) {
            const picker = require('./picker-window');
            picker.open(entry);
            await new Promise((resolve) => setTimeout(resolve, 4000));
            const pickerWin = picker.current();
            if (pickerWin) {
              debug.attach(pickerWin.webContents, 'picker');
              await debug.capture(pickerWin.webContents, shotBase + '-picker.png');
            } else {
              console.error('[shot] picker window missing');
            }
          }
          if (process.env.GB_SETTINGS) {
            const settingsWindow = require('./settings-window');
            settingsWindow.open(entry);
            await new Promise((resolve) => setTimeout(resolve, 4000));
            const sw = settingsWindow.current();
            if (sw) await debug.capture(sw.webContents, shotBase + '-settings.png');
          }
          console.log('[shot] done');
        } catch (err) {
          console.error('[shot] error', err && err.message);
        }
        app.quit();
      }, 4000);
    }

    // Updates: quiet check after launch, then on a long interval. Silent in a
    // source run, and it never restarts on its own.
    try {
      updater.start();
    } catch (err) {
      console.error('[updater] could not start', err && err.message);
    }

    // Tools: fetch yt-dlp/ffmpeg in the background if they are missing, and
    // refresh an aging yt-dlp. The chrome shows one small progress line.
    tools.onChange((info) => browserWindows.broadcast('tools:state', info));
    tools
      .ensure()
      .then(() => tools.refreshIfStale())
      .catch((err) => console.error('[tools] bootstrap failed', err && err.message));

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
  });
}
