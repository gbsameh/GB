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

// A hard ceiling on a whole-page shot. A page that reports a wild height must
// not be allowed to fill memory with a picture nobody can read anyway.
const MAX_PAGE_HEIGHT = 16000;

let shotWindow = null;
let ownerId = null;
let lastCapture = null;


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

// A picture of nothing is either one flat colour or transparent all the way
// through. Both happen: a surface the compositor never drew is transparent, a
// window that was not painted yet is white. Sampling a grid catches both, where
// a single stray pixel (a scrollbar edge) must not pass as content.
function looksEmpty(image) {
  try {
    const size = image.getSize();
    if (!size.width || !size.height) return true;
    const bitmap = image.getBitmap();
    if (!bitmap || !bitmap.length) return true;
    let min = 255;
    let max = 0;
    let opaque = 0;
    let samples = 0;
    for (let gy = 0; gy < 24; gy += 1) {
      for (let gx = 0; gx < 24; gx += 1) {
        const x = Math.floor((size.width - 1) * (gx / 23));
        const y = Math.floor((size.height - 1) * (gy / 23));
        const at = (y * size.width + x) * 4;
        samples += 1;
        if (bitmap[at + 3] > 8) opaque += 1;
        const value = bitmap[at] + bitmap[at + 1] + bitmap[at + 2];
        if (value < min) min = value;
        if (value > max) max = value;
      }
    }
    if (opaque / samples < 0.05) return true;
    return max - min < 6;
  } catch (err) {
    return false;
  }
}

async function pageMetrics(tab) {
  return tab.webContents.executeJavaScript(
    `(() => ({
       h: Math.max(document.documentElement.scrollHeight, document.body ? document.body.scrollHeight : 0),
       w: Math.max(document.documentElement.scrollWidth, window.innerWidth),
       vh: window.innerHeight,
       vw: window.innerWidth,
       y: window.scrollY,
     }))()`,
  );
}

// The renderer's own full-page path: one picture of the whole content box,
// drawn beyond the viewport, so nothing has to be scrolled or stitched.
async function captureWholePage(tab) {
  const wc = tab.webContents;
  const metrics = await pageMetrics(tab);
  const wanted = Math.max(metrics.h, 1);
  const height = Math.min(wanted, MAX_PAGE_HEIGHT);
  const capped = height < wanted;
  const width = Math.max(1, Math.min(metrics.w, 8000));
  const dbg = wc.debugger;
  let attached = false;
  try {
    if (!dbg.isAttached()) {
      dbg.attach('1.3');
      attached = true;
    }
    await dbg.sendCommand('Page.enable');
    const result = await dbg.sendCommand('Page.captureScreenshot', {
      format: 'png',
      captureBeyondViewport: true,
      fromSurface: true,
      clip: { x: 0, y: 0, width, height, scale: 1 },
    });
    if (!result || !result.data) return null;
    const image = nativeImage.createFromDataURL(`data:image/png;base64,${result.data}`);
    const size = image.getSize();
    console.log('[shot-full] cdp', size.width, 'x', size.height, 'page', metrics.h, 'flat', looksEmpty(image));
    // The picture has to be as tall as the page, and it has to have something in it.
    if (size.height < Math.min(metrics.h, MAX_PAGE_HEIGHT) - 2) return null;
    if (looksEmpty(image)) return null;
    return { mode: 'image', full: true, capped, pageHeight: wanted, dataUrl: image.toDataURL(), width: size.width, height: size.height };
  } catch (err) {
    console.log('[shot-full] cdp failed', String(err && err.message));
    return null;
  } finally {
    if (attached && dbg.isAttached()) {
      try {
        dbg.detach();
      } catch (err) {
        /* nothing to do: the page is going away anyway */
      }
    }
  }
}

// The fallback: scroll in viewport-sized steps and let the annotator stitch the
// frames. Slower and it can show a seam, but it is the path that works when the
// renderer refuses to draw beyond the viewport.
async function captureInFrames(tab) {
  const wc = tab.webContents;
  const metrics = await pageMetrics(tab);
  const total = Math.min(Math.max(metrics.h, 1), MAX_PAGE_HEIGHT);
  const frames = [];
  let y = 0;
  for (let guard = 0; guard < 80; guard += 1) {
    await wc.executeJavaScript(`window.scrollTo(0, ${y})`);
    await wc.executeJavaScript('new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))');
    await new Promise((resolve) => setTimeout(resolve, 260));
    const image = await wc.capturePage();
    const size = image.getSize();
    const at = await wc.executeJavaScript('window.scrollY');
    if (looksEmpty(image)) {
      console.log('[shot-full] a frame came back empty at', at);
      await wc.executeJavaScript(`window.scrollTo(0, ${metrics.y})`).catch(() => {});
      return null;
    }
    frames.push({ dataUrl: image.toDataURL(), y: at, width: size.width, height: size.height });
    if (at + metrics.vh >= total) break;
    if (at + metrics.vh <= y) break;
    y = at + metrics.vh;
  }
  await wc.executeJavaScript(`window.scrollTo(0, ${metrics.y})`).catch(() => {});
  console.log('[shot-full] frames', frames.length, 'page', metrics.h);
  const width = frames.length ? frames[0].width : 0;
  if (!frames.length) return null;
  return { mode: 'frames', frames, width, height: total };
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
    capture = null;
    if (mode === 'full') capture = await captureWholePage(tab);
    if (!capture && mode === 'full') capture = await captureInFrames(tab);
    if (!capture) capture = await captureVisible(tab);
  } catch (err) {
    return { ok: false, error: String(err && err.message) };
  }
  lastCapture = capture;
  // Asked for the whole page and did not get it: say so in the window rather
  // than let the visible part pass for the whole thing.
  const partial = mode === 'full' && capture.mode === 'image' && capture.full !== true;
  if (!shotWindow || shotWindow.isDestroyed()) createWindow(entry);
  ownerId = entry.win.id;
  // The picture crosses to the window as bytes, not as a base64 string: a
  // whole-page shot is megabytes, and the string form did not survive the trip
  // (the canvas stayed empty while the capture itself was fine).
  const bytes = capture.mode === 'image' ? Buffer.from(String(capture.dataUrl || '').split(',')[1] || '', 'base64') : null;
  const payload = {
    ...capture,
    bytes,
    dataUrl: null,
    area: mode === 'area',
    partial,
    capped: capture.capped === true,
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

module.exports = { start, copy, save, close, defaultName, defaultDir, ownerWindowId, lastCapture: () => lastCapture };
