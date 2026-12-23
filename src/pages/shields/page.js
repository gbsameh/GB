'use strict';

// What the shields blocked on this tab, and the one-request undo.
//
// The list is the last requests the blockers actually cancelled. Allowing one
// adds its exact URL to an allow list that is checked before the engines, so it
// is narrower than turning the shields off for the whole site.

const el = (id) => document.getElementById(id);
let strings = {};
let site = '';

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

function renderLists(lists) {
  if (!lists || !lists.lists) return;
  const parts = [];
  for (const key of Object.keys(lists.lists)) {
    const list = lists.lists[key];
    const when = list.updatedAt ? new Date(list.updatedAt).toLocaleDateString() : t('shields.neverUpdated');
    parts.push(list.label + ': ' + (list.kind === 'downloaded' ? t('shields.downloaded') : t('shields.shipped')) + ', ' + when);
  }
  el('lists').textContent = parts.join(' · ');
}

function renderRows(rows) {
  const body = el('rows');
  body.textContent = '';
  el('table').hidden = !rows.length;
  el('empty').hidden = !!rows.length;
  if (!rows.length) {
    el('empty').textContent = t('shields.nothingYet');
    return;
  }
  for (const row of rows) {
    const tr = document.createElement('tr');
    const kind = document.createElement('td');
    kind.className = 'kind';
    kind.textContent = row.kind === 'trackers' ? t('shields.tracker') : t('shields.ad');
    const url = document.createElement('td');
    url.className = 'url';
    url.textContent = row.url;
    const action = document.createElement('td');
    if (row.allowed) {
      action.className = 'allowed';
      action.textContent = t('shields.allowed');
    } else {
      const button = document.createElement('button');
      button.textContent = t('shields.allow');
      button.addEventListener('click', async () => {
        const result = await window.gbStore.call('shields:allow', { url: row.url });
        status(result && result.ok ? t('shields.allowedOne') : t('shields.failed'));
        load();
      });
      action.appendChild(button);
    }
    tr.append(kind, url, action);
    body.appendChild(tr);
  }
}

async function load() {
  // The panel is opened for one page, so it is told which site and which tab,
  // rather than reading whichever tab happens to be active (this one).
  const params = new URLSearchParams(location.search);
  const wanted = { site: params.get('site') || '', tab: Number(params.get('tab')) || null, limit: 60 };
  const result = await window.gbStore.call('shields:blocked', wanted);
  site = (result && result.site) || '';
  el('subtitle').textContent = site ? t('shields.forSite', { site: site }) : t('shields.forTab');
  renderRows((result && result.blocked) || []);
}

async function boot() {
  const info = await window.gbStore.call('store:boot');
  applyTheme(info && info.theme);
  strings = (info && info.strings) || {};
  const lang = (info && info.lang) || 'en';
  document.documentElement.lang = lang;
  document.documentElement.dir = (info && info.dir) || (lang === 'ar' ? 'rtl' : 'ltr');
  document.title = t('shields.pageTitle');
  el('title').textContent = t('shields.pageTitle');
  el('hKind').textContent = t('shields.kind');
  el('hUrl').textContent = t('shields.request');
  el('hAction').textContent = t('shields.action');
  el('update').textContent = t('shields.updateLists');

  el('update').addEventListener('click', async () => {
    status(t('shields.updating'));
    const result = await window.gbStore.call('shields:update-lists');
    renderLists(result && result.lists);
    status(result && result.ok ? t('shields.updated') : t('shields.updateFailed'));
  });

  const lists = await window.gbStore.call('shields:lists');
  renderLists(lists && lists.lists);
  await load();
}

boot().catch((err) => {
  document.body.textContent = String((err && err.message) || err);
});
