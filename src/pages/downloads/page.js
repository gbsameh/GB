'use strict';

// Download manager page. Speaks to the main process through the gbDownloads
// bridge that tab-preload.js exposes to gb:// pages only.

const el = (id) => document.getElementById(id);
const call = (channel, payload) => window.gbDownloads.call(channel, payload);

let strings = {};
let queue = { items: [], concurrency: 2, interrupted: 0 };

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

function applyLanguage(boot) {
  const lang = boot.lang || 'en';
  strings = boot.strings || {};
  document.documentElement.lang = lang;
  document.documentElement.dir = boot.dir || (lang === 'ar' ? 'rtl' : 'ltr');
  document.title = 'GB - ' + t('downloadsPage.title');
  el('title').textContent = t('downloadsPage.title');
  el('clear').textContent = t('downloadsPage.clearCompleted');
}

function formatBytes(bytes) {
  const value = Number(bytes) || 0;
  if (!value) return '—';
  const units = ['B', 'KB', 'MB', 'GB'];
  let index = 0;
  let size = value;
  while (size >= 1024 && index < units.length - 1) {
    size /= 1024;
    index += 1;
  }
  return (index === 0 ? size : size.toFixed(1)) + ' ' + units[index];
}

function formatSpeed(bytes) {
  if (!bytes) return '';
  return formatBytes(bytes) + '/s';
}

function formatEta(seconds) {
  if (seconds == null || !Number.isFinite(Number(seconds))) return '';
  const total = Math.max(0, Math.round(Number(seconds)));
  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  return minutes ? minutes + ':' + String(rest).padStart(2, '0') : rest + 's';
}

function button(label, onClick, className) {
  const node = document.createElement('button');
  node.className = 'small ' + (className || 'ghost');
  node.textContent = label;
  node.addEventListener('click', (event) => {
    event.stopPropagation();
    onClick();
  });
  return node;
}

async function act(op, item, index) {
  await call('queue:action', { op, id: item ? item.id : undefined, index });
  await refresh();
}

function statusLabel(item) {
  if (item.status === 'running') return item.percent ? item.percent + '%' : t('downloadsPage.starting');
  if (item.status === 'queued') return t('downloadsPage.queued');
  if (item.status === 'paused') return item.interrupted ? t('downloadsPage.interrupted') : t('downloadsPage.paused');
  if (item.status === 'done') return t('downloadsPage.done');
  if (item.status === 'failed') return t('downloadsPage.failed');
  return t('downloadsPage.canceled');
}

function renderItem(item, index, list) {
  const row = document.createElement('div');
  row.className = 'item dl-' + item.status;

  const meta = document.createElement('div');
  meta.className = 'meta';

  const name = document.createElement('div');
  name.className = 'dl-name';
  name.textContent = item.title || item.url;
  name.title = item.url;

  const line = document.createElement('div');
  line.className = 'url';
  const bits = [statusLabel(item)];
  if (item.total) bits.push(formatBytes(item.downloaded) + ' / ' + formatBytes(item.total));
  if (item.speed) bits.push(formatSpeed(item.speed));
  if (item.eta != null) bits.push(formatEta(item.eta));
  if (item.error) bits.push(item.error);
  line.textContent = bits.filter(Boolean).join(' · ');

  const source = document.createElement('div');
  source.className = 'url';
  source.textContent = item.sourcePage ? t('downloadsPage.from') + ' ' + item.sourcePage : '';

  meta.append(name, line, source);

  if (item.status === 'running' || item.status === 'paused') {
    const bar = document.createElement('div');
    bar.className = 'bar';
    const fill = document.createElement('div');
    fill.className = 'bar-fill';
    fill.style.width = Math.max(0, Math.min(100, item.percent || 0)) + '%';
    bar.append(fill);
    meta.append(bar);
  }

  const tools = document.createElement('div');
  tools.className = 'tools';

  if (item.status === 'running') tools.append(button(t('downloadsPage.pause'), () => act('pause', item)));
  if (item.status === 'paused' || item.status === 'canceled') {
    tools.append(button(t('downloadsPage.resume'), () => act('resume', item)));
  }
  if (item.status === 'failed') tools.append(button(t('downloadsPage.retry'), () => act('retry', item)));
  if (item.status === 'running' || item.status === 'queued' || item.status === 'paused') {
    tools.append(button(t('downloadsPage.cancel'), () => act('cancel', item)));
  }
  if (item.status === 'done' && item.path) {
    tools.append(button(t('downloadsPage.open'), () => call('queue:open', { path: item.path })));
    tools.append(button(t('downloadsPage.show'), () => call('queue:show', { path: item.path })));
  }
  tools.append(button(t('downloadsPage.copyLink'), () => call('queue:copy', { text: item.url })));
  if (item.status === 'queued' || item.status === 'paused') {
    tools.append(button('↑', () => act('reorder', item, Math.max(0, index - 1))));
    tools.append(button('↓', () => act('reorder', item, Math.min(list.length - 1, index + 1))));
  }
  tools.append(button('✕', () => act('remove', item)));

  row.append(meta, tools);
  return row;
}

function renderSection(titleKey, list) {
  if (!list.length) return;
  const head = document.createElement('div');
  head.className = 'day';
  head.textContent = t(titleKey);
  el('list').append(head);
  list.forEach((item) => {
    const index = queue.items.indexOf(item);
    el('list').append(renderItem(item, index, queue.items));
  });
}

function render() {
  el('list').textContent = '';
  el('count').textContent = queue.items.length ? String(queue.items.length) : '';
  el('summary').textContent = t('downloadsPage.summary', {
    active: queue.active || 0,
    queued: queue.queued || 0,
    limit: queue.concurrency || 1,
  });

  const interrupted = el('resume-interrupted');
  interrupted.hidden = !queue.interrupted;
  interrupted.textContent = t('downloadsPage.resumeInterrupted', { n: queue.interrupted || 0 });

  if (!queue.items.length) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    empty.textContent = t('downloadsPage.empty');
    el('list').append(empty);
    return;
  }

  renderSection('downloadsPage.sectionActive', queue.items.filter((i) => i.status === 'running'));
  renderSection('downloadsPage.sectionQueued', queue.items.filter((i) => i.status === 'queued' || i.status === 'paused'));
  renderSection('downloadsPage.sectionFailed', queue.items.filter((i) => i.status === 'failed' || i.status === 'canceled'));
  renderSection('downloadsPage.sectionDone', queue.items.filter((i) => i.status === 'done'));
}

async function refresh() {
  const data = await call('queue:state');
  if (data && data.queue) queue = data.queue;
  render();
}

async function boot() {
  const info = await window.gbStore.call('store:boot');
  applyTheme(info && info.theme);
  applyLanguage(info || {});
  el('clear').addEventListener('click', () => act('clear-completed'));
  el('resume-interrupted').addEventListener('click', () => act('resume-interrupted'));
  el('open-folder').addEventListener('click', () => call('queue:open', { path: '' }));
  window.gbDownloads.onState((snapshot) => {
    if (snapshot) queue = snapshot;
    render();
  });
  await refresh();
}

boot().catch((err) => {
  document.body.textContent = String(err && err.message ? err.message : err);
});
