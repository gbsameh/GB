'use strict';

// Apps: install the page in front of him, launch what is installed, and the two
// switches that matter. The mechanism lives in apps.js; this is the IPC edge.

const apps = require('../apps');

const CHANNELS = [
  'apps:list',
  'apps:install',
  'apps:update',
  'apps:remove',
  'apps:open',
  'apps:shortcut',
];

function register(ctx) {
  const { entryOf, handle } = ctx;

  function currentPage(entry) {
    const tab = entry ? entry.tabs.active() : null;
    if (!tab) return { url: '', host: '', name: '' };
    const url = String(tab.url || '');
    const origin = apps.originOf(url);
    let host = '';
    try {
      host = origin ? new URL(origin).host : '';
    } catch (err) {
      host = '';
    }
    return { url, host, name: String(tab.title || host || '') };
  }

  function snapshot(entry) {
    return {
      ok: true,
      apps: apps.list(),
      canShortcut: apps.canShortcut(),
      current: currentPage(entry),
    };
  }

  handle('apps:list', (event) => snapshot(entryOf(event)));

  handle('apps:install', (event, payload) => {
    const result = apps.install(payload || {});
    return Object.assign(snapshot(entryOf(event)), result);
  });

  handle('apps:update', (event, payload) => {
    const result = apps.update(payload.id, payload.patch || {});
    return Object.assign(snapshot(entryOf(event)), result);
  });

  handle('apps:remove', (event, payload) => {
    const result = apps.remove(payload.id);
    return Object.assign(snapshot(entryOf(event)), result);
  });

  handle('apps:open', (event, payload) => {
    const result = apps.open(payload.id);
    return Object.assign(snapshot(entryOf(event)), result);
  });

  handle('apps:shortcut', (event, payload) => {
    const result = apps.makeShortcut(payload.id, payload.where);
    return Object.assign(snapshot(entryOf(event)), result);
  });
}

module.exports = { id: 'apps', channels: CHANNELS, register };
