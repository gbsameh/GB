'use strict';

// Settings: payload, read and write settings, clear browsing data.

const { dialog, shell } = require('electron');
const adblock = require('../adblock');
const browserWindows = require('../browser-window');
const downloads = require('../downloads');
const floating = require('../floating-video');
const i18n = require('../i18n');
const path = require('path');
const settings = require('../settings');
const settingsWindow = require('../settings-window');
const themes = require('../themes');

// The channels this feature owns. The registry refuses to start if the code
// below registers anything else, or if another feature claims one of these.
const CHANNELS = [
  'settings:open',
  'settings:load',
  'settings:set',
  'settings:set-site',
  'settings:clear-site',
  'settings:pick-wallpaper',
  'settings:clear-wallpaper',
  'settings:pick-download-folder',
  'settings:clear-data',
  'settings:download-list',
  'settings:download-open',
  'settings:download-show',
  'settings:download-remove',
  'settings:open-folder',
  'settings:reset',
  'settings:close',
];

function register(ctx) {
  const { clearBrowsingData, entryOf, handle, settingsPayload } = ctx;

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
}

module.exports = { id: "settings", channels: CHANNELS, register };
