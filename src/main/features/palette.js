'use strict';

// The command palette's settings: the shortcut it answers to, and the current
// value for the panel. The key matching itself lives in palette.js.

const palette = require('../palette');

const CHANNELS = ['palette:state', 'palette:set-shortcut', 'palette:space'];

function register(ctx) {
  const { entryOf, handle } = ctx;

  // The page is a native view above the chrome document, so a palette drawn in
  // that document is only visible if the page steps aside. While it is open the
  // chrome takes the whole window; closing puts the measured height back.
  handle('palette:space', (event, payload) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false };
    const open = payload.open === true;
    if (open) {
      entry.paletteHeight = entry.tabs.chromeHeight;
      const size = entry.win.getContentSize();
      entry.tabs.setChromeHeight(size[1], true);
      // Keyboard focus sits on the page view; move it to the chrome or the
      // first typed letter goes to the page instead of the palette.
      entry.win.webContents.focus();
    } else {
      entry.tabs.setChromeHeight(entry.paletteHeight || 96);
      const tab = entry.tabs.tabs.get(entry.tabs.activeId);
      if (tab && tab.webContents && !tab.webContents.isDestroyed()) tab.webContents.focus();
    }
    return { ok: true };
  });

  handle('palette:state', () => ({
    ok: true,
    shortcut: palette.current(),
    label: palette.label(palette.current()),
    defaultShortcut: palette.DEFAULT,
    defaultLabel: palette.label(palette.DEFAULT),
  }));

  handle('palette:set-shortcut', (event, payload) => {
    const result = palette.set(payload.shortcut);
    return Object.assign({ ok: result.ok !== false }, result, {
      shortcut: palette.current(),
      label: palette.label(palette.current()),
    });
  });
}

module.exports = { id: 'palette', channels: CHANNELS, register };
