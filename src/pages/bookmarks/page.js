'use strict';

// Bookmarks manager. Talks to the main process through the gbStore bridge that
// tab-preload.js exposes to gb:// pages only.

const el = (id) => document.getElementById(id);
const call = (channel, payload) => window.gbStore.call(channel, payload);

let strings = {};
let folders = [];
let bookmarks = [];
let activeFolder = '';

function t(key, vars) {
  const value = key.split('.').reduce((acc, part) => (acc == null ? acc : acc[part]), strings);
  let text = typeof value === 'string' ? value : key;
  if (vars) {
    for (const [name, replacement] of Object.entries(vars)) {
      text = text.split('{' + name + '}').join(String(replacement));
    }
  }
  return text;
}

function toast(message) {
  const node = el('toast');
  node.textContent = message;
  node.classList.add('show');
  setTimeout(() => node.classList.remove('show'), 1600);
}

function applyTheme(theme) {
  if (!theme || !theme.tokens) return;
  for (const [name, value] of Object.entries(theme.tokens)) {
    if (typeof value === 'string' && name.startsWith('--')) {
      document.documentElement.style.setProperty(name, value);
    }
  }
}

function applyLanguage(boot) {
  const lang = boot.lang || 'en';
  strings = boot.strings || {};
  document.documentElement.lang = lang;
  document.documentElement.dir = boot.dir || (lang === 'ar' ? 'rtl' : 'ltr');
  document.title = 'GB - ' + t('bookmarks.title');
  el('title').textContent = t('bookmarks.title');
  el('new-folder').textContent = t('bookmarks.newFolder').replace('…', '');
  el('import').textContent = t('bookmarks.import');
  el('export').textContent = t('bookmarks.export');
  el('open-all').textContent = t('bookmarks.openAll');
}

async function refresh() {
  const data = await call('store:bookmarks');
  folders = (data && data.folders) || [];
  bookmarks = (data && data.bookmarks) || [];
  if (!activeFolder || !folders.some((folder) => folder.id === activeFolder)) {
    activeFolder = folders.length ? folders[0].id : '';
  }
  renderFolders();
  renderList();
}

function button(label, onClick, disabled) {
  const node = document.createElement('button');
  node.className = 'small ghost';
  node.textContent = label;
  node.disabled = !!disabled;
  node.addEventListener('click', (event) => {
    event.stopPropagation();
    onClick();
  });
  return node;
}

function renderFolders() {
  const box = el('folders');
  box.textContent = '';
  for (const folder of folders) {
    const row = document.createElement('div');
    row.className = 'folder' + (folder.id === activeFolder ? ' active' : '');
    row.dataset.id = folder.id;

    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = folder.name;
    name.title = folder.name;
    name.addEventListener('click', () => {
      activeFolder = folder.id;
      renderFolders();
      renderList();
    });

    const count = document.createElement('span');
    count.className = 'count';
    count.textContent = String(folder.count || 0);

    const tools = document.createElement('span');
    tools.className = 'tools';
    tools.append(
      button('↑', () => moveFolder(folder, -1)),
      button('↓', () => moveFolder(folder, 1)),
      button('✎', () => renameFolder(folder)),
      button('✕', () => deleteFolder(folder), folder.builtin)
    );

    row.append(name, count, tools);
    box.append(row);
  }
}

function renderList() {
  const box = el('list');
  box.textContent = '';
  const items = bookmarks
    .filter((item) => item.folderId === activeFolder)
    .sort((a, b) => (a.order || 0) - (b.order || 0));
  el('count').textContent = items.length ? String(items.length) : '';
  if (!items.length) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    empty.textContent = t('bookmarks.empty');
    box.append(empty);
    return;
  }
  items.forEach((item, index) => {
    const row = document.createElement('div');
    row.className = 'item';

    const meta = document.createElement('div');
    meta.className = 'meta';
    const link = document.createElement('a');
    link.href = item.url;
    link.textContent = item.title || item.url;
    const url = document.createElement('div');
    url.className = 'url';
    url.textContent = item.url;
    meta.append(link, url);

    const tools = document.createElement('div');
    tools.className = 'tools';
    tools.append(
      button('↑', () => reorder(items, index, -1)),
      button('↓', () => reorder(items, index, 1)),
      button('✎', () => renameBookmark(item)),
      button('✕', () => removeBookmark(item))
    );

    row.append(meta, tools);
    box.append(row);
  });
}

async function reorder(items, index, delta) {
  const target = index + delta;
  if (target < 0 || target >= items.length) return;
  const ids = items.map((item) => item.id);
  const moved = ids.splice(index, 1)[0];
  ids.splice(target, 0, moved);
  await call('store:bookmark', { op: 'reorder', folderId: activeFolder, ids });
  await refresh();
}

async function renameBookmark(item) {
  const name = window.prompt(t('bookmarks.rename'), item.title || item.url);
  if (name === null) return;
  await call('store:bookmark', { op: 'update', id: item.id, patch: { title: name } });
  await refresh();
}

async function removeBookmark(item) {
  await call('store:bookmark', { op: 'remove', id: item.id });
  await refresh();
}

async function moveFolder(folder, delta) {
  const index = folders.findIndex((item) => item.id === folder.id);
  const target = index + delta;
  if (target < 0 || target >= folders.length) return;
  await call('store:folder', { op: 'move', id: folder.id, index: target });
  await refresh();
}

async function renameFolder(folder) {
  const name = window.prompt(t('bookmarks.rename'), folder.name);
  if (name === null) return;
  await call('store:folder', { op: 'rename', id: folder.id, name });
  await refresh();
}

async function deleteFolder(folder) {
  if (folder.builtin) return;
  if (!window.confirm(folder.name + ' — ' + t('bookmarks.delete') + '?')) return;
  await call('store:folder', { op: 'remove', id: folder.id });
  activeFolder = '';
  await refresh();
}

async function newFolder() {
  const name = window.prompt(t('bookmarks.newFolderPrompt'), '');
  if (!name) return;
  const result = await call('store:folder', { op: 'add', name });
  if (result && result.result && result.result.folder) activeFolder = result.result.folder.id;
  await refresh();
}

function openAll() {
  for (const item of bookmarks.filter((entry) => entry.folderId === activeFolder)) {
    window.open(item.url, '_blank');
  }
}

async function doExport() {
  const result = await call('store:export');
  if (result && result.ok) toast(result.path);
}

async function doImport() {
  const result = await call('store:import');
  if (result && result.ok && result.result) {
    toast('+' + result.result.added);
    await refresh();
  }
}

async function boot() {
  const info = await call('store:boot');
  applyTheme(info && info.theme);
  applyLanguage(info || {});
  el('new-folder').addEventListener('click', newFolder);
  el('export').addEventListener('click', doExport);
  el('import').addEventListener('click', doImport);
  el('open-all').addEventListener('click', openAll);
  await refresh();
}

boot().catch((err) => {
  document.body.textContent = String(err && err.message ? err.message : err);
});
