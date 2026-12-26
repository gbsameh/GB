'use strict';

// One store for bookmarks and history, in the app's user-data folder.
//
// Rules:
//   - one file, written atomically (temp file then rename), so a crash never
//     leaves half a JSON document behind
//   - size caps, so the file cannot grow without bound
//   - a corrupt file is moved aside, not deleted, and the app starts empty
//     instead of refusing to open

const { app } = require('electron');
const privacy = require('./privacy');
const fs = require('fs');
const path = require('path');

const HISTORY_CAP = 5000;
const BOOKMARK_CAP = 3000;
const MAX_BYTES = 8 * 1024 * 1024;

const DEFAULT_FOLDER = 'f-default';

let data = null;
let filePath = '';
let recovered = '';
let dirty = false;
let writeTimer = null;

function emptyState() {
  return {
    version: 1,
    folders: [{ id: DEFAULT_FOLDER, name: 'Bookmarks', order: 0, builtin: true }],
    bookmarks: [],
    workspaces: [],
    readLater: [],
    history: [],
    nextId: 1,
  };
}

function storeFile() {
  if (filePath) return filePath;
  try {
    filePath = path.join(app.getPath('userData'), 'store.json');
  } catch (err) {
    filePath = path.join(app.getPath('home'), '.gb-store.json');
  }
  return filePath;
}

function normalise(raw) {
  const base = emptyState();
  if (!raw || typeof raw !== 'object') return base;
  const folders = Array.isArray(raw.folders)
    ? raw.folders
        .filter((item) => item && typeof item.id === 'string' && typeof item.name === 'string')
        .slice(0, 500)
    : [];
  const bookmarks = Array.isArray(raw.bookmarks)
    ? raw.bookmarks
        .filter((item) => item && typeof item.url === 'string' && /^https?:|^file:|^ftp:/i.test(item.url))
        .slice(0, BOOKMARK_CAP)
    : [];
  const history = Array.isArray(raw.history)
    ? raw.history
        .filter((item) => item && typeof item.url === 'string' && /^https?:|^file:/i.test(item.url))
        .slice(0, HISTORY_CAP)
    : [];
  const workspaces = Array.isArray(raw.workspaces)
    ? raw.workspaces
        .filter((item) => item && typeof item.name === 'string' && Array.isArray(item.tabs))
        .slice(0, 200)
        .map((item) => ({
          id: String(item.id || ''),
          name: String(item.name).slice(0, 80),
          createdAt: Number(item.createdAt) || Date.now(),
          updatedAt: Number(item.updatedAt) || Number(item.createdAt) || Date.now(),
          tabs: item.tabs
            .filter((tab) => tab && typeof tab.url === 'string' && /^https?:|^file:|^gb:/i.test(tab.url))
            .slice(0, 60)
            .map((tab) => ({ url: String(tab.url).slice(0, 4096), title: String(tab.title || '').slice(0, 300) })),
        }))
        .filter((item) => item.id && item.name)
    : [];
  const readLater = Array.isArray(raw.readLater)
    ? raw.readLater
        .filter((item) => item && typeof item.path === 'string' && typeof item.url === 'string')
        .slice(0, 500)
        .map((item) => ({
          id: String(item.id || ''),
          url: String(item.url).slice(0, 4096),
          title: String(item.title || item.url).slice(0, 300),
          path: String(item.path),
          text: String(item.text || '').slice(0, 20000),
          savedAt: Number(item.savedAt) || Date.now(),
        }))
        .filter((item) => item.id)
    : [];
  const state = {
    version: 1,
    folders: folders.length ? folders : base.folders,
    bookmarks,
    workspaces,
    readLater,
    history,
    nextId: Number(raw.nextId) > 0 ? Math.floor(Number(raw.nextId)) : 1,
  };
  if (!state.folders.some((folder) => folder.id === DEFAULT_FOLDER)) {
    state.folders.unshift(base.folders[0]);
  }
  return state;
}

function load() {
  if (data) return data;
  const file = storeFile();
  let raw = null;
  try {
    const text = fs.readFileSync(file, 'utf8');
    raw = JSON.parse(text);
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      data = emptyState();
      return data;
    }
    // Corrupt or unreadable: keep the evidence, start clean.
    const aside = file + '.corrupt-' + Date.now();
    try {
      fs.renameSync(file, aside);
      recovered = aside;
    } catch (renameErr) {
      recovered = '';
    }
    data = emptyState();
    return data;
  }
  data = normalise(raw);
  return data;
}

function writeNow() {
  const file = storeFile();
  const temp = file + '.tmp';
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(temp, JSON.stringify(data));
    fs.renameSync(temp, file);
  } catch (err) {
    try {
      fs.unlinkSync(temp);
    } catch (cleanup) {
      /* nothing to remove */
    }
  }
}

function save() {
  dirty = true;
  if (writeTimer) return;
  writeTimer = setTimeout(() => {
    writeTimer = null;
    if (!dirty) return;
    dirty = false;
    writeNow();
  }, 400);
  if (writeTimer.unref) writeTimer.unref();
}

function flush() {
  if (writeTimer) {
    clearTimeout(writeTimer);
    writeTimer = null;
  }
  if (dirty) {
    dirty = false;
    writeNow();
  }
}

function trim() {
  const state = load();
  if (state.history.length > HISTORY_CAP) state.history.length = HISTORY_CAP;
  if (state.bookmarks.length > BOOKMARK_CAP) state.bookmarks.length = BOOKMARK_CAP;
  try {
    const size = Buffer.byteLength(JSON.stringify(state));
    if (size > MAX_BYTES) state.history.length = Math.floor(state.history.length / 2);
  } catch (err) {
    /* size is a nicety, not a requirement */
  }
}

function id() {
  const state = load();
  const next = state.nextId++;
  return 'b' + Date.now().toString(36) + '-' + next;
}

function cleanUrl(url) {
  const text = String(url || '');
  try {
    const parsed = new URL(text);
    parsed.hash = '';
    return parsed.toString();
  } catch (err) {
    return text;
  }
}

/* ---------- folders ---------- */

function folders() {
  const state = load();
  return state.folders
    .slice()
    .sort((a, b) => (a.order || 0) - (b.order || 0))
    .map((folder) => ({
      id: folder.id,
      name: folder.name,
      builtin: !!folder.builtin,
      count: state.bookmarks.filter((item) => item.folderId === folder.id).length,
    }));
}

function addFolder(name) {
  const state = load();
  const label = String(name || '').trim().slice(0, 80);
  if (!label) return { ok: false, error: 'empty' };
  const folder = { id: id(), name: label, order: state.folders.length };
  state.folders.push(folder);
  save();
  return { ok: true, folder: { id: folder.id, name: folder.name } };
}

function renameFolder(folderId, name) {
  const state = load();
  const folder = state.folders.find((item) => item.id === folderId);
  if (!folder) return { ok: false, error: 'missing' };
  const label = String(name || '').trim().slice(0, 80);
  if (!label) return { ok: false, error: 'empty' };
  folder.name = label;
  save();
  return { ok: true };
}

function removeFolder(folderId) {
  const state = load();
  if (folderId === DEFAULT_FOLDER) return { ok: false, error: 'builtin' };
  const before = state.folders.length;
  state.folders = state.folders.filter((item) => item.id !== folderId);
  if (state.folders.length === before) return { ok: false, error: 'missing' };
  for (const item of state.bookmarks) {
    if (item.folderId === folderId) item.folderId = DEFAULT_FOLDER;
  }
  save();
  return { ok: true };
}

function moveFolder(folderId, index) {
  const state = load();
  const list = state.folders.slice().sort((a, b) => (a.order || 0) - (b.order || 0));
  const from = list.findIndex((item) => item.id === folderId);
  if (from < 0) return { ok: false, error: 'missing' };
  const [folder] = list.splice(from, 1);
  const to = Math.max(0, Math.min(list.length, Number(index) || 0));
  list.splice(to, 0, folder);
  list.forEach((item, position) => {
    item.order = position;
  });
  state.folders = list;
  save();
  return { ok: true };
}

/* ---------- bookmarks ---------- */

function bookmarks(folderId) {
  const state = load();
  const list = state.bookmarks
    .filter((item) => !folderId || item.folderId === folderId)
    .slice()
    .sort((a, b) => (a.order || 0) - (b.order || 0));
  return list.map((item) => ({ ...item }));
}

function findBookmark(url) {
  const state = load();
  const target = cleanUrl(url);
  return state.bookmarks.find((item) => cleanUrl(item.url) === target) || null;
}

function addBookmark(input) {
  const state = load();
  const url = cleanUrl(input && input.url);
  if (!/^https?:|^file:|^ftp:/i.test(url)) return { ok: false, error: 'bad-url' };
  const existing = findBookmark(url);
  if (existing) {
    if (input.folderId) existing.folderId = input.folderId;
    if (input.title) existing.title = String(input.title).slice(0, 300);
    save();
    return { ok: true, bookmark: { ...existing }, updated: true };
  }
  const folderId = state.folders.some((folder) => folder.id === (input && input.folderId))
    ? input.folderId
    : DEFAULT_FOLDER;
  const bookmark = {
    id: id(),
    url,
    title: String((input && input.title) || url).slice(0, 300),
    folderId,
    addedAt: Date.now(),
    order: state.bookmarks.filter((item) => item.folderId === folderId).length,
  };
  state.bookmarks.push(bookmark);
  trim();
  save();
  return { ok: true, bookmark: { ...bookmark } };
}

function updateBookmark(bookmarkId, patch) {
  const state = load();
  const bookmark = state.bookmarks.find((item) => item.id === bookmarkId);
  if (!bookmark) return { ok: false, error: 'missing' };
  if (patch && typeof patch.title === 'string') bookmark.title = patch.title.slice(0, 300);
  if (patch && typeof patch.url === 'string' && /^https?:|^file:|^ftp:/i.test(patch.url)) {
    bookmark.url = cleanUrl(patch.url);
  }
  if (patch && typeof patch.folderId === 'string' && state.folders.some((f) => f.id === patch.folderId)) {
    bookmark.folderId = patch.folderId;
  }
  save();
  return { ok: true, bookmark: { ...bookmark } };
}

function removeBookmark(bookmarkId) {
  const state = load();
  const before = state.bookmarks.length;
  state.bookmarks = state.bookmarks.filter((item) => item.id !== bookmarkId);
  if (state.bookmarks.length === before) return { ok: false, error: 'missing' };
  save();
  return { ok: true };
}

function reorderBookmarks(folderId, ids) {
  const state = load();
  const order = new Map();
  (Array.isArray(ids) ? ids : []).forEach((bookmarkId, index) => order.set(bookmarkId, index));
  let position = order.size;
  for (const item of state.bookmarks) {
    if (folderId && item.folderId !== folderId) continue;
    if (order.has(item.id)) item.order = order.get(item.id);
    else item.order = position++;
  }
  save();
  return { ok: true };
}

function toggleBookmark(input) {
  const existing = findBookmark(input && input.url);
  if (existing) {
    removeBookmark(existing.id);
    return { ok: true, added: false };
  }
  const result = addBookmark(input || {});
  return { ok: !!result.ok, added: !!result.ok, bookmark: result.bookmark };
}

/* ---------- netscape html ---------- */

function escapeHtml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function exportNetscape() {
  const state = load();
  const lines = [
    '<!DOCTYPE NETSCAPE-Bookmark-file-1>',
    '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">',
    '<TITLE>Bookmarks</TITLE>',
    '<H1>Bookmarks</H1>',
    '<DL><p>',
  ];
  const sorted = state.folders.slice().sort((a, b) => (a.order || 0) - (b.order || 0));
  for (const folder of sorted) {
    const items = state.bookmarks
      .filter((item) => item.folderId === folder.id)
      .sort((a, b) => (a.order || 0) - (b.order || 0));
    lines.push('    <DT><H3>' + escapeHtml(folder.name) + '</H3>');
    lines.push('    <DL><p>');
    for (const item of items) {
      const added = Math.floor((item.addedAt || Date.now()) / 1000);
      lines.push(
        '        <DT><A HREF="' + escapeHtml(item.url) + '" ADD_DATE="' + added + '">' + escapeHtml(item.title) + '</A>'
      );
    }
    lines.push('    </DL><p>');
  }
  lines.push('</DL><p>');
  return lines.join('\n');
}

function importNetscape(html) {
  const state = load();
  const text = String(html || '');
  const stack = [DEFAULT_FOLDER];
  const created = new Map(); // folder name path -> id
  let added = 0;
  const pattern = /<dt>\s*<h3[^>]*>([\s\S]*?)<\/h3>|<dt>\s*<a\b[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>|<\/dl>/gi;
  let match = pattern.exec(text);
  while (match) {
    if (match[1] !== undefined) {
      const name = match[1].replace(/<[^>]+>/g, '').trim().slice(0, 80) || 'Folder';
      const key = stack[stack.length - 1] + '/' + name;
      let folderId = created.get(key);
      if (!folderId) {
        const existing = state.folders.find(
          (folder) => folder.name === name && folder.id !== DEFAULT_FOLDER
        );
        if (existing) folderId = existing.id;
        else {
          const folder = { id: id(), name, order: state.folders.length };
          state.folders.push(folder);
          folderId = folder.id;
        }
        created.set(key, folderId);
      }
      stack.push(folderId);
    } else if (match[2] !== undefined) {
      const url = cleanUrl(match[2]);
      const title = match[3].replace(/<[^>]+>/g, '').trim();
      if (/^https?:|^file:|^ftp:/i.test(url) && !findBookmark(url)) {
        state.bookmarks.push({
          id: id(),
          url,
          title: (title || url).slice(0, 300),
          folderId: stack[stack.length - 1],
          addedAt: Date.now(),
          order: state.bookmarks.length,
        });
        added += 1;
      }
    } else if (stack.length > 1) {
      stack.pop();
    }
    match = pattern.exec(text);
  }
  trim();
  save();
  return { ok: true, added, folders: state.folders.length };
}

/* ---------- history ---------- */

function historyAdd(input) {
  // Nothing is remembered unless the user turned history on. The gate is here,
  // at the one door every visit goes through, not at each caller.
  if (!privacy.allowsHistory()) return { ok: false, reason: 'off' };
  const url = cleanUrl(input && input.url);
  if (!/^https?:|^file:/i.test(url)) return { ok: false };
  if (url.startsWith('gb://')) return { ok: false };
  const state = load();
  const title = String((input && input.title) || '').slice(0, 300);
  const last = state.history[0];
  if (last && last.url === url && Date.now() - last.at < 60000) {
    last.at = Date.now();
    if (title) last.title = title;
    save();
    return { ok: true, updated: true };
  }
  let host = '';
  try {
    host = new URL(url).hostname;
  } catch (err) {
    host = '';
  }
  state.history.unshift({
    id: 'h' + Date.now().toString(36) + '-' + state.nextId++,
    url,
    title,
    host,
    at: Date.now(),
  });
  trim();
  save();
  return { ok: true };
}

// Bulk insert for the browser import: one write for the whole batch, newest
// first, and a URL already in the history is not added twice.
function historyAddMany(items) {
  if (!privacy.allowsHistory()) return { ok: false, reason: 'off', added: 0 };
  const list = Array.isArray(items) ? items : [];
  const state = load();
  const seen = new Set(state.history.map((item) => cleanUrl(item.url)));
  let added = 0;
  for (const item of list) {
    const url = cleanUrl(item && item.url);
    if (!/^https?:|^file:/i.test(url)) continue;
    if (url.startsWith('gb://')) continue;
    if (seen.has(url)) continue;
    let host = '';
    try {
      host = new URL(url).hostname;
    } catch (err) {
      host = '';
    }
    state.history.push({
      id: 'h' + Date.now().toString(36) + '-' + state.nextId++,
      url,
      title: String((item && item.title) || '').slice(0, 300),
      host,
      at: Number(item && item.at) || Date.now(),
    });
    seen.add(url);
    added += 1;
  }
  if (added) {
    state.history.sort((a, b) => (Number(b.at) || 0) - (Number(a.at) || 0));
    trim();
    save();
  }
  return { added, skipped: list.length - added };
}

function historyList(options) {
  const state = load();
  const query = String((options && options.query) || '').trim().toLowerCase();
  const limit = Math.min(2000, Number((options && options.limit) || 500));
  const from = Number(options && options.from) || 0;
  const to = Number(options && options.to) || 0;
  let list = state.history;
  if (query) {
    list = list.filter(
      (item) => item.url.toLowerCase().includes(query) || String(item.title || '').toLowerCase().includes(query)
    );
  }
  if (from) list = list.filter((item) => item.at >= from);
  if (to) list = list.filter((item) => item.at <= to);
  return list.slice(0, limit).map((item) => ({ ...item }));
}

function historyDelete(entryId) {
  const state = load();
  const before = state.history.length;
  state.history = state.history.filter((item) => item.id !== entryId);
  if (state.history.length === before) return { ok: false, error: 'missing' };
  save();
  return { ok: true };
}

function historyDeleteRange(from, to) {
  const state = load();
  const start = Number(from) || 0;
  const end = Number(to) || Date.now() + 1;
  const before = state.history.length;
  state.history = state.history.filter((item) => item.at < start || item.at > end);
  save();
  return { ok: true, removed: before - state.history.length };
}

function historyClear() {
  const state = load();
  const removed = state.history.length;
  state.history = [];
  save();
  return { ok: true, removed };
}

function stats() {
  const state = load();
  return {
    bookmarks: state.bookmarks.length,
    folders: state.folders.length,
    history: state.history.length,
    recovered,
    file: storeFile(),
  };
}

function readLaterList() {
  const state = load();
  return state.readLater
    .slice()
    .sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0))
    .map((item) => ({ ...item }));
}

function findReadLater(id) {
  const state = load();
  return state.readLater.find((item) => item.id === id) || null;
}

function addReadLater(input) {
  const state = load();
  const item = {
    id: String((input && input.id) || 'rl-' + Date.now()),
    url: String((input && input.url) || ''),
    title: String((input && input.title) || ''),
    path: String((input && input.path) || ''),
    text: String((input && input.text) || ''),
    savedAt: Date.now(),
  };
  state.readLater.unshift(item);
  if (state.readLater.length > 500) state.readLater.length = 500;
  save();
  return { ...item };
}

function removeReadLater(id) {
  const state = load();
  const index = state.readLater.findIndex((item) => item.id === id);
  if (index === -1) return false;
  state.readLater.splice(index, 1);
  save();
  return true;
}

function workspaces() {
  const state = load();
  return state.workspaces
    .slice()
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
    .map((item) => ({
      id: item.id,
      name: item.name,
      tabs: item.tabs.map((tab) => ({ ...tab })),
      count: item.tabs.length,
      createdAt: item.createdAt,
      updatedAt: item.updatedAt,
    }));
}

function findWorkspace(id) {
  const state = load();
  return state.workspaces.find((item) => item.id === id) || null;
}

function cleanTabs(tabs) {
  return (Array.isArray(tabs) ? tabs : [])
    .filter((tab) => tab && typeof tab.url === 'string' && /^https?:|^file:|^gb:/i.test(tab.url))
    .slice(0, 60)
    .map((tab) => ({ url: String(tab.url).slice(0, 4096), title: String(tab.title || '').slice(0, 300) }));
}

function saveWorkspace(input) {
  const state = load();
  const name = String((input && input.name) || '').trim().slice(0, 80);
  if (!name) return { ok: false, error: 'no-name' };
  const tabs = cleanTabs(input && input.tabs);
  if (!tabs.length) return { ok: false, error: 'no-tabs' };
  const now = Date.now();
  const workspace = {
    id: 'ws-' + (state.nextId += 1),
    name: name,
    tabs: tabs,
    createdAt: now,
    updatedAt: now,
  };
  state.workspaces.unshift(workspace);
  save();
  return { ok: true, workspace: workspace };
}

function renameWorkspace(id, name) {
  const workspace = findWorkspace(id);
  const value = String(name || '').trim().slice(0, 80);
  if (!workspace) return { ok: false, error: 'not-found' };
  if (!value) return { ok: false, error: 'no-name' };
  workspace.name = value;
  workspace.updatedAt = Date.now();
  save();
  return { ok: true, workspace: workspace };
}

function removeWorkspace(id) {
  const state = load();
  const index = state.workspaces.findIndex((item) => item.id === id);
  if (index === -1) return { ok: false, error: 'not-found' };
  state.workspaces.splice(index, 1);
  save();
  return { ok: true };
}

function addTabToWorkspace(id, tab) {
  const workspace = findWorkspace(id);
  if (!workspace) return { ok: false, error: 'not-found' };
  const tabs = cleanTabs([tab]);
  if (!tabs.length) return { ok: false, error: 'bad-tab' };
  if (workspace.tabs.some((item) => item.url === tabs[0].url)) return { ok: true, workspace: workspace, duplicate: true };
  if (workspace.tabs.length >= 60) return { ok: false, error: 'full' };
  workspace.tabs.push(tabs[0]);
  workspace.updatedAt = Date.now();
  save();
  return { ok: true, workspace: workspace };
}

function removeTabFromWorkspace(id, url) {
  const workspace = findWorkspace(id);
  if (!workspace) return { ok: false, error: 'not-found' };
  const before = workspace.tabs.length;
  // "example.org" and "example.org/" are the same page to a person.
  const normalise = (value) => String(value || '').replace(/\/+$/, '');
  const target = normalise(url);
  workspace.tabs = workspace.tabs.filter((item) => normalise(item.url) !== target);
  if (workspace.tabs.length === before) return { ok: false, error: 'not-found' };
  workspace.updatedAt = Date.now();
  save();
  return { ok: true, workspace: workspace };
}

module.exports = {
  DEFAULT_FOLDER,
  readLaterList,
  findReadLater,
  addReadLater,
  removeReadLater,
  workspaces,
  saveWorkspace,
  renameWorkspace,
  removeWorkspace,
  addTabToWorkspace,
  removeTabFromWorkspace,
  findWorkspace,
  folders,
  addFolder,
  renameFolder,
  removeFolder,
  moveFolder,
  bookmarks,
  addBookmark,
  updateBookmark,
  removeBookmark,
  reorderBookmarks,
  toggleBookmark,
  findBookmark,
  exportNetscape,
  importNetscape,
  historyAdd,
  historyAddMany,
  historyList,
  historyDelete,
  historyDeleteRange,
  historyClear,
  stats,
  load,
  save,
  flush,
};
