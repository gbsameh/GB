'use strict';

// Page translation: availability, translate the active page, restore.

const { Menu } = require('electron');
const browserWindows = require('../browser-window');
const config = require('../config');
const i18n = require('../i18n');
const settings = require('../settings');
const settingsWindow = require('../settings-window');
const translate = require('../translate');

// The channels this feature owns. The registry refuses to start if the code
// below registers anything else, or if another feature claims one of these.
const CHANNELS = [
  'translate:texts',
  'translate:result',
  'translate:menu',
];

function register(ctx) {
  const { entryOf, handle } = ctx;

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
}

module.exports = { id: "translate", channels: CHANNELS, register };
