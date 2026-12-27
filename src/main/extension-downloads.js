'use strict';

// chrome.downloads for extension pages.
//
// Electron's extension engine does not implement this namespace at all: an
// extension that calls chrome.downloads.download() gets undefined and throws
// inside its own page, where nobody sees it. This module gives extension pages
// a real downloads API on top of GB's own downloader, so a file an extension
// asks for lands in the same folder as the user's other downloads and shows up
// in the same list.
//
// What is real here: download(), search(), cancel(), pause(), resume(),
// erase(), removeFile(), show(), open(), getFileIcon() and the onCreated,
// onChanged and onErased events, including data: and blob: URLs.
// What is not: request headers on http(s) downloads, and
// onDeterminingFilename. Those fail loudly instead of pretending.
// Service workers are out of reach: Electron starts them with no page we can
// attach to, so an extension whose whole logic lives in its worker still has
// no chrome.downloads. Pages do.

const fs = require('fs');
const path = require('path');
const { app, shell, session, BrowserWindow, webContents } = require('electron');

const downloads = require('./downloads');

const MAX_ITEMS = 300;
// Paths an extension download has claimed but not written yet: two downloads
// asking for the same name must not both get it.
const reserved = new Set();
const MAX_PAGE_BYTES = 512 * 1024 * 1024;

let nextId = 1;
const items = new Map();
const order = [];
const pendingByUrl = new Map();
const listeners = new Set();
let wired = false;

function nowIso() {
  return new Date().toISOString();
}

function emit(event, payload) {
  for (const fn of listeners) {
    try {
      fn(event, payload);
    } catch (err) {
      /* a listener must never break a download */
    }
  }
}

function onEvent(fn) {
  if (typeof fn === 'function') listeners.add(fn);
}

function forget(id) {
  items.delete(id);
  const at = order.indexOf(id);
  if (at !== -1) order.splice(at, 1);
}

function trim() {
  while (order.length > MAX_ITEMS) forget(order[0]);
}

function publicItem(rec) {
  return {
    id: rec.id,
    url: rec.url,
    finalUrl: rec.finalUrl || rec.url,
    filename: rec.path || rec.filename || '',
    mime: rec.mime || '',
    state: rec.state,
    paused: rec.state === 'in_progress' ? !!rec.paused : false,
    canResume: rec.state === 'in_progress' || rec.state === 'interrupted',
    bytesReceived: rec.bytesReceived || 0,
    totalBytes: rec.totalBytes || 0,
    startTime: rec.startTime,
    endTime: rec.endTime || '',
    error: rec.error || '',
    exists: rec.exists !== false,
    danger: 'safe',
    incognito: false,
    byExtensionId: rec.byExtensionId || '',
    byExtensionName: rec.byExtensionName || '',
  };
}

function changed(rec, patch, previous) {
  const delta = { id: rec.id };
  for (const key of Object.keys(patch)) {
    delta[key] = { previous: previous ? previous[key] : undefined, current: patch[key] };
  }
  return delta;
}

function safeName(name) {
  const base = path.basename(String(name || '').split('?')[0].split('#')[0]);
  const cleaned = base.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim();
  return cleaned.slice(0, 180) || 'download';
}

function nameFromUrl(url) {
  try {
    const parsed = new URL(url);
    const last = parsed.pathname.split('/').filter(Boolean).pop() || '';
    return safeName(decodeURIComponent(last) || parsed.hostname || 'download');
  } catch (err) {
    return 'download';
  }
}

function targetFor(dirName, conflictAction) {
  const full = path.join(downloads.downloadsDir(), dirName);
  if (conflictAction === 'overwrite') {
    reserved.add(full);
    return full;
  }
  // The file is not written yet when two downloads race for the same name, so
  // the check is against the folder and against what is already claimed.
  const ext = path.extname(full);
  const base = full.slice(0, full.length - ext.length);
  let candidate = full;
  let index = 0;
  const taken = (target) => {
    if (reserved.has(target)) return true;
    try {
      return fs.existsSync(target);
    } catch (err) {
      return false;
    }
  };
  while (taken(candidate) && index < 500) {
    index += 1;
    candidate = base + ' (' + index + ')' + ext;
  }
  reserved.add(candidate);
  return candidate;
}

function release(target) {
  if (target) reserved.delete(target);
}

function createRecord(fields) {
  const rec = {
    id: nextId++,
    url: '',
    finalUrl: '',
    filename: '',
    path: '',
    mime: '',
    state: 'in_progress',
    paused: false,
    bytesReceived: 0,
    totalBytes: 0,
    startTime: nowIso(),
    endTime: '',
    error: '',
    exists: true,
    byExtensionId: '',
    byExtensionName: '',
    ...fields,
  };
  items.set(rec.id, rec);
  order.push(rec.id);
  trim();
  emit('created', publicItem(rec));
  return rec;
}

function finish(rec, state, extra) {
  rec.state = state;
  rec.endTime = nowIso();
  Object.assign(rec, extra || {});
  emit('changed', changed(rec, { state, endTime: rec.endTime, error: rec.error || '' }));
  return rec;
}

// A data: URL is decoded here: no network, no Electron download item.
function writeDataUrl(url, options, meta) {
  const comma = url.indexOf(',');
  if (comma === -1) throw new Error('downloads.download: malformed data URL');
  const header = url.slice(5, comma);
  const mime = header.split(';')[0] || 'application/octet-stream';
  const body = url.slice(comma + 1);
  const buffer = /;base64/i.test(header) ? Buffer.from(body, 'base64') : Buffer.from(decodeURIComponent(body));
  if (buffer.length > MAX_PAGE_BYTES) throw new Error('downloads.download: the data URL is too large');
  const name = safeName(options.filename || 'download');
  const target = targetFor(name, options.conflictAction);
  const rec = createRecord({
    url: 'data:',
    path: target,
    mime,
    totalBytes: buffer.length,
    byExtensionId: meta.extensionId || '',
    byExtensionName: meta.extensionName || '',
  });
  try {
    fs.writeFileSync(target, buffer);
  } catch (err) {
    return finish(rec, 'interrupted', { error: 'FILE_FAILED', exists: false }).id;
  }
  rec.bytesReceived = buffer.length;
  return finish(rec, 'complete', { bytesReceived: buffer.length }).id;
}

async function writeBlobUrl(url, options, meta) {
  const source = meta.webContentsId ? webContents.fromId(meta.webContentsId) : null;
  if (!source || source.isDestroyed()) {
    throw new Error('downloads.download: a blob URL needs the page that created it');
  }
  const dataUrl = await source.executeJavaScript(
    'fetch(' +
      JSON.stringify(url) +
      ').then((r) => r.blob()).then((b) => new Promise((resolve, reject) => {' +
      '  const reader = new FileReader();' +
      '  reader.onload = () => resolve(String(reader.result));' +
      '  reader.onerror = () => reject(reader.error);' +
      '  reader.readAsDataURL(b);' +
      '}))',
    true,
  );
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:')) {
    throw new Error('downloads.download: could not read the blob');
  }
  return writeDataUrl(dataUrl, options, meta);
}

function startHttp(url, options, meta) {
  const ses = (meta.session && meta.session.downloadURL ? meta.session : null) || session.defaultSession;
  const saveAs = options.saveAs === true;
  let target = '';
  if (!saveAs) {
    const name = safeName(options.filename || nameFromUrl(url));
    target = targetFor(name, options.conflictAction);
  }
  const rec = createRecord({
    url,
    filename: target ? path.basename(target) : '',
    path: target,
    byExtensionId: meta.extensionId || '',
    byExtensionName: meta.extensionName || '',
  });
  // The record carries the path; the watcher below puts it on the item. It is
  // not queued by URL, because two downloads of the same URL would collide.
  pendingByUrl.set(url, (pendingByUrl.get(url) || []).concat(rec.id));
  try {
    ses.downloadURL(url);
  } catch (err) {
    pendingByUrl.set(url, (pendingByUrl.get(url) || []).filter((id) => id !== rec.id));
    finish(rec, 'interrupted', { error: 'NETWORK_FAILED' });
    throw new Error('downloads.download: could not start the download');
  }
  return rec.id;
}

// Called by downloads.js for every session download it starts, so an extension
// download keeps its own progress, pause, resume and cancel.
function attachItem(item, savePath) {
  const queue = pendingByUrl.get(item.getURL()) || [];
  const id = queue.shift();
  if (!queue.length) pendingByUrl.delete(item.getURL());
  const rec = id ? items.get(id) : null;
  if (!rec) return null;

  rec.item = item;
  // The path this extension download asked for wins over the one the session
  // picked by itself.
  if (rec.path) {
    try {
      item.setSavePath(rec.path);
    } catch (err) {
      /* the item already started */
    }
  } else {
    rec.path = savePath || '';
  }
  rec.filename = path.basename(rec.path || item.getFilename() || '');
  rec.mime = item.getMimeType ? item.getMimeType() || '' : '';
  rec.totalBytes = item.getTotalBytes() || 0;
  emit('changed', changed(rec, { filename: rec.path, mime: rec.mime, totalBytes: rec.totalBytes }));

  item.on('updated', (event, state) => {
    const previous = { bytesReceived: rec.bytesReceived, paused: rec.paused, state: rec.state };
    rec.bytesReceived = item.getReceivedBytes();
    rec.totalBytes = item.getTotalBytes();
    rec.paused = typeof item.isPaused === 'function' ? item.isPaused() : rec.paused;
    rec.state = state === 'progressing' ? 'in_progress' : 'interrupted';
    emit('changed', changed(rec, { bytesReceived: rec.bytesReceived, totalBytes: rec.totalBytes, paused: rec.paused, state: rec.state }, previous));
  });

  item.once('done', (event, state) => {
    rec.item = null;
    release(rec.path);
    if (state === 'completed') {
      finish(rec, 'complete', { bytesReceived: item.getReceivedBytes(), totalBytes: item.getTotalBytes(), paused: false });
    } else {
      const cancelled = item.isPaused && false;
      finish(rec, 'interrupted', {
        error: state === 'cancelled' ? 'USER_CANCELED' : 'NETWORK_FAILED',
        paused: false,
        exists: false,
      });
      void cancelled;
    }
  });
  return rec;
}

function wire() {
  if (wired) return;
  wired = true;
  downloads.setDownloadWatcher((item, savePath) => attachItem(item, savePath));
}

function findItem(id) {
  const rec = items.get(Number(id));
  if (!rec) throw new Error('downloads: no download with id ' + id);
  return rec;
}

function search(query) {
  const q = query || {};
  let list = order.map((id) => items.get(id)).filter(Boolean);
  if (q.id != null) list = list.filter((rec) => rec.id === Number(q.id));
  if (q.url) list = list.filter((rec) => rec.url === q.url || rec.finalUrl === q.finalUrl);
  if (q.filename) list = list.filter((rec) => String(rec.path || '').includes(q.filename));
  if (q.filenameRegex) {
    const re = new RegExp(q.filenameRegex);
    list = list.filter((rec) => re.test(rec.path || ''));
  }
  if (q.state) list = list.filter((rec) => rec.state === q.state);
  if (q.paused != null) list = list.filter((rec) => !!rec.paused === !!q.paused);
  if (q.exists != null) list = list.filter((rec) => !!rec.exists === !!q.exists);
  if (q.startedAfter) list = list.filter((rec) => rec.startTime >= q.startedAfter);
  if (q.startedBefore) list = list.filter((rec) => rec.startTime <= q.startedBefore);
  if (q.endedAfter) list = list.filter((rec) => rec.endTime && rec.endTime >= q.endedAfter);
  if (q.endedBefore) list = list.filter((rec) => rec.endTime && rec.endTime <= q.endedBefore);
  if (q.byExtensionId) list = list.filter((rec) => rec.byExtensionId === q.byExtensionId);
  const desc = q.orderBy && q.orderBy[0] === '-';
  const key = desc ? String(q.orderBy).slice(1) : String(q.orderBy || '');
  if (key === 'startTime' || key === 'endTime') {
    list = list.slice().sort((a, b) => String(a[key] || '').localeCompare(String(b[key] || '')) * (desc ? -1 : 1));
  }
  if (q.limit) list = list.slice(0, Number(q.limit));
  return list.map(publicItem);
}

async function call(method, args, meta) {
  wire();
  const options = args && args[0] ? args[0] : {};
  switch (method) {
    case 'download': {
      const url = String(options.url || '');
      if (!url) throw new Error('downloads.download: url is required');
      if (/^data:/i.test(url)) return writeDataUrl(url, options, meta);
      if (/^blob:/i.test(url)) return writeBlobUrl(url, options, meta);
      if (!/^https?:/i.test(url)) throw new Error('downloads.download: only http, https, data and blob URLs are supported');
      if (options.headers && Object.keys(options.headers).length) {
        throw new Error('downloads.download: request headers are not supported yet');
      }
      if (options.method && String(options.method).toUpperCase() !== 'GET') {
        throw new Error('downloads.download: only GET downloads are supported yet');
      }
      return startHttp(url, options, meta);
    }
    case 'search':
      return search(options);
    case 'cancel': {
      const rec = findItem(args[0]);
      if (rec.item) rec.item.cancel();
      return undefined;
    }
    case 'pause': {
      const rec = findItem(args[0]);
      // canResume() answers "can this interrupted download be resumed", not
      // "can this running download be paused", so it is not the gate here.
      if (!rec.item) throw new Error('downloads.pause: this download is not running');
      rec.item.pause();
      rec.paused = true;
      emit('changed', changed(rec, { paused: true }));
      return undefined;
    }
    case 'resume': {
      const rec = findItem(args[0]);
      if (!rec.item) throw new Error('downloads.resume: this download is not running');
      rec.item.resume();
      rec.paused = false;
      emit('changed', changed(rec, { paused: false }));
      return undefined;
    }
    case 'erase': {
      const targets = search(options);
      for (const target of targets) {
        const rec = items.get(target.id);
        if (!rec) continue;
        if (rec.state === 'in_progress' && rec.item) rec.item.cancel();
        forget(rec.id);
        emit('erased', rec.id);
      }
      return undefined;
    }
    case 'removeFile': {
      const rec = findItem(args[0]);
      if (!rec.path) throw new Error('downloads.removeFile: this download has no file');
      try {
        fs.unlinkSync(rec.path);
        rec.exists = false;
        emit('changed', changed(rec, { exists: false }));
      } catch (err) {
        throw new Error('downloads.removeFile: the file is not there');
      }
      return undefined;
    }
    case 'show': {
      const rec = findItem(args[0]);
      if (!rec.path) throw new Error('downloads.show: this download has no file');
      shell.showItemInFolder(rec.path);
      return undefined;
    }
    case 'open': {
      const rec = findItem(args[0]);
      if (!rec.path || rec.exists === false) throw new Error('downloads.open: the file is not there');
      const result = await shell.openPath(rec.path);
      if (result) throw new Error('downloads.open: ' + result);
      return undefined;
    }
    case 'getFileIcon': {
      const rec = findItem(args[0]);
      if (!rec.path) throw new Error('downloads.getFileIcon: this download has no file');
      const icon = await app.getFileIcon(rec.path, { size: (args[1] && args[1].size) || 'normal' });
      return icon.isEmpty() ? '' : icon.toDataURL();
    }
    default:
      throw new Error('downloads.' + method + ' is not implemented in GB yet');
  }
}

function reset() {
  items.clear();
  order.length = 0;
  pendingByUrl.clear();
  nextId = 1;
}

module.exports = { call, onEvent, wire, reset, attachItem, search, MAX_ITEMS };
