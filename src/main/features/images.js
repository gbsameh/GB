'use strict';

// 

const adblock = require('../adblock');
const browserWindows = require('../browser-window');
const i18n = require('../i18n');
const imageSaver = require('../image-saver');
const pickerWindow = require('../picker-window');
const settings = require('../settings');
const themes = require('../themes');
const tor = require('../tor');

// The channels this feature owns. The registry refuses to start if the code
// below registers anything else, or if another feature claims one of these.
const CHANNELS = [
  'saver:toggle',
  'saver:allow-site',
  'images:pick',
  'images:save-all',
  'images:cancel',
  'images:state',
  'picker:load',
  'picker:save',
  'picker:open-image',
  'picker:remember',
  'picker:close',
];

function register(ctx) {
  const { entryOf, handle } = ctx;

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

module.exports = { id: "images", channels: CHANNELS, register };
