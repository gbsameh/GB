'use strict';

// Reader mode: open the reading view, reader settings.

const browserWindows = require('../browser-window');
const settings = require('../settings');

// The channels this feature owns. The registry refuses to start if the code
// below registers anything else, or if another feature claims one of these.
const CHANNELS = [
  'reader:state',
  'reader:toggle',
];

function register(ctx) {
  const { entryOf, handle, readerSettings } = ctx;

  handle('reader:state', (event, payload) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false };
    const senderId = event.sender.id;
    for (const tab of entry.tabs.tabs.values()) {
      if (tab.webContents && tab.webContents.id === senderId) {
        tab.readerAvailable = !!(payload && payload.available);
        tab.readerOpen = !!(payload && payload.open);
        break;
      }
    }
    browserWindows.broadcast('tabs:state', entry.tabs.state());
    return { ok: true };
  });

  handle('reader:toggle', (event) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false };
    const tab = entry.tabs.active();
    if (!tab || !tab.webContents || tab.webContents.isDestroyed()) return { ok: false };
    tab.webContents.send('reader:command', { action: 'toggle', settings: readerSettings() });
    return { ok: true };
  });
}

module.exports = { id: "reader", channels: CHANNELS, register };
