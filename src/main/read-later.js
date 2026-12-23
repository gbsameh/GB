'use strict';

// Read later: a real offline copy of a page.
//
// Saving uses Electron's own savePage with HTMLComplete, which writes the page
// and the resources it needs into one folder. Opening it later loads that local
// file, so it reads with the network off. The visible text is also stored, so
// the list can be searched without opening anything.
//
// Everything stays on this machine: the snapshots live in the app's data
// folder, and nothing is uploaded.

const fs = require('fs');
const path = require('path');
const { app } = require('electron');

const store = require('./store');

const MAX_TEXT = 20000;

function rootDir() {
  const dir = path.join(app.getPath('userData'), 'read-later');
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch (err) {
    /* the folder exists, or the app cannot write: saving will report it */
  }
  return dir;
}

function removeDir(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch (err) {
    /* nothing to remove */
  }
}

// Saves the page shown in this tab and records it in the store.
async function save(entry, tab) {
  const target = tab || (entry && entry.tabs.active());
  if (!entry || !target || !target.webContents || target.webContents.isDestroyed()) {
    return { ok: false, error: 'no-tab' };
  }
  const url = target.url || '';
  if (!/^https?:/i.test(url)) return { ok: false, error: 'bad-url' };

  let text = '';
  try {
    text = await target.webContents.executeJavaScript(
      'document.body ? document.body.innerText : ""',
      true
    );
  } catch (err) {
    text = '';
  }

  const id = 'rl-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7);
  const dir = path.join(rootDir(), id);
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch (err) {
    return { ok: false, error: 'write-failed' };
  }
  const file = path.join(dir, 'index.html');
  try {
    await target.webContents.savePage(file, 'HTMLComplete');
  } catch (err) {
    removeDir(dir);
    return { ok: false, error: 'save-failed' };
  }

  const record = store.addReadLater({
    id: id,
    url: url,
    title: target.title || url,
    path: file,
    text: String(text || '').slice(0, MAX_TEXT),
  });
  return { ok: true, item: record };
}

function list() {
  return store.readLaterList();
}

function search(query) {
  const needle = String(query || '').trim().toLowerCase();
  const items = store.readLaterList();
  if (!needle) return items;
  return items.filter((item) => {
    const haystack = (item.title + ' ' + item.url + ' ' + (item.text || '')).toLowerCase();
    return haystack.indexOf(needle) !== -1;
  });
}

function open(entry, id) {
  const item = store.findReadLater(id);
  if (!item) return { ok: false, error: 'not-found' };
  if (!fs.existsSync(item.path)) return { ok: false, error: 'missing-file' };
  if (entry && entry.tabs) entry.tabs.create({ url: 'file://' + item.path.split(path.sep).join('/'), activate: true });
  return { ok: true, item: item };
}

function remove(id) {
  const item = store.findReadLater(id);
  if (!item) return { ok: false, error: 'not-found' };
  removeDir(path.dirname(item.path));
  store.removeReadLater(id);
  return { ok: true };
}

function status() {
  const items = store.readLaterList();
  let bytes = 0;
  for (const item of items) {
    try {
      bytes += fs.statSync(item.path).size;
    } catch (err) {
      /* the file may be gone */
    }
  }
  return { count: items.length, bytes: bytes, dir: rootDir() };
}

module.exports = { save, list, search, open, remove, status, rootDir };
