'use strict';

// Video quality: the display preset, the "ask for the best stream" switch, and
// the honest ceiling that the panel states. The numbers and the rules live in
// video-quality.js; the page side is applied by the tab preload.

const videoQuality = require('../video-quality');

const CHANNELS = ['quality:state', 'quality:set', 'quality:boot'];

function register(ctx) {
  const { handle, on, entryOf } = ctx;

  // Push the current choice into the page so it takes effect without a reload.
  function push(entry) {
    if (!entry || !entry.tabs) return;
    const current = videoQuality.state();
    for (const id of entry.tabs.order) {
      const contents = entry.tabs.contentsOf(id);
      if (!contents) continue;
      try {
        contents.send('quality:apply', {
          filter: current.filter,
          preferHighest: current.preferHighest && !current.dataSaver,
          connection: videoQuality.connectionHint(),
        });
      } catch (err) {
        /* a page that is going away has nothing to apply */
      }
    }
  }

  // The page asks once, before its own scripts run, what to apply. A synchronous
  // answer is the only way to be in place before the site picks a rendition.
  on('quality:boot', (event) => {
    const current = videoQuality.state();
    event.returnValue = {
      filter: current.filter,
      preferHighest: current.preferHighest && !current.dataSaver,
      connection: videoQuality.connectionHint(),
    };
  });

  handle('quality:state', (event) => ({ ok: true, quality: videoQuality.state(), presets: videoQuality.PRESET_IDS }));

  handle('quality:set', (event, payload) => {
    const next = videoQuality.set(payload || {});
    push(entryOf(event));
    return { ok: true, quality: next };
  });
}

module.exports = { id: 'quality', channels: CHANNELS, register };
