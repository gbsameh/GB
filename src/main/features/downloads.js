'use strict';

// Downloads: start, list, cancel, open, reveal in folder.

const { shell } = require('electron');
const fs = require('fs');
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
  'downloads:shelf',
  'downloads:open-file',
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

  // The shelf: the files that arrived, newest first, kept across sessions by
  // the same history the downloads page uses.
  handle('downloads:shelf', () => {
    const items = downloads.history().slice(0, 12).map((item) => ({
      path: item.path,
      name: item.name || String(item.path || '').split(/[\\/]/).pop(),
      size: Number(item.size) || 0,
      at: Number(item.at) || 0,
      exists: (() => {
        try {
          return fs.existsSync(item.path);
        } catch (err) {
          return false;
        }
      })(),
    }));
    return { ok: true, items };
  });

  handle('downloads:open-file', async (event, payload) => {
    const target = String((payload && payload.path) || '');
    if (!target) return { ok: false, error: 'no-path' };
    try {
      const problem = await shell.openPath(target);
      return problem ? { ok: false, error: problem } : { ok: true };
    } catch (err) {
      return { ok: false, error: String((err && err.message) || err) };
    }
  });

  handle('downloads:open-folder', async () => {
    const dir = downloads.downloadsDir();
    const error = await shell.openPath(dir);
    return { ok: !error, error: error || null, dir };
  });
}

module.exports = { id: "downloads", channels: CHANNELS, register };
