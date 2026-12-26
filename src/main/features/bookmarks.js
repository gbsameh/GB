'use strict';

// Bookmarks: add, remove, list, open the manager page.

const { Menu } = require('electron');
const browserWindows = require('../browser-window');
const i18n = require('../i18n');
const store = require('../store');

// The channels this feature owns. The registry refuses to start if the code
// below registers anything else, or if another feature claims one of these.
const CHANNELS = [
  'bookmarks:menu',
];

function register(ctx) {
  const { entryOf, handle } = ctx;

  handle('bookmarks:menu', (event) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false };
    const tab = entry.tabs.active();
    if (!tab || !/^https?:/i.test(tab.url || '')) return { ok: false, error: 'not-bookmarkable' };
    const existing = store.findBookmark(tab.url);
    const folders = store.folders();
    const template = [];
    if (existing) {
      template.push({
        label: i18n.t('bookmarks.removeHere'),
        click: () => {
          store.removeBookmark(existing.id);
          browserWindows.broadcast('tabs:state', entry.tabs.state());
        },
      });
      template.push({ type: 'separator' });
    }
    for (const folder of folders) {
      template.push({
        label: folder.name,
        type: existing ? 'radio' : 'normal',
        checked: !!(existing && existing.folderId === folder.id),
        click: () => {
          if (existing) store.updateBookmark(existing.id, { folderId: folder.id });
          else store.addBookmark({ url: tab.url, title: tab.title, folderId: folder.id });
          browserWindows.broadcast('tabs:state', entry.tabs.state());
        },
      });
    }
    template.push({ type: 'separator' });
    template.push({
      label: i18n.t('bookmarks.newFolder'),
      click: () => {
        const created = store.addFolder(i18n.t('bookmarks.newFolderName', { n: folders.length + 1 }));
        if (created.ok && !existing) store.addBookmark({ url: tab.url, title: tab.title, folderId: created.folder.id });
        browserWindows.broadcast('tabs:state', entry.tabs.state());
      },
    });
    template.push({
      label: i18n.t('bookmarks.manage'),
      click: () => entry.tabs.create({ url: 'gb://bookmarks/', activate: true }),
    });
    Menu.buildFromTemplate(template).popup({ window: entry.win });
    return { ok: true };
  });
}

module.exports = { id: "bookmarks", channels: CHANNELS, register };
