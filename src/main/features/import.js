'use strict';

// Import bookmarks, history and passwords from other browsers.

const { dialog } = require('electron');
const i18n = require('../i18n');
const importBrowsers = require('../import-browsers');
const vault = require('../vault');

// The channels this feature owns. The registry refuses to start if the code
// below registers anything else, or if another feature claims one of these.
const CHANNELS = [
  'import:scan',
  'import:run',
  'import:passwords-csv',
  'import:open-page',
];

function register(ctx) {
  const { entryOf, handle } = ctx;

  handle('import:scan', () => importBrowsers.discover());

  handle('import:run', (event, payload) =>
    importBrowsers.runImport({
      profileId: String(payload.profileId || ''),
      bookmarks: payload.bookmarks === true,
      history: payload.history === true,
    })
  );

  handle('import:passwords-csv', async (event) => {
    const entry = entryOf(event);
    const result = await dialog.showOpenDialog(entry && entry.win ? entry.win : null, {
      title: i18n.t('import.passwordsTitle'),
      properties: ['openFile'],
      filters: [{ name: 'CSV', extensions: ['csv'] }],
    });
    if (!result || result.canceled || !result.filePaths || !result.filePaths.length) {
      return { ok: false, error: 'canceled' };
    }
    const imported = importBrowsers.importPasswordsCsv(result.filePaths[0], vault);
    return Object.assign({ file: result.filePaths[0] }, imported);
  });

  handle('import:open-page', (event) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false, error: 'no-window' };
    entry.tabs.create({ url: 'gb://import/', activate: true });
    return { ok: true };
  });
}

module.exports = { id: "import", channels: CHANNELS, register };
