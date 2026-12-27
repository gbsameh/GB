'use strict';

// The settings window. One window, kept open while the user works through it.

const { BrowserWindow } = require('electron');
const path = require('path');

const i18n = require('./i18n');
const themes = require('./themes');

let settingsWindow = null;
let openerWindowId = null;

function open(entry) {
  if (settingsWindow && !settingsWindow.isDestroyed()) {
    settingsWindow.focus();
    return settingsWindow;
  }
  const theme = themes.payload();
  settingsWindow = new BrowserWindow({
    icon: path.join(__dirname, '..', '..', 'assets', 'icon.png'),
    width: 980,
    height: 780,
    minWidth: 760,
    minHeight: 520,
    frame: false,
    show: false,
    backgroundColor: theme.tokens['--bg'],
    title: i18n.t('settings.title'),
    parent: entry && entry.win && !entry.win.isDestroyed() ? entry.win : undefined,
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'settings-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      webviewTag: false,
    },
  });
  settingsWindow.setMenuBarVisibility(false);
  openerWindowId = entry && entry.win ? entry.win.id : null;
  settingsWindow.loadFile(path.join(__dirname, '..', 'settings', 'index.html'));
  settingsWindow.once('ready-to-show', () => settingsWindow.show());
  settingsWindow.on('closed', () => {
    settingsWindow = null;
    openerWindowId = null;
  });
  return settingsWindow;
}

function current() {
  return settingsWindow && !settingsWindow.isDestroyed() ? settingsWindow : null;
}

function openerId() {
  return openerWindowId;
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
  openerId,
  send,
  broadcastTheme: (payload) => send('settings:theme', payload),
  broadcastLanguage: (payload) => send('settings:language', payload),
  close: () => {
    const win = current();
    if (win) win.close();
  },
};
