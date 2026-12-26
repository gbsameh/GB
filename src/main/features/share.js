'use strict';

// Share and export: PDF, copy link, save page.

const { Menu, clipboard, dialog, shell } = require('electron');
const i18n = require('../i18n');
const office = require('../office');

// The channels this feature owns. The registry refuses to start if the code
// below registers anything else, or if another feature claims one of these.
const CHANNELS = [
  'share:open-file',
  'share:link',
  'share:open-external',
  'share:copy',
  'share:menu',
];

function register(ctx) {
  const { entryOf, handle, saveActiveAsPdf } = ctx;

  handle('share:open-file', async (event) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false };
    const picked = await dialog.showOpenDialog(entry.win, {
      title: i18n.t('office.openFile'),
      properties: ['openFile'],
      filters: [
        { name: 'Office', extensions: ['docx', 'xlsx'] },
        { name: 'All files', extensions: ['*'] },
      ],
    });
    if (picked.canceled || !picked.filePaths || !picked.filePaths.length) return { ok: false, error: 'canceled' };
    const file = picked.filePaths[0];
    entry.tabs.create({ url: 'gb://office/?file=' + encodeURIComponent(file), activate: true });
    return { ok: true, file };
  });

  handle('share:link', (event) => {
    const entry = entryOf(event);
    const tab = entry && entry.tabs.active();
    return { ok: !!tab, url: (tab && tab.url) || '', title: (tab && tab.title) || '' };
  });

  handle('share:open-external', (event) => {
    const entry = entryOf(event);
    const tab = entry && entry.tabs.active();
    if (!tab || !/^https?:|^file:/i.test(tab.url || '')) return { ok: false, error: 'no-url' };
    shell.openExternal(tab.url).catch(() => {});
    return { ok: true, url: tab.url };
  });

  handle('share:copy', (event) => {
    const entry = entryOf(event);
    const tab = entry && entry.tabs.active();
    if (!tab || !tab.url) return { ok: false };
    clipboard.writeText(tab.url);
    return { ok: true, url: tab.url };
  });

  handle('share:menu', (event) => {
    const entry = entryOf(event);
    const tab = entry && entry.tabs.active();
    if (!entry || !tab) return { ok: false };
    const template = [
      { label: i18n.t('share.openExternal'), click: () => { if (/^https?:|^file:/i.test(tab.url || '')) shell.openExternal(tab.url).catch(() => {}); } },
      { label: i18n.t('share.copy'), click: () => clipboard.writeText(tab.url || '') },
      {
        label: i18n.t('share.qrShow'),
        click: () => {
          const target = 'gb://share/?url=' + encodeURIComponent(tab.url || '') + '&title=' + encodeURIComponent(tab.title || '');
          entry.tabs.create({ url: target, activate: true });
        },
      },
      { type: 'separator' },
      {
        label: i18n.t('readlater.save'),
        click: () => {
          require('../read-later').save(entry).catch(() => {});
        },
      },
      {
        label: i18n.t('readlater.openPage'),
        click: () => entry.tabs.create({ url: 'gb://readlater/', activate: true }),
      },
      { type: 'separator' },
      { label: i18n.t('share.print'), click: () => { if (tab.webContents && !tab.webContents.isDestroyed()) tab.webContents.print({}, () => {}); } },
      { label: i18n.t('share.savePdf'), click: () => { saveActiveAsPdf(entry).catch(() => {}); } },
    ];
    Menu.buildFromTemplate(template).popup({ window: entry.win });
    return { ok: true };
  });
}

module.exports = { id: "share", channels: CHANNELS, register };
