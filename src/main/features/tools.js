'use strict';

// Built-in tools page: status and actions.

const tools = require('../tools');

// The channels this feature owns. The registry refuses to start if the code
// below registers anything else, or if another feature claims one of these.
const CHANNELS = [
  'tools:state',
  'tools:retry',
];

function register(ctx) {
  const { handle } = ctx;

  handle('tools:state', () => ({ ok: true, tools: tools.status() }));

  handle('tools:retry', (event, payload) => {
    const which = payload && (payload.which === 'yt-dlp' || payload.which === 'ffmpeg') ? payload.which : undefined;
    tools.retry(which).catch(() => {});
    return { ok: true, tools: tools.status() };
  });
}

module.exports = { id: "tools", channels: CHANNELS, register };
