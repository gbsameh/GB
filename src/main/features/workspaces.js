'use strict';

// Saved tab sets: save the window as a workspace, open and delete workspaces.

const store = require('../store');

// The channels this feature owns. The registry refuses to start if the code
// below registers anything else, or if another feature claims one of these.
const CHANNELS = [
  'workspaces:open-page',
  'workspaces:list',
  'workspaces:save',
  'workspaces:open',
  'workspaces:rename',
  'workspaces:remove',
  'workspaces:add-tab',
  'workspaces:remove-tab',
];

function register(ctx) {
  const { entryOf, handle, openTabsOf } = ctx;

  handle('workspaces:open-page', (event) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false };
    entry.tabs.create({ url: 'gb://workspaces/', activate: true });
    return { ok: true };
  });

  handle('workspaces:list', () => ({ ok: true, workspaces: store.workspaces() }));

  handle('workspaces:save', (event, payload) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false };
    const tabs = payload && Array.isArray(payload.tabs) ? payload.tabs : openTabsOf(entry);
    return store.saveWorkspace({ name: payload && payload.name, tabs: tabs });
  });

  handle('workspaces:open', (event, payload) => {
    const entry = entryOf(event);
    const workspace = store.findWorkspace(String((payload && payload.id) || ''));
    if (!entry || !workspace) return { ok: false, error: 'not-found' };
    const tabs = workspace.tabs.slice(0, 30);
    tabs.forEach((tab, index) => {
      entry.tabs.create({ url: tab.url, activate: index === 0 });
    });
    return { ok: true, opened: tabs.length };
  });

  handle('workspaces:rename', (event, payload) =>
    store.renameWorkspace(String((payload && payload.id) || ''), payload && payload.name)
  );

  handle('workspaces:remove', (event, payload) => store.removeWorkspace(String((payload && payload.id) || '')));

  handle('workspaces:add-tab', (event, payload) => {
    const entry = entryOf(event);
    const tab = entry && entry.tabs.active();
    const target = (payload && payload.tab) || (tab ? { url: tab.url, title: tab.title } : null);
    if (!target) return { ok: false, error: 'no-tab' };
    return store.addTabToWorkspace(String((payload && payload.id) || ''), target);
  });

  handle('workspaces:remove-tab', (event, payload) =>
    store.removeTabFromWorkspace(String((payload && payload.id) || ''), String((payload && payload.url) || ''))
  );
}

module.exports = { id: "workspaces", channels: CHANNELS, register };
