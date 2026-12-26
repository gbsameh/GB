'use strict';

// Tab lifecycle channels: create, close, select, reorder, navigate, per-tab state.

const adblock = require('../adblock');
const browserWindows = require('../browser-window');
const notifications = require('../notifications');
const config = require('../config');
const themes = require('../themes');

// The channels this feature owns. The registry refuses to start if the code
// below registers anything else, or if another feature claims one of these.
const CHANNELS = [
  'tabs:create',
  'tabs:close',
  'tabs:activate',
  'tabs:navigate',
  'tabs:nav',
  'tabs:retry',
  'tabs:mute',
  'tabs:move',
  'tab:config',
];

function register(ctx) {
  const { entryOf, handle, on } = ctx;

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

  on('tab:config', (event) => {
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
        notifyMode: notifications.state().mode,
      };
    } catch (err) {
      event.returnValue = { tokens: {}, fingerprinting: false, httpsOnly: false };
    }
  });
}

module.exports = { id: "tabs", channels: CHANNELS, register };
