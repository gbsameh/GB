'use strict';

// The image picker: a separate window that lists every image on the page and
// lets the user choose which ones to save.

const { BrowserWindow } = require('electron');
const path = require('path');

const i18n = require('./i18n');
const themes = require('./themes');
const debug = require('./debug');

let pickerWindow = null;
let openerWindowId = null;
let openerTabId = null;

function create(entry) {
  const theme = themes.payload();
  pickerWindow = new BrowserWindow({
    width: 1080,
    height: 780,
    minWidth: 720,
    minHeight: 520,
    frame: false,
    show: false,
    backgroundColor: theme.tokens['--bg'],
    title: i18n.t('images.pickerTitle'),
    parent: entry && entry.win && !entry.win.isDestroyed() ? entry.win : undefined,
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'picker-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });
  pickerWindow.setMenuBarVisibility(false);
  debug.attach(pickerWindow.webContents, 'picker');
  pickerWindow.loadFile(path.join(__dirname, '..', 'picker', 'index.html'));
  pickerWindow.once('ready-to-show', () => pickerWindow.show());
  pickerWindow.on('closed', () => {
    pickerWindow = null;
    openerWindowId = null;
    openerTabId = null;
  });
}

function open(entry) {
  const tab = entry && entry.tabs.active();
  if (!tab) return null;
  openerWindowId = entry.win.id;
  openerTabId = tab.id;
  if (pickerWindow && !pickerWindow.isDestroyed()) {
    pickerWindow.focus();
    pickerWindow.webContents.send('picker:refresh');
  } else {
    create(entry);
  }
  return pickerWindow;
}

function current() {
  return pickerWindow && !pickerWindow.isDestroyed() ? pickerWindow : null;
}

function context() {
  return { windowId: openerWindowId, tabId: openerTabId };
}

function send(channel, payload) {
  const win = current();
  if (!win) return;
  try {
    win.webContents.send(channel, payload);
  } catch (err) {
    /* closing */
  }
}

module.exports = {
  open,
  current,
  context,
  send,
  broadcastTheme: (payload) => send('picker:theme', payload),
  broadcastLanguage: (payload) => send('picker:language', payload),
  close: () => {
    const win = current();
    if (win) win.close();
  },
};
