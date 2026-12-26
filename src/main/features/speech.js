'use strict';

// Read the page aloud.

const browserWindows = require('../browser-window');

// The channels this feature owns. The registry refuses to start if the code
// below registers anything else, or if another feature claims one of these.
const CHANNELS = [
  'speech:state',
];

function register(ctx) {
  const { handle } = ctx;

  handle('speech:state', (event, payload) => {
    const tab = browserWindows.tabOfWebContents(event.sender);
    if (!tab) return { ok: false };
    if (typeof payload.voices === 'number') tab.speechVoices = payload.voices;
    if (typeof payload.speaking === 'boolean') tab.speaking = payload.speaking;
    return { ok: true };
  });
}

module.exports = { id: "speech", channels: CHANNELS, register };
