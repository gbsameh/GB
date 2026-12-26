'use strict';

// Page saving and printing.

const { app, dialog } = require('electron');
const downloads = require('../downloads');
const fs = require('fs');
const i18n = require('../i18n');
const path = require('path');

// The channels this feature owns. The registry refuses to start if the code
// below registers anything else, or if another feature claims one of these.
const CHANNELS = [
  'page:print',
  'page:save-pdf',
];

function register(ctx) {
  const { entryOf, handle, suggestedPdfName } = ctx;

  handle('page:print', async (event) => {
    const entry = entryOf(event);
    const tab = entry && entry.tabs.active();
    if (!tab || !tab.webContents || tab.webContents.isDestroyed()) return { ok: false, error: 'no-tab' };
    return new Promise((resolve) => {
      tab.webContents.print({}, (success, reason) => {
        resolve({ ok: !!success, error: success ? null : reason || 'print-failed' });
      });
    });
  });

  handle('page:save-pdf', async (event) => {
    const entry = entryOf(event);
    const tab = entry && entry.tabs.active();
    if (!tab || !tab.webContents || tab.webContents.isDestroyed()) return { ok: false, error: 'no-tab' };
    const suggested = suggestedPdfName(tab);
    const result = await dialog.showSaveDialog(entry.win, {
      title: i18n.t('share.savePdf'),
      defaultPath: path.join(app.getPath('downloads'), suggested),
      filters: [{ name: 'PDF', extensions: ['pdf'] }],
    });
    if (result.canceled || !result.filePath) return { ok: false, error: 'canceled' };
    try {
      const data = await tab.webContents.printToPDF({ printBackground: true, preferCSSPageSize: true });
      fs.writeFileSync(result.filePath, data);
      return { ok: true, path: result.filePath };
    } catch (err) {
      return { ok: false, error: String((err && err.message) || err) };
    }
  });
}

module.exports = { id: "page", channels: CHANNELS, register };
