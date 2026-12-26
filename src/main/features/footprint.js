'use strict';

// What GB costs, in memory and on disk, and the one action that gives disk back
// without losing anything: clearing the caches that rebuild themselves.

const footprint = require('../footprint');

const CHANNELS = ['footprint:state', 'footprint:trim'];

function register(ctx) {
  const { handle } = ctx;

  handle('footprint:state', () => ({ ok: true, footprint: footprint.state() }));

  handle('footprint:trim', async () => {
    const result = await footprint.trim();
    return { ok: true, result: result, footprint: footprint.state() };
  });
}

module.exports = { id: 'footprint', channels: CHANNELS, register };
