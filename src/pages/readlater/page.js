'use strict';

// Read later: the list of saved pages, with search and removal.
//
// Each item is a real snapshot on disk, so opening one works with the network
// off. This page never fetches anything itself.

const el = (id) => document.getElementById(id);
let strings = {};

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

function applyTheme(theme) {
  if (!theme || !theme.tokens) return;
  for (const [name, value] of Object.entries(theme.tokens)) {
    if (typeof value === 'string' && name.startsWith('--')) {
      document.documentElement.style.setProperty(name, value);
    }
  }
}

function status(text) {
  const node = el('status');
  node.textContent = text || '';
  node.hidden = !text;
}

function when(value) {
  const date = new Date(Number(value) || 0);
  if (!Number.isFinite(date.getTime()) || date.getTime() <= 0) return '';
  return date.toLocaleString();
}

function renderItem(item) {
  const row = document.createElement('article');
  row.className = 'item';

  const body = document.createElement('div');
  body.className = 'body';
  const title = document.createElement('h2');
  title.textContent = item.title || item.url;
  const url = document.createElement('div');
  url.className = 'url';
  url.textContent = item.url;
  const saved = document.createElement('div');
  saved.className = 'when';
  saved.textContent = t('readlater.savedAt', { when: when(item.savedAt) });
  body.append(title, url, saved);

  const actions = document.createElement('div');
  actions.className = 'actions';
  const open = document.createElement('button');
  open.className = 'primary';
  open.textContent = t('readlater.read');
  open.addEventListener('click', async () => {
    const result = await window.gbStore.call('readlater:open', { id: item.id });
    if (!result || !result.ok) status(t('readlater.openFailed'));
  });
  const remove = document.createElement('button');
  remove.className = 'ghost';
  remove.textContent = t('readlater.remove');
  remove.addEventListener('click', async () => {
    const result = await window.gbStore.call('readlater:remove', { id: item.id });
    status(result && result.ok ? t('readlater.removed') : t('readlater.failed'));
    load();
  });
  actions.append(open, remove);

  row.append(body, actions);
  return row;
}

async function load() {
  const query = el('query').value.trim();
  const result = await window.gbStore.call('readlater:list', { query: query });
  const items = (result && result.items) || [];
  const list = el('list');
  list.textContent = '';
  el('empty').hidden = !!items.length;
  if (!items.length) el('empty').textContent = query ? t('readlater.noMatch') : t('readlater.empty');
  for (const item of items) list.appendChild(renderItem(item));
  const info = (result && result.status) || { count: 0 };
  el('subtitle').textContent = t('readlater.count', { count: info.count });
}

async function saveCurrent() {
  const result = await window.gbStore.call('readlater:save');
  if (result && result.ok) {
    status(t('readlater.saved'));
    load();
    return;
  }
  const error = (result && result.error) || '';
  status(error === 'bad-url' ? t('readlater.badUrl') : t('readlater.failed'));
}

async function boot() {
  const info = await window.gbStore.call('store:boot');
  applyTheme(info && info.theme);
  strings = (info && info.strings) || {};
  const lang = (info && info.lang) || 'en';
  document.documentElement.lang = lang;
  document.documentElement.dir = (info && info.dir) || (lang === 'ar' ? 'rtl' : 'ltr');
  document.title = t('readlater.title');
  el('title').textContent = t('readlater.title');
  el('hint').textContent = t('readlater.hint');
  el('save').textContent = t('readlater.save');
  el('query').placeholder = t('readlater.searchPlaceholder');
  el('save').addEventListener('click', saveCurrent);
  let timer = null;
  el('query').addEventListener('input', () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(load, 180);
  });
  await load();
}

boot().catch((err) => {
  document.body.textContent = String((err && err.message) || err);
});
