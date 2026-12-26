'use strict';

// Floating video player window.

const { BrowserWindow } = require('electron');
const themes = require('../themes');

// The channels this feature owns. The registry refuses to start if the code
// below registers anything else, or if another feature claims one of these.
const CHANNELS = [
  'player:close',
  'player:theme',
];

function register(ctx) {
  const { handle } = ctx;

  handle('player:close', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (win && !win.isDestroyed()) win.close();
    return { ok: true };
  });

  handle('player:theme', () => ({ ok: true, theme: themes.payload() }));
}

module.exports = { id: "player", channels: CHANNELS, register };
