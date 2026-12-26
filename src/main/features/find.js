'use strict';

// Find in page: search, next, previous, close.

// The channels this feature owns. The registry refuses to start if the code
// below registers anything else, or if another feature claims one of these.
const CHANNELS = [
  'find:start',
  'find:next',
  'find:stop',
];

function register(ctx) {
  const { entryOf, handle } = ctx;

  handle('find:start', (event, payload) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false, error: 'no-window' };
    entry.findOpen = true;
    return entry.tabs.find(payload.text, { forward: payload.forward !== false, findNext: false });
  });

  handle('find:next', (event, payload) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false, error: 'no-window' };
    return entry.tabs.find(payload.text, { forward: payload.forward !== false, findNext: true });
  });

  handle('find:stop', (event) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false, error: 'no-window' };
    entry.findOpen = false;
    return entry.tabs.stopFind();
  });
}

module.exports = { id: "find", channels: CHANNELS, register };
