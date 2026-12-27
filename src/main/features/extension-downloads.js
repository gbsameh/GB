'use strict';

// The downloads API an extension page sees. Electron's extension engine has no
// chrome.downloads at all, so this module owns the one channel behind it and
// fans the events out to the extension pages that are open.
//
// It is a bridge, not a downloader: the work is extension-downloads.js, which
// runs everything through GB's own download path.

const extensionDownloads = require('../extension-downloads');
const { BrowserWindow } = require('electron');

const CHANNELS = ['ext-downloads:call'];

function isExtensionPage(contents) {
  try {
    return /^chrome-extension:\/\//.test(contents.getURL());
  } catch (err) {
    return false;
  }
}

function extensionOf(contents) {
  try {
    const url = contents.getURL();
    const match = /^chrome-extension:\/\/([a-p]{32})/.exec(url);
    return match ? match[1] : '';
  } catch (err) {
    return '';
  }
}

function register(ctx) {
  const { handle } = ctx;

  function broadcast(event, payload) {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win || win.isDestroyed()) continue;
      const contents = win.webContents;
      if (!contents || contents.isDestroyed() || !isExtensionPage(contents)) continue;
      try {
        contents.send('ext-downloads:event', { event, ...payload });
      } catch (err) {
        /* the page went away */
      }
    }
  }

  extensionDownloads.wire();
  extensionDownloads.onEvent((event, payload) => {
    if (event === 'created') broadcast('created', { item: payload });
    else if (event === 'changed') broadcast('changed', { delta: payload });
    else if (event === 'erased') broadcast('erased', { id: payload });
  });

  handle('ext-downloads:call', async (event, payload) => {
    const contents = event && event.sender && !event.sender.isDestroyed() ? event.sender : null;
    const meta = {
      extensionId: contents ? extensionOf(contents) : '',
      extensionName: '',
      webContentsId: contents ? contents.id : null,
      session: contents ? contents.session : null,
    };
    const method = String((payload && payload.method) || '');
    const args = Array.isArray(payload && payload.args) ? payload.args : [];
    try {
      const value = await extensionDownloads.call(method, args, meta);
      return { ok: true, value: value === undefined ? null : value };
    } catch (err) {
      return { ok: false, error: String((err && err.message) || err) };
    }
  });
}

module.exports = { id: 'extension-downloads', channels: CHANNELS, register };
