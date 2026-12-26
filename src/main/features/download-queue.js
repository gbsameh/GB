'use strict';

// Download queue: list, pause, resume, cancel, open the folder.

const { clipboard, shell } = require('electron');
const downloadQueue = require('../download-queue');
const path = require('path');

// The channels this feature owns. The registry refuses to start if the code
// below registers anything else, or if another feature claims one of these.
const CHANNELS = [
  'queue:state',
  'queue:add',
  'queue:action',
  'queue:open',
  'queue:show',
  'queue:copy',
];

function register(ctx) {
  const { entryOf, handle } = ctx;

  handle('queue:state', () => ({ ok: true, queue: downloadQueue.state() }));

  handle('queue:add', (event, payload) => {
    const entry = entryOf(event);
    const tab = entry && entry.tabs.active();
    const result = downloadQueue.add({
      url: payload && payload.url,
      quality: payload && payload.quality,
      title: payload && payload.title,
      sourcePage: (payload && payload.sourcePage) || (tab ? tab.url : ''),
    });
    return result;
  });

  handle('queue:action', (event, payload) => {
    const op = String((payload && payload.op) || '');
    const id = payload && payload.id;
    if (op === 'pause') return downloadQueue.pause(id);
    if (op === 'resume') return downloadQueue.resume(id);
    if (op === 'cancel') return downloadQueue.cancel(id);
    if (op === 'retry') return downloadQueue.retry(id);
    if (op === 'remove') return downloadQueue.remove(id);
    if (op === 'reorder') return downloadQueue.reorder(id, payload.index);
    if (op === 'clear-completed') return downloadQueue.clearCompleted();
    if (op === 'resume-interrupted') return downloadQueue.resumeInterrupted();
    return { ok: false, error: 'unknown-op' };
  });

  handle('queue:open', (event, payload) => {
    const file = payload && payload.path;
    if (!file) return { ok: false };
    shell.openPath(file).catch(() => {});
    return { ok: true };
  });

  handle('queue:show', (event, payload) => {
    const file = payload && payload.path;
    if (!file) return { ok: false };
    shell.showItemInFolder(file);
    return { ok: true };
  });

  handle('queue:copy', (event, payload) => {
    const text = String((payload && payload.text) || '');
    if (!text) return { ok: false };
    clipboard.writeText(text);
    return { ok: true };
  });
}

module.exports = { id: "download-queue", channels: CHANNELS, register };
