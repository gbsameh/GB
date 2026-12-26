'use strict';

// Office documents: open, convert, write back.

const { dialog, shell } = require('electron');
const i18n = require('../i18n');
const office = require('../office');
const path = require('path');

// The channels this feature owns. The registry refuses to start if the code
// below registers anything else, or if another feature claims one of these.
const CHANNELS = [
  'office:load',
  'office:save',
  'office:open-external',
];

function register(ctx) {
  const { entryOf, handle } = ctx;

  handle('office:load', (event, payload) => {
    const file = String((payload && payload.file) || '');
    if (!file) return { ok: false, error: 'noFile' };
    if (!office.isOfficeFile(file)) return { ok: false, error: 'unsupported' };
    try {
      const parsed = office.parseFile(file);
      if (parsed.error) return { ok: false, error: parsed.error, name: parsed.name };
      return { ok: true, document: parsed };
    } catch (err) {
      console.error('[office] could not read', file, err && err.message);
      return { ok: false, error: 'failed' };
    }
  });

  handle('office:save', async (event, payload) => {
    const entry = entryOf(event);
    const file = String((payload && payload.file) || '');
    const edits = (payload && payload.edits) || [];
    if (!file) return { ok: false, error: 'noFile' };
    if (!edits.length) return { ok: false, error: 'noChanges' };
    const writer = require('../office-write');
    const suggested = writer.suggestedCopyName(file);
    const result = await dialog.showSaveDialog(entry && entry.win ? entry.win : undefined, {
      title: i18n.t('office.saveCopy'),
      defaultPath: path.join(path.dirname(file), suggested),
      filters: [{ name: path.extname(file).replace('.', '').toUpperCase(), extensions: [path.extname(file).replace('.', '')] }],
    });
    if (result.canceled || !result.filePath) return { ok: false, error: 'canceled' };
    try {
      const saved = writer.saveCopy(file, result.filePath, edits);
      return Object.assign({ ok: true }, saved);
    } catch (err) {
      console.error('[office] save failed', err && err.message);
      return { ok: false, error: 'saveFailed' };
    }
  });

  handle('office:open-external', (event, payload) => {
    const file = String((payload && payload.file) || '');
    if (!file) return { ok: false };
    shell.openPath(file).catch(() => {});
    return { ok: true, file };
  });
}

module.exports = { id: "office", channels: CHANNELS, register };
