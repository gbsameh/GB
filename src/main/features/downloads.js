'use strict';

// Downloads: start, list, cancel, open, reveal in folder.

const { shell } = require('electron');
const downloads = require('../downloads');
const tor = require('../tor');

// The channels this feature owns. The registry refuses to start if the code
// below registers anything else, or if another feature claims one of these.
const CHANNELS = [
  'downloads:status',
  'downloads:start',
  'downloads:manager',
  'downloads:cancel',
  'downloads:open-folder',
];

function register(ctx) {
  const { entryOf, handle, startDownloadFor } = ctx;

  handle('downloads:status', (event) => {
    const entry = entryOf(event);
    return { ok: true, status: downloads.status(), disabled: !!(entry && entry.tor) };
  });

  handle('downloads:start', (event, payload) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false, error: 'no-window' };
    return startDownloadFor(entry, payload.quality, payload.url ? String(payload.url) : '');
  });

  handle('downloads:manager', (event) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false };
    entry.tabs.create({ url: 'gb://downloads/', activate: true });
    return { ok: true };
  });

  handle('downloads:cancel', (event, payload) => ({
    ok: true,
    result: downloads.cancel(Number(payload.jobId)),
  }));

  handle('downloads:open-folder', async () => {
    const dir = downloads.downloadsDir();
    const error = await shell.openPath(dir);
    return { ok: !error, error: error || null, dir };
  });
}

module.exports = { id: "downloads", channels: CHANNELS, register };
