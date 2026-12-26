'use strict';

// Read later list: save, list, open the offline copy, remove.

// The channels this feature owns. The registry refuses to start if the code
// below registers anything else, or if another feature claims one of these.
const CHANNELS = [
  'readlater:list',
  'readlater:save',
  'readlater:open',
  'readlater:remove',
  'readlater:open-page',
];

function register(ctx) {
  const { entryOf, handle } = ctx;

  handle('readlater:list', (event, payload) => {
    const readLater = require('../read-later');
    const items = payload && payload.query ? readLater.search(payload.query) : readLater.list();
    return { ok: true, items: items, status: readLater.status() };
  });

  handle('readlater:save', async (event) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false, error: 'no-window' };
    return require('../read-later').save(entry);
  });

  handle('readlater:open', (event, payload) => {
    const entry = entryOf(event);
    return require('../read-later').open(entry, String((payload && payload.id) || ''));
  });

  handle('readlater:remove', (event, payload) =>
    require('../read-later').remove(String((payload && payload.id) || ''))
  );

  handle('readlater:open-page', (event) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false };
    entry.tabs.create({ url: 'gb://readlater/', activate: true });
    return { ok: true };
  });
}

module.exports = { id: "read-later", channels: CHANNELS, register };
