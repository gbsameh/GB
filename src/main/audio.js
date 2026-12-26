'use strict';

// Per-tab audio: a volume for the tab, a master volume, a mute switch, and a
// level remembered per site.
//
// Chromium gives a browser only one audio switch per tab, mute. Volume is
// applied inside the page by the tab preload, which scales each media element;
// this module decides the numbers and keeps them, the preload applies them.
// Nothing here touches the network or the disk beyond the settings file.

const { app, webContents } = require('electron');
const settings = require('./settings');

const state = new Map(); // webContents id -> { host, volume, muted }
let installed = false;

function clamp01(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 1;
  if (number < 0) return 0;
  if (number > 1) return 1;
  return Math.round(number * 100) / 100;
}

// The site a level belongs to: the host without "www.", lower case, no port.
// GB's own pages and about:/data: have no site, so nothing is remembered for them.
function siteKey(url) {
  try {
    const parsed = new URL(String(url || ''));
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    return String(parsed.hostname || '')
      .replace(/^www\./i, '')
      .toLowerCase();
  } catch (err) {
    return '';
  }
}

function siteLevels() {
  const stored = settings.get('audio') || {};
  return stored.sites && typeof stored.sites === 'object' ? stored.sites : {};
}

// A remembered level, or null when the site has none.
function remembered(host) {
  if (!host) return null;
  const levels = siteLevels();
  if (!Object.prototype.hasOwnProperty.call(levels, host)) return null;
  return clamp01(levels[host]);
}

function remember(host, volume) {
  if (!host) return;
  const levels = Object.assign({}, siteLevels());
  levels[host] = clamp01(volume);
  settings.set('audio.sites', levels);
}

function forget(host) {
  if (!host) return;
  const levels = Object.assign({}, siteLevels());
  delete levels[host];
  settings.set('audio.sites', levels);
}

function master() {
  const stored = settings.get('audio') || {};
  return clamp01(stored.master === undefined ? 1 : stored.master);
}

function setMaster(value) {
  settings.set('audio.master', clamp01(value));
  for (const [id, entry] of state) applyById(id, entry);
  return master();
}

function normalize() {
  const stored = settings.get('audio') || {};
  return stored.normalize === true;
}

function setNormalize(value) {
  settings.set('audio.normalize', value === true);
  for (const [id, entry] of state) applyById(id, entry);
  return normalize();
}

// The gain a tab plays at: its own volume times the master, or zero when muted.
function gainFor(entry, masterVolume) {
  if (!entry || entry.muted) return 0;
  const level = clamp01(entry.volume);
  const masterLevel = masterVolume === undefined ? master() : clamp01(masterVolume);
  const product = level * masterLevel;
  return Math.round(product * 1000) / 1000;
}

function applyById(id, entry) {
  const contents = webContents.fromId(id);
  if (!contents || contents.isDestroyed()) return;
  const gain = gainFor(entry);
  try {
    contents.setAudioMuted(gain === 0);
  } catch (err) {
    /* a tab that is going away cannot be muted; nothing to do */
  }
  try {
    contents.send('audio:gain', { gain: gain, normalize: normalize() });
  } catch (err) {
    /* the page has no preload listening, which is fine */
  }
}

// Bring one tab in line with its site's remembered level. Called on navigation
// and when the mixer changes something.
function sync(contents) {
  if (!contents || contents.isDestroyed()) return null;
  const host = siteKey(contents.getURL());
  const existing = state.get(contents.id);
  let entry = existing;
  if (!entry || entry.host !== host) {
    const level = remembered(host);
    entry = { host: host, volume: level === null ? 1 : level, muted: level === 0 };
    state.set(contents.id, entry);
  }
  applyById(contents.id, entry);
  return entry;
}

function entryFor(contents) {
  if (!contents || contents.isDestroyed()) return null;
  return state.get(contents.id) || sync(contents);
}

function setVolume(contents, volume) {
  const entry = entryFor(contents);
  if (!entry) return null;
  entry.volume = clamp01(volume);
  if (entry.volume > 0) entry.muted = false;
  remember(entry.host, entry.volume);
  applyById(contents.id, entry);
  return entry;
}

function setMuted(contents, muted) {
  const entry = entryFor(contents);
  if (!entry) return null;
  entry.muted = muted === true;
  remember(entry.host, entry.muted ? 0 : entry.volume || 1);
  applyById(contents.id, entry);
  return entry;
}

function toggleMuted(contents) {
  const entry = entryFor(contents);
  if (!entry) return null;
  return setMuted(contents, !entry.muted);
}

// What the mixer shows for one tab.
function snapshot(contents) {
  const entry = entryFor(contents);
  if (!entry) return null;
  let audible = false;
  try {
    audible = contents.isCurrentlyAudible() === true;
  } catch (err) {
    audible = false;
  }
  return {
    host: entry.host,
    volume: entry.volume,
    muted: entry.muted,
    audible: audible,
    gain: gainFor(entry),
    master: master(),
    normalize: normalize(),
  };
}

function install() {
  if (installed) return;
  installed = true;
  // Every page view: a navigation may land on a site with a remembered level,
  // and a closed tab must not keep its entry.
  app.on('web-contents-created', (event, contents) => {
    if (!contents) return;
    contents.on('did-navigate', () => sync(contents));
    contents.on('did-navigate-in-page', () => sync(contents));
    contents.on('destroyed', () => state.delete(contents.id));
  });
}

module.exports = {
  install,
  siteKey,
  remembered,
  remember,
  forget,
  master,
  setMaster,
  normalize,
  setNormalize,
  gainFor,
  sync,
  entryFor,
  setVolume,
  setMuted,
  toggleMuted,
  snapshot,
  clamp01,
};
