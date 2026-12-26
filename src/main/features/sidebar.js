'use strict';

// Sidebar tab panel: expand, collapse, search.

const browserWindows = require('../browser-window');
const settings = require('../settings');

// The channels this feature owns. The registry refuses to start if the code
// below registers anything else, or if another feature claims one of these.
const CHANNELS = [
  'sidebar:state',
  'sidebar:set',
];

function register(ctx) {
  const { entryOf, handle } = ctx;

  handle('sidebar:state', (event) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false };
    return { ok: true, sidebar: browserWindows.applySidebar(entry) };
  });

  handle('sidebar:set', (event, payload) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false };
    if (typeof payload.collapsed === 'boolean') entry.sidebarCollapsed = payload.collapsed;
    if (payload.width != null && Number.isFinite(Number(payload.width))) {
      settings.set('tabs.sidebarWidth', Math.max(200, Math.min(480, Number(payload.width))));
    }
    return { ok: true, sidebar: browserWindows.applySidebar(entry) };
  });
}

module.exports = { id: "sidebar", channels: CHANNELS, register };
