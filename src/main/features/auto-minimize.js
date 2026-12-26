'use strict';

// Auto-minimize the window when the user goes idle.

const autoMinimize = require('../auto-minimize');

// The channels this feature owns. The registry refuses to start if the code
// below registers anything else, or if another feature claims one of these.
const CHANNELS = [
  'autoMinimize:status',
  'autoMinimize:set',
];

function register(ctx) {
  const { handle } = ctx;

  handle('autoMinimize:status', () => ({ ok: true, autoMinimize: autoMinimize.status() }));

  handle('autoMinimize:set', (event, payload) => ({ ok: true, autoMinimize: autoMinimize.set(payload || {}) }));
}

module.exports = { id: "auto-minimize", channels: CHANNELS, register };
