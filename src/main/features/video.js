'use strict';

// Video controls: floating player, quality, media sniffer results.

const floating = require('../floating-video');

// The channels this feature owns. The registry refuses to start if the code
// below registers anything else, or if another feature claims one of these.
const CHANNELS = [
  'video:float',
  'video:native-pip',
];

function register(ctx) {
  const { entryOf, handle } = ctx;

  handle('video:float', async (event) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false, error: 'no-window' };
    const tab = entry.tabs.active();
    if (!tab) return { ok: false, reason: 'no-video' };
    return floating.openFloating(tab.webContents);
  });

  handle('video:native-pip', async (event) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false, error: 'no-window' };
    const tab = entry.tabs.active();
    if (!tab) return { ok: false, reason: 'no-video' };
    return floating.nativePictureInPicture(tab.webContents);
  });
}

module.exports = { id: "video", channels: CHANNELS, register };
