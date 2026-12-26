'use strict';

// The notification panel and the page bridge. The rules, the per-site answers
// and the presenting itself live in notifications.js; this module is the one
// place those meet IPC.

const browserWindows = require('../browser-window');
const i18n = require('../i18n');
const notifications = require('../notifications');

const CHANNELS = [
  'notify:state',
  'notify:set',
  'notify:test',
  'notify:answer',
  'notify:site',
  'notify:page-show',
  'notify:window-click',
  'notify:window-close',
];

function siteRows() {
  const sites = notifications.state().sites;
  return Object.keys(sites)
    .sort()
    .map((origin) => ({ origin, host: notifications.hostOf(origin), decision: sites[origin] }));
}

function register(ctx) {
  const { handle, on } = ctx;

  handle('notify:state', () => ({
    ok: true,
    notifications: notifications.state(),
    sites: siteRows(),
    supported: notifications.supported(),
  }));

  handle('notify:set', (event, payload) => {
    const before = notifications.state();
    const after = notifications.set(payload || {});
    if (before.mode !== after.mode) browserWindows.broadcastToPages('gb:notify-mode', { mode: after.mode });
    return { ok: true, notifications: after, sites: siteRows() };
  });

  handle('notify:test', () => {
    const result = notifications.show({
      title: i18n.t('notifications.testTitle'),
      body: i18n.t('notifications.testBody'),
      host: '',
      test: true,
    });
    return Object.assign({ ok: true }, result);
  });

  handle('notify:answer', (event, payload) => {
    const result = notifications.answer(payload.id, payload.allow === true);
    return Object.assign({ ok: result.ok !== false }, result, { sites: siteRows() });
  });

  handle('notify:site', (event, payload) => {
    const result = notifications.setSite(payload.origin, payload.decision);
    return Object.assign({ ok: result.ok !== false }, result, { sites: siteRows() });
  });

  // A page raised a notification. The permission was already answered in
  // browser-window.js; here it is shown, and the page is told which alert is
  // its own so a click can run its handler.
  on('notify:page-show', (event, payload) => {
    const contents = event.sender;
    if (!contents || contents.isDestroyed()) return;
    const data = payload || {};
    const origin = contents.getURL ? contents.getURL() : '';
    if (!notifications.allowed(origin)) return;
    const result = notifications.show({
      title: String(data.title || '').slice(0, 300),
      body: String(data.body || '').slice(0, 1200),
      host: notifications.hostOf(origin),
      silent: data.silent === true,
      target: { webContentsId: contents.id, pageId: data.pageId || '' },
    });
    try {
      contents.send('gb:notify-shown', { pageId: data.pageId || '', id: result.id || '', route: result.route || '' });
    } catch (err) {
      /* the page is gone */
    }
  });

  on('notify:window-click', (event, payload) => {
    notifications.windowClicked(payload && payload.id);
  });

  on('notify:window-close', (event, payload) => {
    notifications.windowClosed(payload && payload.id);
  });
}

module.exports = { id: 'notifications', channels: CHANNELS, register };
