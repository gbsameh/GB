'use strict';

// Split view: put two tabs side by side, swap, close the split.

const { Menu } = require('electron');
const browserWindows = require('../browser-window');
const i18n = require('../i18n');

// The channels this feature owns. The registry refuses to start if the code
// below registers anything else, or if another feature claims one of these.
const CHANNELS = [
  'split:toggle',
  'split:close',
  'split:ratio',
  'split:detach',
  'split:menu',
];

function register(ctx) {
  const { entryOf, handle } = ctx;

  handle('split:toggle', (event) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false };
    return entry.tabs.toggleSplit();
  });

  handle('split:close', (event) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false };
    return entry.tabs.clearSplit();
  });

  handle('split:ratio', (event, payload) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false };
    return entry.tabs.setSplitRatio(payload && payload.ratio);
  });

  handle('split:detach', (event, payload) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false };
    const tab = entry.tabs.tabs.get(Number(payload && payload.id));
    if (!tab) return { ok: false };
    entry.tabs.clearSplit();
    entry.tabs.close(tab.id);
    const created = browserWindows.createBrowserWindow({ incognito: entry.incognito });
    return Promise.resolve(created).then((next) => {
      if (next && tab.url) next.tabs.load(next.tabs.active(), tab.url);
      return { ok: !!next };
    });
  });

  handle('split:menu', (event) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false };
    const tabs = entry.tabs.state().tabs.filter((tab) => tab.id !== entry.tabs.activeId);
    const template = [];
    if (entry.tabs.splitId) {
      template.push({ label: i18n.t('split.close'), click: () => entry.tabs.clearSplit() });
      template.push({ type: 'separator' });
    }
    if (!tabs.length) {
      template.push({ label: i18n.t('split.needsTwo'), enabled: false });
    }
    for (const tab of tabs) {
      template.push({
        label: (tab.title || tab.url || '').slice(0, 60),
        type: entry.tabs.splitId === tab.id ? 'radio' : 'normal',
        checked: entry.tabs.splitId === tab.id,
        click: () => entry.tabs.setSplit(tab.id),
      });
    }
    if (entry.tabs.splitId) {
      template.push({ type: 'separator' });
      template.push({
        label: i18n.t('split.detachThis'),
        click: () => {
          const tab = entry.tabs.active();
          const url = tab ? tab.url : '';
          const id = tab ? tab.id : null;
          entry.tabs.clearSplit();
          if (id != null) entry.tabs.close(id);
          Promise.resolve(browserWindows.createBrowserWindow({ incognito: entry.incognito })).then((next) => {
            if (next && url) next.tabs.load(next.tabs.active(), url);
          });
        },
      });
      template.push({
        label: i18n.t('split.detachOther'),
        click: () => {
          const id = entry.tabs.splitId;
          const tab = entry.tabs.tabs.get(id);
          const url = tab ? tab.url : '';
          entry.tabs.clearSplit();
          entry.tabs.close(id);
          Promise.resolve(browserWindows.createBrowserWindow({ incognito: entry.incognito })).then((next) => {
            if (next && url) next.tabs.load(next.tabs.active(), url);
          });
        },
      });
    }
    Menu.buildFromTemplate(template).popup({ window: entry.win });
    return { ok: true };
  });
}

module.exports = { id: "split-view", channels: CHANNELS, register };
