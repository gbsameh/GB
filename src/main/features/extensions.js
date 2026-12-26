'use strict';

// Extensions: the folder picker, the list, the switch and the removal. The
// loading itself lives in extensions.js; this is the IPC edge.

const extensions = require('../extensions');

const CHANNELS = ['ext:list', 'ext:add', 'ext:toggle', 'ext:remove', 'ext:popup'];

function register(ctx) {
  const { entryOf, handle } = ctx;

  function snapshot() {
    return { ok: true, extensions: extensions.list() };
  }

  handle('ext:list', () => snapshot());

  handle('ext:add', async (event) => {
    const entry = entryOf(event);
    const result = await extensions.pickFolder(entry ? entry.win : null);
    return Object.assign(snapshot(), result);
  });

  handle('ext:toggle', (event, payload) => {
    const result = extensions.setEnabled(payload.path, payload.enabled === true);
    return Object.assign(snapshot(), result);
  });

  handle('ext:remove', (event, payload) => {
    const result = extensions.remove(payload.path);
    return Object.assign(snapshot(), result);
  });

  handle('ext:popup', (event, payload) => {
    const entry = entryOf(event);
    const result = extensions.openPopup(payload.path, entry ? entry.win : null);
    return Object.assign(snapshot(), result);
  });
}

module.exports = { id: 'extensions', channels: CHANNELS, register };
