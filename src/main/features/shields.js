'use strict';

// Content blocking: shields state, per-site allow list, block counters.

const { Menu } = require('electron');
const adblock = require('../adblock');
const browserWindows = require('../browser-window');
const i18n = require('../i18n');
const settings = require('../settings');
const settingsWindow = require('../settings-window');

// The channels this feature owns. The registry refuses to start if the code
// below registers anything else, or if another feature claims one of these.
const CHANNELS = [
  'shields:lists',
  'shields:update-lists',
  'shields:blocked',
  'shields:allow',
  'shields:forget',
  'adblock:state',
  'adblock:toggle-site',
  'adblock:toggle-global',
  'shield:menu',
];

function register(ctx) {
  const { activeContentsId, activeHost, entryOf, handle } = ctx;

  handle('shields:lists', () => ({ ok: true, lists: require('../filter-lists').status() }));

  handle('shields:update-lists', async () => {
    const lists = require('../filter-lists');
    const result = await lists.update();
    if (result.lists.ads && result.lists.ads.ok) {
      await adblock.reload();
      require('../cosmetic').reset();
      for (const entry of browserWindows.all()) {
        if (entry.tabs && typeof entry.tabs.applyCosmetic === 'function') entry.tabs.applyCosmetic();
      }
    }
    return { ok: result.ok, result: result, lists: lists.status() };
  });

  handle('shields:blocked', (event, payload) => {
    const entry = entryOf(event);
    const tab = entry && entry.tabs.active();
    const asked = payload || {};
    const rows = adblock.blockedFor({
      webContentsId: asked.tab != null ? Number(asked.tab) : tab && tab.webContents ? tab.webContents.id : undefined,
      host: asked.site || undefined,
      limit: asked.limit,
    });
    return { ok: true, blocked: rows, site: asked.site || activeHost(entry) };
  });

  handle('shields:allow', (event, payload) => {
    const result = adblock.allowRequest(payload && payload.url);
    return result;
  });

  handle('shields:forget', (event, payload) => {
    const result = adblock.forgetAllowed(payload && payload.url);
    return result;
  });

  handle('adblock:state', (event) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false };
    return { ok: true, adblock: adblock.stateFor(activeHost(entry), activeContentsId(entry)) };
  });

  handle('adblock:toggle-site', (event) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false };
    const state = adblock.toggleSite(activeHost(entry));
    entry.tabs.nav('reload');
    // Turning shields off for a site has to take the hidden elements back too,
    // otherwise the page would stay broken with no way to see it.
    for (const other of browserWindows.all()) {
      if (other.tabs && typeof other.tabs.applyCosmetic === 'function') other.tabs.applyCosmetic();
    }
    return { ok: true, adblock: state };
  });

  handle('adblock:toggle-global', (event, payload) => {
    const entry = entryOf(event);
    const state = adblock.toggleGlobal(!!payload.enabled);
    if (entry) entry.tabs.nav('reload');
    for (const other of browserWindows.all()) {
      if (other.tabs && typeof other.tabs.applyCosmetic === 'function') other.tabs.applyCosmetic();
    }
    browserWindows.broadcastAdblock();
    return { ok: true, adblock: state };
  });

  handle('shield:menu', (event) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false };
    const tab = entry.tabs.active();
    const host = tab ? tab.host : '';
    const state = adblock.stateFor(host);
    const origin = state.origin || (host ? 'https://' + host : '');
    const toggle = (key, labelKey) => ({
      label: i18n.t(labelKey),
      type: 'checkbox',
      checked: !!state.effective[key],
      enabled: !!origin,
      click: () => {
        adblock.setOverride(origin, key, !state.effective[key]);
        for (const other of browserWindows.all()) {
          if (other.tabs && typeof other.tabs.applyCosmetic === 'function') other.tabs.applyCosmetic();
        }
        entry.tabs.nav('reload');
        browserWindows.broadcastAdblock();
      },
    });
    const template = [
      { label: i18n.t('shield.blockedCount', { n: state.blocked.total }), enabled: false },
      { type: 'separator' },
      {
        label: i18n.t('shields.showBlocked'),
        click: () => {
          const host = activeHost(entry) || '';
          const tab = entry.tabs.active();
          const tabId = tab && tab.webContents ? tab.webContents.id : '';
          entry.tabs.create({ url: 'gb://shields/?site=' + encodeURIComponent(host) + '&tab=' + encodeURIComponent(String(tabId)), activate: true });
        },
      },
      { type: 'separator' },
      toggle('ads', 'shields.ads'),
      toggle('trackers', 'shields.trackers'),
      toggle('thirdPartyCookies', 'shields.thirdPartyCookies'),
      toggle('fingerprinting', 'shields.fingerprinting'),
      toggle('httpsOnly', 'shields.httpsOnly'),
      { type: 'separator' },
      {
        label: i18n.t('shield.resetSite'),
        enabled: !!state.override,
        click: () => {
          adblock.clearOverride(origin);
          entry.tabs.nav('reload');
          browserWindows.broadcastAdblock();
        },
      },
      { label: i18n.t('settings.open'), click: () => settingsWindow.open(entry) },
    ];
    Menu.buildFromTemplate(template).popup({ window: entry.win });
    return { ok: true };
  });
}

module.exports = { id: "shields", channels: CHANNELS, register };
