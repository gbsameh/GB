'use strict';

// Transparency effects toggle and payload.

// The channels this feature owns. The registry refuses to start if the code
// below registers anything else, or if another feature claims one of these.
const CHANNELS = [
  'transparency:status',
];

function register(ctx) {
  const { handle } = ctx;

  handle('transparency:status', () => ({ ok: true, transparency: require('../transparency').status() }));
}

module.exports = { id: "transparency", channels: CHANNELS, register };
