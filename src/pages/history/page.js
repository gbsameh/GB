'use strict';

// History page: search, grouped by day, delete one entry, delete a range, clear.

const el = (id) => document.getElementById(id);
const call = (channel, payload) => window.gbStore.call(channel, payload);

let strings = {};
let entries = [];
let query = '';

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
  document.title = 'GB - ' + t('history.title');
  el('title').textContent = t('history.title');
  el('search').placeholder = t('history.search');
  el('clear').textContent = t('history.clear');
  el('range').textContent = t('history.clearRange');
  el('from-label').textContent = t('history.from');
  el('to-label').textContent = t('history.to');
}

function dayLabel(at) {
  const date = new Date(at);
  const today = new Date();
  const startOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  if (at >= startOfToday) return t('history.today');
  if (at >= startOfToday - 86400000) return t('history.yesterday');
  return date.toLocaleDateString(undefined, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
}

function render() {
  const box = el('list');
  box.textContent = '';
  el('count').textContent = entries.length ? String(entries.length) : '';
  if (!entries.length) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    empty.textContent = t('history.empty');
    box.append(empty);
    return;
  }
  let currentDay = '';
  for (const entry of entries) {
    const label = dayLabel(entry.at);
    if (label !== currentDay) {
      currentDay = label;
      const day = document.createElement('div');
      day.className = 'day';
      day.textContent = label;
      box.append(day);
    }
    const row = document.createElement('div');
    row.className = 'item';

    const meta = document.createElement('div');
    meta.className = 'meta';
    const link = document.createElement('a');
    link.href = entry.url;
    link.textContent = entry.title || entry.url;
    const url = document.createElement('div');
    url.className = 'url';
    const time = new Date(entry.at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
    url.textContent = time + ' · ' + entry.url;
    meta.append(link, url);

    const tools = document.createElement('div');
    tools.className = 'tools';
    const remove = document.createElement('button');
    remove.className = 'small ghost';
    remove.textContent = '✕';
    remove.title = t('history.delete');
    remove.addEventListener('click', async () => {
      await call('store:history', { op: 'delete', id: entry.id });
      await refresh();
    });
    tools.append(remove);

    row.append(meta, tools);
    box.append(row);
  }
}

async function refresh() {
  const data = await call('store:history', { op: 'list', query, limit: 800 });
  entries = (data && data.entries) || [];
  render();
}

async function clearAll() {
  if (!window.confirm(t('history.clear') + '?')) return;
  const result = await call('store:history', { op: 'clear' });
  toast('-' + ((result && result.result && result.result.removed) || 0));
  await refresh();
}

async function deleteRange() {
  const fromValue = el('from').value;
  const toValue = el('to').value;
  if (!fromValue && !toValue) return;
  const from = fromValue ? new Date(fromValue + 'T00:00:00').getTime() : 0;
  const to = toValue ? new Date(toValue + 'T23:59:59').getTime() : Date.now();
  if (!window.confirm(t('history.clearRange') + '?')) return;
  const result = await call('store:history', { op: 'range', from, to });
  toast('-' + ((result && result.result && result.result.removed) || 0));
  await refresh();
}

async function boot() {
  const info = await call('store:boot');
  applyTheme(info && info.theme);
  applyLanguage(info || {});
  let timer = null;
  el('search').addEventListener('input', (event) => {
    query = event.target.value;
    if (timer) clearTimeout(timer);
    timer = setTimeout(refresh, 180);
  });
  el('clear').addEventListener('click', clearAll);
  el('range').addEventListener('click', deleteRange);
  await refresh();
}

boot().catch((err) => {
  document.body.textContent = String(err && err.message ? err.message : err);
});
