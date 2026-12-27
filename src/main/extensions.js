'use strict';

// Experimental extensions: a folder with a manifest, loaded into GB.
//
// What this is: the Chromium extension engine Electron exposes. An unpacked
// extension is loaded into the browser session, so its content scripts run on
// the pages it asks for and its pages can be opened. What this is not: the
// Chrome Web Store, toolbar buttons wired into GB's own toolbar, or a promise
// that every extension works. The list, the switch and the removal are honest;
// the panel says what is missing rather than pretending.

const { BrowserWindow, app, dialog, session } = require('electron');
const extensionLog = require('./extension-log');
const fs = require('fs');
const path = require('path');

const MAX_ITEMS = 50;

function storePath() {
  return path.join(app.getPath('userData'), 'extensions.json');
}

function readStore() {
  try {
    const parsed = JSON.parse(fs.readFileSync(storePath(), 'utf8'));
    if (parsed && Array.isArray(parsed.items)) return parsed.items;
  } catch (err) {
    /* first run, or a damaged file */
  }
  return [];
}

function writeStore(items) {
  try {
    fs.writeFileSync(storePath(), JSON.stringify({ version: 1, items: items.slice(0, MAX_ITEMS) }, null, 2));
    return true;
  } catch (err) {
    console.error('[extensions] could not save the list', err && err.message);
    return false;
  }
}

function readManifest(dir) {
  try {
    const raw = fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch (err) {
    return null;
  }
}

function displayName(extension, manifest, dir) {
  const raw = (extension && extension.name) || (manifest && manifest.name) || '';
  const text = String(raw).trim();
  // An extension that localises its own name shows the placeholder to us; the
  // folder name is more use than "__MSG_appName__".
  if (!text || text.startsWith('__MSG_')) return path.basename(dir);
  return text.slice(0, 80);
}

function popupPath(manifest) {
  if (!manifest) return '';
  const action = manifest.action || manifest.browser_action || null;
  const popup = action && typeof action === 'object' ? action.default_popup : '';
  return typeof popup === 'string' ? popup : '';
}

function contentScriptCount(manifest) {
  const list = manifest && Array.isArray(manifest.content_scripts) ? manifest.content_scripts : [];
  return list.length;
}

// Electron 45 moved these onto session.extensions and deprecates the old
// spellings; both are supported so a different Electron build still works.
function api(ses) {
  const target = ses || session.defaultSession;
  return target.extensions && typeof target.extensions.loadExtension === 'function' ? target.extensions : target;
}

function loadedByPath() {
  const map = new Map();
  try {
    for (const extension of api().getAllExtensions()) map.set(extension.path, extension);
  } catch (err) {
    /* no session yet */
  }
  return map;
}

function entryFor(item, loaded) {
  const extension = loaded.get(item.path);
  const manifest = (extension && extension.manifest) || readManifest(item.path) || {};
  return {
    path: item.path,
    enabled: item.enabled === true,
    loaded: !!extension,
    missing: !fs.existsSync(item.path),
    id: extension ? extension.id : '',
    name: displayName(extension, manifest, item.path),
    version: String(manifest.version || ''),
    manifestVersion: Number(manifest.manifest_version) || 0,
    popup: popupPath(manifest),
    contentScripts: contentScriptCount(manifest),
    error: item.error || '',
    // What the extension reported to nobody: load-time permission warnings and
    // anything its pages wrote to their console.
    errorCount: extensionLog.countFor(extension ? extension.id : '', item.path),
    errors: extensionLog.forExtension(extension ? extension.id : '', item.path, 10),
  };
}

function list() {
  const loaded = loadedByPath();
  return readStore().map((item) => entryFor(item, loaded));
}

function save(items) {
  return writeStore(items.map((item) => ({ path: item.path, enabled: item.enabled === true, error: item.error || '' })));
}

function loadOne(dir) {
  try {
    const extension = api().loadExtension(dir, { allowFileAccess: true });
    return { ok: true, id: extension.id, name: extension.name };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
}

function unloadOne(dir) {
  const extension = loadedByPath().get(dir);
  if (!extension) return { ok: true };
  try {
    api().removeExtension(extension.id);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
}

function add(dir) {
  const folder = String(dir || '').trim();
  if (!folder) return { ok: false, error: 'no-folder' };
  if (!fs.existsSync(folder)) return { ok: false, error: 'missing' };
  if (!readManifest(folder)) return { ok: false, error: 'no-manifest' };
  const items = readStore();
  const existing = items.find((item) => item.path === folder);
  if (existing) {
    existing.enabled = true;
    existing.error = '';
    const loaded = loadOne(folder);
    if (!loaded.ok) existing.error = loaded.error;
    save(items);
    return { ok: loaded.ok, error: loaded.error || '', duplicate: true };
  }
  if (items.length >= MAX_ITEMS) return { ok: false, error: 'too-many' };
  const loaded = loadOne(folder);
  items.push({ path: folder, enabled: loaded.ok, error: loaded.error || '' });
  save(items);
  return { ok: loaded.ok, error: loaded.error || '', id: loaded.id || '' };
}

function setEnabled(dir, enabled) {
  const items = readStore();
  const item = items.find((entry) => entry.path === String(dir || ''));
  if (!item) return { ok: false, error: 'no-extension' };
  if (enabled) {
    const loaded = loadOne(item.path);
    item.enabled = loaded.ok;
    item.error = loaded.error || '';
    save(items);
    return { ok: loaded.ok, error: loaded.error || '' };
  }
  unloadOne(item.path);
  item.enabled = false;
  item.error = '';
  save(items);
  return { ok: true };
}

function remove(dir) {
  const key = String(dir || '');
  const items = readStore();
  const next = items.filter((item) => item.path !== key);
  if (next.length === items.length) return { ok: false, error: 'no-extension' };
  unloadOne(key);
  save(next);
  // The folder on disk is his; removing it from GB never deletes it.
  return { ok: true };
}

function loadAtStartup() {
  const items = readStore();
  let changed = false;
  for (const item of items) {
    if (item.enabled !== true) continue;
    const loaded = loadOne(item.path);
    const error = loaded.ok ? '' : loaded.error;
    if (error !== (item.error || '')) {
      item.error = error;
      changed = true;
    }
  }
  if (changed) save(items);
}

function popupUrl(dir) {
  const loaded = loadedByPath().get(String(dir || ''));
  if (!loaded) return '';
  const manifest = loaded.manifest || {};
  const popup = popupPath(manifest);
  if (!popup) return '';
  return 'chrome-extension://' + loaded.id + '/' + popup.replace(/^\//, '');
}

function openPopup(dir, parent) {
  const url = popupUrl(dir);
  if (!url) return { ok: false, error: 'no-popup' };
  const win = new BrowserWindow({
    width: 420,
    height: 620,
    parent: parent && !parent.isDestroyed() ? parent : undefined,
    title: 'GB',
    autoHideMenuBar: true,
    backgroundColor: '#0f1218',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // An extension page gets chrome.downloads from here: Electron's engine
      // does not implement it, and a download manager is the first thing an
      // extension in this browser wants.
      preload: path.join(__dirname, '..', 'preload', 'extension-downloads-preload.js'),
    },
  });
  win.loadURL(url).catch((err) => console.error('[extensions] popup failed', err && err.message));
  return { ok: true, url };
}

async function pickFolder(parent) {
  const result = await dialog.showOpenDialog(parent && !parent.isDestroyed() ? parent : undefined, {
    title: 'Extension folder',
    properties: ['openDirectory'],
  });
  if (!result || result.canceled || !result.filePaths || !result.filePaths.length) return { ok: false, error: 'canceled' };
  return add(result.filePaths[0]);
}

module.exports = {
  list,
  log: extensionLog,
  add,
  setEnabled,
  remove,
  loadAtStartup,
  popupUrl,
  openPopup,
  pickFolder,
  readManifest,
};
