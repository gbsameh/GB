'use strict';

// Application shell: bootstrap payload, theme, chrome chrome-level state, window controls.

const { app } = require('electron');
const browserWindows = require('../browser-window');
const settings = require('../settings');
const themes = require('../themes');

// The channels this feature owns. The registry refuses to start if the code
// below registers anything else, or if another feature claims one of these.
const CHANNELS = [
  'app:bootstrap',
  'app:state',
  'app:set-language',
  'app:set-theme',
  'app:set-mode',
  'theme:active',
  'chrome:set-height',
  'win:control',
  'win:new-private',
];

function register(ctx) {
  const { bootstrapFor, entryOf, handle } = ctx;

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

}

module.exports = { id: "app", channels: CHANNELS, register };
