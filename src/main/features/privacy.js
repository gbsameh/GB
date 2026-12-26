'use strict';

// Nothing remembered: the switches, the list of what is kept and why, and the
// one button that clears what has already been written.

const privacy = require('../privacy');
const store = require('../store');
const footprint = require('../footprint');
const settings = require('../settings');

const CHANNELS = ['privacy:state', 'privacy:set', 'privacy:clear'];

function register(ctx) {
  const { handle } = ctx;

  handle('privacy:state', () => ({
    ok: true,
    privacy: privacy.state(),
    items: privacy.kept(),
  }));

  handle('privacy:set', (event, payload) => {
    const next = privacy.set(payload || {});
    return { ok: true, privacy: next, items: privacy.kept() };
  });

  handle('privacy:clear', async () => {
    const history = store.historyClear();
    settings.set('downloads.history', []);
    const trimmed = await footprint.trim();
    return { ok: true, history: history, freedMb: trimmed.freedMb };
  });
}

module.exports = { id: 'privacy', channels: CHANNELS, register };
