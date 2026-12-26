'use strict';

// Update checks and update state.

const { shell } = require('electron');
const updater = require('../updater');

// The channels this feature owns. The registry refuses to start if the code
// below registers anything else, or if another feature claims one of these.
const CHANNELS = [
  'update:state',
  'update:restart',
  'update:open-page',
];

function register(ctx) {
  const { handle } = ctx;

  handle('update:state', () => ({ ok: true, update: updater.status() }));

  handle('update:restart', () => updater.restart());

  handle('update:open-page', () => {
    shell.openExternal(updater.releasesUrl()).catch(() => {});
    return { ok: true, url: updater.releasesUrl() };
  });
}

module.exports = { id: "updater", channels: CHANNELS, register };
