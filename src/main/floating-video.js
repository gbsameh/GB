'use strict';

// A separate, always-on-top window that plays the video of the current tab,
// plus a bridge to the browser's own document picture-in-picture.

const { BrowserWindow } = require('electron');
const path = require('path');

const settings = require('./settings');

const openPlayers = new Set();

// Runs inside the page: find the biggest video element and describe it.
const PROBE = `(() => {
  const videos = Array.from(document.querySelectorAll('video'));
  if (!videos.length) return { ok: false, reason: 'no-video' };
  const ranked = videos
    .map((v) => ({ v, area: (v.clientWidth || 0) * (v.clientHeight || 0) }))
    .sort((a, b) => b.area - a.area);
  const video = ranked[0].v;
  const src = video.currentSrc || video.src || '';
  const source = video.querySelector('source');
  return {
    ok: true,
    src: src || (source ? source.src : ''),
    poster: video.poster || '',
    title: document.title || '',
    currentTime: Number(video.currentTime) || 0,
    duration: Number.isFinite(video.duration) ? video.duration : null,
    paused: !!video.paused,
    width: video.videoWidth || 0,
    height: video.videoHeight || 0,
  };
})()`;

// Runs inside the page: hand the video element to the native picture-in-picture
// window. Chromium moves the element itself, so streams (MSE/blob) keep playing.
const NATIVE_PIP = `(async () => {
  if (!('documentPictureInPicture' in window)) return { ok: false, reason: 'unsupported' };
  const videos = Array.from(document.querySelectorAll('video'));
  if (!videos.length) return { ok: false, reason: 'no-video' };
  const video = videos
    .map((v) => ({ v, area: (v.clientWidth || 0) * (v.clientHeight || 0) }))
    .sort((a, b) => b.area - a.area)[0].v;
  const width = Math.max(320, Math.round(video.clientWidth || 640));
  const height = Math.max(180, Math.round(video.clientHeight || 360));
  const pip = await documentPictureInPicture.requestWindow({ width, height });
  const style = pip.document.createElement('style');
  style.textContent = 'html,body{margin:0;height:100%;background:#000;overflow:hidden}video{width:100%;height:100%;object-fit:contain;background:#000}';
  pip.document.head.appendChild(style);
  const placeholder = document.createComment('gb-pip');
  video.parentNode && video.parentNode.insertBefore(placeholder, video);
  pip.document.body.appendChild(video);
  const restore = () => {
    try {
      if (placeholder.parentNode) placeholder.parentNode.replaceChild(video, placeholder);
      else document.body.appendChild(video);
    } catch (err) {}
  };
  pip.addEventListener('pagehide', restore);
  return { ok: true };
})().catch((err) => ({ ok: false, reason: 'error', message: String((err && err.message) || err) }))`;

async function probe(webContents) {
  if (!webContents || webContents.isDestroyed()) return { ok: false, reason: 'no-page' };
  try {
    return await webContents.executeJavaScript(PROBE, true);
  } catch (err) {
    return { ok: false, reason: 'error', message: String((err && err.message) || err) };
  }
}

async function openFloating(webContents, options = {}) {
  const info = await probe(webContents);
  if (!info || !info.ok) return { ok: false, reason: (info && info.reason) || 'no-video' };

  const src = String(info.src || '');
  if (!src || /^blob:/i.test(src) || /^mediasource:/i.test(src)) {
    // A MediaSource stream lives in the page's memory; only the native
    // picture-in-picture window can carry it.
    return { ok: false, reason: 'stream', info };
  }

  const width = Math.min(1280, Math.max(400, Math.round(info.width || 640)));
  const height = Math.min(900, Math.max(240, Math.round((width * 9) / 16)));

  const player = new BrowserWindow({
    width,
    height,
    minWidth: 320,
    minHeight: 180,
    frame: false,
    show: false,
    backgroundColor: '#0b0d12',
    title: info.title || 'GB',
    alwaysOnTop: settings.get('floatingVideo.alwaysOnTop') !== false,
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'player-preload.js'),
      session: webContents.session,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
      autoplayPolicy: 'no-user-gesture-required',
    },
  });

  player.setAlwaysOnTop(settings.get('floatingVideo.alwaysOnTop') !== false, 'floating');
  player.loadFile(path.join(__dirname, '..', 'floating', 'player.html'), {
    query: {
      src,
      t: String(Math.max(0, Math.round(info.currentTime || 0))),
      title: info.title || '',
      poster: info.poster || '',
    },
  });
  player.once('ready-to-show', () => player.show());
  player.on('closed', () => openPlayers.delete(player.id));
  openPlayers.add(player.id);

  return { ok: true, info };
}

async function nativePictureInPicture(webContents) {
  if (!webContents || webContents.isDestroyed()) return { ok: false, reason: 'no-page' };
  try {
    // userGesture: true gives the page the transient activation that
    // documentPictureInPicture.requestWindow() requires.
    const result = await webContents.executeJavaScript(NATIVE_PIP, true);
    return result && typeof result === 'object' ? result : { ok: false, reason: 'error' };
  } catch (err) {
    return { ok: false, reason: 'error', message: String((err && err.message) || err) };
  }
}

// Keep an open floating window in step when the theme or mode changes.
function broadcastTheme(payload) {
  for (const id of openPlayers) {
    const win = BrowserWindow.fromId(id);
    if (!win || win.isDestroyed()) continue;
    try {
      win.webContents.send('gb:theme', payload);
    } catch (err) {
      /* window is closing */
    }
  }
}

function closeAll() {
  for (const id of Array.from(openPlayers)) {
    const win = BrowserWindow.fromId(id);
    if (win && !win.isDestroyed()) win.close();
  }
  openPlayers.clear();
}

module.exports = { openFloating, nativePictureInPicture, probe, closeAll, broadcastTheme };
