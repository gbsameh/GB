'use strict';

// Persistent store channels: history, bookmarks storage, settings-backed lists.

const { BrowserWindow, dialog } = require('electron');
const browserWindows = require('../browser-window');
const fs = require('fs');
const i18n = require('../i18n');
const path = require('path');
const store = require('../store');
const themes = require('../themes');

// The channels this feature owns. The registry refuses to start if the code
// below registers anything else, or if another feature claims one of these.
const CHANNELS = [
  'store:boot',
  'store:bookmarks',
  'store:bookmark',
  'store:folder',
  'store:history',
  'store:open',
  'store:export',
  'store:import',
];

function register(ctx) {
  const { entryOf, handle } = ctx;

  handle('store:boot', () => {
    const lang = i18n.current();
    return {
      ok: true,
      lang,
      dir: lang === 'ar' ? 'rtl' : 'ltr',
      strings: i18n.stringsFor(lang),
      theme: themes.payload(),
      stats: store.stats(),
    };
  });

  handle('store:bookmarks', () => ({
    ok: true,
    folders: store.folders(),
    bookmarks: store.bookmarks(),
    stats: store.stats(),
  }));

  handle('store:bookmark', (event, payload) => {
    const op = String((payload && payload.op) || '');
    if (op === 'add') return { ok: true, result: store.addBookmark(payload) };
    if (op === 'toggle') return { ok: true, result: store.toggleBookmark(payload) };
    if (op === 'update') return { ok: true, result: store.updateBookmark(payload.id, payload.patch || {}) };
    if (op === 'remove') return { ok: true, result: store.removeBookmark(payload.id) };
    if (op === 'reorder') return { ok: true, result: store.reorderBookmarks(payload.folderId, payload.ids) };
    return { ok: false, error: 'unknown-op' };
  });

  handle('store:folder', (event, payload) => {
    const op = String((payload && payload.op) || '');
    if (op === 'add') return { ok: true, result: store.addFolder(payload.name) };
    if (op === 'rename') return { ok: true, result: store.renameFolder(payload.id, payload.name) };
    if (op === 'remove') return { ok: true, result: store.removeFolder(payload.id) };
    if (op === 'move') return { ok: true, result: store.moveFolder(payload.id, payload.index) };
    return { ok: false, error: 'unknown-op' };
  });

  handle('store:history', (event, payload) => {
    const op = String((payload && payload.op) || 'list');
    if (op === 'list') return { ok: true, entries: store.historyList(payload), stats: store.stats() };
    if (op === 'delete') return { ok: true, result: store.historyDelete(payload.id) };
    if (op === 'clear') return { ok: true, result: store.historyClear() };
    if (op === 'range') return { ok: true, result: store.historyDeleteRange(payload.from, payload.to) };
    return { ok: false, error: 'unknown-op' };
  });

  handle('store:open', (event, payload) => {
    const entry = entryOf(event);
    const page = payload && payload.page === 'history' ? 'gb://history/' : 'gb://bookmarks/';
    if (entry) entry.tabs.create({ url: page, activate: true });
    return { ok: !!entry };
  });

  handle('store:export', async () => {
    const win = BrowserWindow.getFocusedWindow() || browserWindows.firstWindow();
    const target = await dialog.showSaveDialog(win && !win.isDestroyed() ? win : undefined, {
      title: i18n.t('bookmarks.exportTitle'),
      defaultPath: 'gb-bookmarks.html',
      filters: [{ name: 'HTML', extensions: ['html', 'htm'] }],
    });
    if (target.canceled || !target.filePath) return { ok: false, canceled: true };
    try {
      require('fs').writeFileSync(target.filePath, store.exportNetscape(), 'utf8');
      return { ok: true, path: target.filePath };
    } catch (err) {
      return { ok: false, error: String((err && err.message) || err) };
    }
  });

  handle('store:import', async () => {
    const win = BrowserWindow.getFocusedWindow() || browserWindows.firstWindow();
    const picked = await dialog.showOpenDialog(win && !win.isDestroyed() ? win : undefined, {
      title: i18n.t('bookmarks.importTitle'),
      properties: ['openFile'],
      filters: [{ name: 'HTML', extensions: ['html', 'htm'] }],
    });
    if (picked.canceled || !picked.filePaths || !picked.filePaths.length) return { ok: false, canceled: true };
    try {
      const html = require('fs').readFileSync(picked.filePaths[0], 'utf8');
      return { ok: true, result: store.importNetscape(html) };
    } catch (err) {
      return { ok: false, error: String((err && err.message) || err) };
    }
  });
}

module.exports = { id: "store", channels: CHANNELS, register };
