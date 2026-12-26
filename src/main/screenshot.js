'use strict';

// Screenshots with annotation: the capture, and the window that draws on it.
//
// The page is a native view above the chrome document, so the annotator is its
// own frameless window, sized to the browser window's content and parented to
// it. While it is open the page underneath cannot be clicked, and closing it
// changes nothing about the page: the capture lives in this window's memory.

const { BrowserWindow, app, clipboard, dialog, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');

const debug = require('./debug');
const i18n = require('./i18n');
const settings = require('./settings');
const themes = require('./themes');

let shotWindow = null;
let ownerId = null;

function stamp() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

function defaultName() {
  return `GB-shot-${stamp()}.png`;
}

function defaultDir() {
  try {
    const chosen = settings.get('screenshot.dir');
    if (chosen && typeof chosen === 'string') return chosen;
  } catch (err) {
    /* a missing setting just means the default folder */
  }
  try {
    return app.getPath('downloads');
  } catch (err) {
    return app.getPath('pictures');
  }
}

function strings() {
  const keys = [
    'title', 'pen', 'arrow', 'rect', 'text', 'undo', 'copy', 'save', 'close',
    'colour', 'select', 'apply', 'cancel', 'copied', 'saved', 'hint', 'failed',
    'textPlaceholder', 'saving',
  ];
  const out = {};
  for (const key of keys) out[key] = i18n.t(`shot.${key}`);
  return out;
}

async function captureVisible(tab) {
  const image = await tab.webContents.capturePage();
  const size = image.getSize();
  return { mode: 'image', dataUrl: image.toDataURL(), width: size.width, height: size.height };
}

function close() {
  if (shotWindow && !shotWindow.isDestroyed()) shotWindow.close();
  shotWindow = null;
  ownerId = null;
}

function createWindow(entry) {
  const bounds = entry.win.getContentBounds();
  const theme = themes.payload();
  shotWindow = new BrowserWindow({
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    frame: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    show: false,
    backgroundColor: theme.tokens['--bg'],
    parent: entry.win,
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'annotator-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });
  shotWindow.setMenuBarVisibility(false);
  debug.attach(shotWindow.webContents, 'annotator');
  shotWindow.loadFile(path.join(__dirname, '..', 'annotator', 'index.html'));
  shotWindow.on('closed', () => {
    shotWindow = null;
    ownerId = null;
  });
  return shotWindow;
}

async function start(entry, mode) {
  const tab = entry && entry.tabs.active();
  if (!tab || !tab.webContents || tab.webContents.isDestroyed()) return { ok: false, error: 'no-tab' };
  if (shotWindow && !shotWindow.isDestroyed()) {
    shotWindow.focus();
    return { ok: true, already: true };
  }
  let capture;
  try {
    capture = await captureVisible(tab);
  } catch (err) {
    return { ok: false, error: String(err && err.message) };
  }
  if (!shotWindow || shotWindow.isDestroyed()) createWindow(entry);
  ownerId = entry.win.id;
  const payload = {
    ...capture,
    area: mode === 'area',
    lang: settings.get('language') === 'en' ? 'en' : 'ar',
    dir: defaultDir(),
    name: defaultName(),
    strings: strings(),
    theme: themes.payload(),
  };
  const send = () => {
    if (shotWindow && !shotWindow.isDestroyed()) shotWindow.webContents.send('shot:image', payload);
  };
  if (shotWindow.webContents.isLoading()) shotWindow.webContents.once('did-finish-load', send);
  else send();
  shotWindow.once('ready-to-show', () => shotWindow.show());
  if (!shotWindow.webContents.isLoading()) shotWindow.show();
  shotWindow.focus();
  return { ok: true };
}

function copy(dataUrl) {
  try {
    const image = nativeImage.createFromDataURL(String(dataUrl || ''));
    if (image.isEmpty()) return { ok: false, error: 'empty' };
    clipboard.writeImage(image);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: String(err && err.message) };
  }
}

async function save(dataUrl, suggestedName) {
  const parent = shotWindow && !shotWindow.isDestroyed() ? shotWindow : undefined;
  const result = await dialog.showSaveDialog(parent, {
    title: i18n.t('shot.title'),
    defaultPath: path.join(defaultDir(), suggestedName || defaultName()),
    filters: [{ name: 'PNG', extensions: ['png'] }],
  });
  if (result.canceled || !result.filePath) return { ok: false, canceled: true };
  try {
    const base64 = String(dataUrl || '').split(',')[1] || '';
    fs.writeFileSync(result.filePath, Buffer.from(base64, 'base64'));
    return { ok: true, path: result.filePath };
  } catch (err) {
    return { ok: false, error: String(err && err.message) };
  }
}

function ownerWindowId() {
  return ownerId;
}

module.exports = { start, copy, save, close, defaultName, defaultDir, ownerWindowId };
