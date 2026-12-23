'use strict';

// Workspaces: named sets of tabs.
//
// Saving takes the tabs of this window, opening puts a whole set back in new
// tabs, and every group can gain or lose a single tab without touching the
// others. Everything lives in the local store; nothing syncs anywhere.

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

function button(label, className, onClick) {
  const node = document.createElement('button');
  if (className) node.className = className;
  node.textContent = label;
  node.addEventListener('click', onClick);
  return node;
}

function renderCard(workspace) {
  const card = document.createElement('section');
  card.className = 'card';

  const head = document.createElement('div');
  head.className = 'card-head';
  const title = document.createElement('h2');
  title.textContent = workspace.name;
  const count = document.createElement('span');
  count.className = 'count';
  count.textContent = t('workspaces.tabCount', { count: workspace.count });
  head.append(title, count);
  card.appendChild(head);

  const tabs = document.createElement('ul');
  tabs.className = 'tabs';
  for (const tab of workspace.tabs) {
    const item = document.createElement('li');
    const link = document.createElement('span');
    link.className = 'url';
    link.textContent = tab.title || tab.url;
    link.title = tab.url;
    const remove = button(t('workspaces.removeTab'), 'remove ghost', async () => {
      const result = await window.gbStore.call('workspaces:remove-tab', { id: workspace.id, url: tab.url });
      if (result && result.ok) {
        status(t('workspaces.updated'));
        load();
      } else status(t('workspaces.failed'));
    });
    item.append(link, remove);
    tabs.appendChild(item);
  }
  card.appendChild(tabs);

  const actions = document.createElement('div');
  actions.className = 'actions';
  actions.appendChild(
    button(t('workspaces.open'), 'primary', async () => {
      const result = await window.gbStore.call('workspaces:open', { id: workspace.id });
      status(result && result.ok ? t('workspaces.opened', { count: result.opened }) : t('workspaces.failed'));
    })
  );
  actions.appendChild(
    button(t('workspaces.addCurrent'), '', async () => {
      const result = await window.gbStore.call('workspaces:add-tab', { id: workspace.id });
      if (result && result.ok) {
        status(result.duplicate ? t('workspaces.alreadyThere') : t('workspaces.updated'));
        load();
      } else status(t('workspaces.failed'));
    })
  );
  actions.appendChild(
    button(t('workspaces.rename'), '', async () => {
      const input = document.createElement('input');
      input.className = 'rename';
      input.value = workspace.name;
      head.replaceChild(input, title);
      input.focus();
      input.select();
      const commit = async () => {
        const result = await window.gbStore.call('workspaces:rename', { id: workspace.id, name: input.value });
        status(result && result.ok ? t('workspaces.updated') : t('workspaces.failed'));
        load();
      };
      input.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') commit();
        if (event.key === 'Escape') load();
      });
      input.addEventListener('blur', commit);
    })
  );
  actions.appendChild(
    button(t('workspaces.remove'), 'ghost', async () => {
      const result = await window.gbStore.call('workspaces:remove', { id: workspace.id });
      status(result && result.ok ? t('workspaces.removed') : t('workspaces.failed'));
      load();
    })
  );
  card.appendChild(actions);
  return card;
}

async function load() {
  const result = await window.gbStore.call('workspaces:list');
  const list = (result && result.workspaces) || [];
  const root = el('list');
  root.textContent = '';
  el('empty').hidden = !!list.length;
  if (!list.length) el('empty').textContent = t('workspaces.empty');
  for (const workspace of list) root.appendChild(renderCard(workspace));
}

async function saveCurrent() {
  const name = el('name');
  const value = (name.value || '').trim();
  if (!value) {
    name.focus();
    status(t('workspaces.needName'));
    return;
  }
  const result = await window.gbStore.call('workspaces:save', { name: value });
  if (result && result.ok) {
    name.value = '';
    status(t('workspaces.saved'));
    load();
    return;
  }
  status(t('workspaces.failed'));
}

async function boot() {
  const info = await window.gbStore.call('store:boot');
  applyTheme(info && info.theme);
  strings = (info && info.strings) || {};
  const lang = (info && info.lang) || 'en';
  document.documentElement.lang = lang;
  document.documentElement.dir = (info && info.dir) || (lang === 'ar' ? 'rtl' : 'ltr');
  document.title = t('workspaces.title');
  el('title').textContent = t('workspaces.title');
  el('subtitle').textContent = t('workspaces.subtitle');
  el('hint').textContent = t('workspaces.hint');
  el('save').textContent = t('workspaces.saveCurrent');
  el('name').placeholder = t('workspaces.namePlaceholder');
  el('save').addEventListener('click', saveCurrent);
  await load();
}

boot().catch((err) => {
  document.body.textContent = String((err && err.message) || err);
});
