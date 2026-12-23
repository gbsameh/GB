'use strict';

// Shields: ad blocking, tracker blocking and third-party cookie blocking.
//
// Two engines, one filter list each:
//   assets/filters/easylist.txt     -> ads
//   assets/filters/easyprivacy.txt  -> trackers
// That way the two switches in settings are real, not cosmetic. Per-site
// overrides live in settings under siteOverrides[origin].

const fs = require('fs');
const path = require('path');
const { ElectronBlocker, fromElectronDetails } = require('@ghostery/adblocker-electron');

const settings = require('./settings');
const { hostnameOf } = require('./urls');

const FILTERS_DIR = path.join(__dirname, '..', '..', 'assets', 'filters');
const LISTS = { ads: 'easylist.txt', trackers: 'easyprivacy.txt' };

const engines = { ads: null, trackers: null };
let loading = null;
let loadError = null;

const attachedSessions = new WeakSet();
const siteByWebContents = new Map();
const countsBySite = new Map();
const countsByTab = new Map();
const blockedLog = [];
const MAX_LOG = 200;
const saverAllowed = new Set();
let saverBlocked = 0;
let totalBlocked = 0;
let statsListener = null;
let statsTimer = null;

function buildEngine(key) {
  const lists = require('./filter-lists');
  const source = lists.sourceFor(key);
  const file = source ? source.file : path.join(FILTERS_DIR, key + '.txt');
  if (!fs.existsSync(file)) {
    console.warn('[shields] filter list missing:', file);
    return null;
  }
  return ElectronBlocker.parse(fs.readFileSync(file, 'utf8'), {
    enableCompression: true,
    loadCosmeticFilters: false,
  });
}

function init() {
  if (loading) return loading;
  loading = new Promise((resolve) => {
    const started = Date.now();
    try {
      engines.ads = buildEngine('ads');
      engines.trackers = buildEngine('trackers');
      if (!engines.ads && !engines.trackers) throw new Error('no filter lists found in ' + FILTERS_DIR);
      console.log('[shields] engines ready in ' + (Date.now() - started) + 'ms');
    } catch (err) {
      loadError = String((err && err.message) || err);
      console.error('[shields] failed to build the engines:', loadError);
    }
    resolve(engines);
  });
  return loading;
}

function globalShields() {
  const shields = settings.get('shields') || {};
  return {
    ads: shields.ads !== false,
    trackers: shields.trackers !== false,
    thirdPartyCookies: shields.thirdPartyCookies === true,
    fingerprinting: shields.fingerprinting === true,
    httpsOnly: shields.httpsOnly === true,
  };
}

function overrideFor(host) {
  if (!host) return null;
  const map = settings.get('siteOverrides') || {};
  const target = String(host).toLowerCase();
  for (const origin of Object.keys(map)) {
    if (origin === 'https://' + target || origin === 'http://' + target) {
      return { origin, value: map[origin] || {} };
    }
  }
  return null;
}

function shieldsFor(host) {
  const base = globalShields();
  const override = overrideFor(host);
  if (!override) return base;
  return Object.assign({}, base, override.value);
}

function siteForDetails(details) {
  if (details && details.webContentsId != null && siteByWebContents.has(details.webContentsId)) {
    return siteByWebContents.get(details.webContentsId);
  }
  if (details && details.resourceType === 'mainFrame') return hostnameOf(details.url);
  return hostnameOf(details && details.referrer) || '';
}

function bump(host, kind, details) {
  totalBlocked += 1;
  if (details && details.webContentsId != null) {
    const key = details.webContentsId;
    const entry = countsByTab.get(key) || { ads: 0, trackers: 0 };
    entry[kind] = (entry[kind] || 0) + 1;
    countsByTab.set(key, entry);
  }
  if (details) {
    blockedLog.push({
      at: Date.now(),
      url: String(details.url || ''),
      host: host || '',
      kind: kind,
      type: String(details.resourceType || ''),
      tab: details.webContentsId != null ? details.webContentsId : null,
    });
    if (blockedLog.length > MAX_LOG) blockedLog.shift();
  }
  if (host) {
    const entry = countsBySite.get(host) || { ads: 0, trackers: 0 };
    entry[kind] = (entry[kind] || 0) + 1;
    countsBySite.set(host, entry);
    if (countsBySite.size > 500) countsBySite.clear();
  }
  if (!statsListener || statsTimer) return;
  statsTimer = setTimeout(() => {
    statsTimer = null;
    if (!statsListener) return;
    try {
      statsListener({ total: totalBlocked, counts: Object.fromEntries(countsBySite) });
    } catch (err) {
      /* the window may be gone */
    }
  }, 500);
}

// A user's "allow this one" decision: a list of URL prefixes, checked before
// the engines so one blocked request can be let through without turning the
// shields off for the whole site.
function allowList() {
  const stored = settings.get('shieldsAllow');
  return Array.isArray(stored) ? stored.filter((value) => typeof value === 'string') : [];
}

function isAllowed(url) {
  const target = String(url || '');
  if (!target) return false;
  return allowList().some((prefix) => prefix && target.indexOf(prefix) === 0);
}

function allowRequest(url) {
  const target = String(url || '');
  if (!target) return { ok: false };
  const list = allowList();
  if (list.indexOf(target) === -1) list.push(target);
  settings.set('shieldsAllow', list.slice(-200));
  return { ok: true, count: list.length };
}

function forgetAllowed(url) {
  const target = String(url || '');
  const list = allowList().filter((value) => value !== target);
  settings.set('shieldsAllow', list);
  return { ok: true, count: list.length };
}

function blockedFor(options) {
  const opts = options || {};
  let rows = blockedLog.slice().reverse();
  if (opts.webContentsId != null) rows = rows.filter((row) => row.tab === opts.webContentsId);
  if (opts.host) rows = rows.filter((row) => row.host === String(opts.host).toLowerCase());
  const limit = Number(opts.limit) || 40;
  return rows.slice(0, limit).map((row) => ({
    url: row.url,
    host: row.host,
    kind: row.kind,
    type: row.type,
    at: row.at,
    allowed: isAllowed(row.url),
  }));
}

function tabCounts(webContentsId) {
  if (webContentsId == null) return { ads: 0, trackers: 0, total: 0 };
  const entry = countsByTab.get(webContentsId) || { ads: 0, trackers: 0 };
  return { ads: entry.ads || 0, trackers: entry.trackers || 0, total: (entry.ads || 0) + (entry.trackers || 0) };
}

// Rebuilds both engines from whatever is on disk now (after a list update).
function reload() {
  loading = null;
  engines.ads = null;
  engines.trackers = null;
  return init();
}

function attach(session) {
  if (!session || attachedSessions.has(session)) return;
  attachedSessions.add(session);

  session.webRequest.onBeforeRequest({ urls: ['<all_urls>'] }, (details, callback) => {
    try {
      const host = siteForDetails(details);
      if (settings.get('dataSaver') === true) {
        const type = details.resourceType;
        const heavy = type === 'image' || type === 'media';
        const allowed = details.webContentsId != null && saverAllowed.has(details.webContentsId);
        if (heavy && !allowed) {
          saverBlocked += 1;
          if (host) {
            const entry = countsBySite.get(host) || { ads: 0, trackers: 0 };
            entry.saved = (entry.saved || 0) + 1;
            countsBySite.set(host, entry);
          }
          return callback({ cancel: true });
        }
      }
      const shields = shieldsFor(host);
      if (!shields.ads && !shields.trackers) return callback({});
      if (isAllowed(details.url)) return callback({});
      const request = fromElectronDetails(details);
      if (!request.isSupported) return callback({});
      if (shields.ads && engines.ads && engines.ads.match(request).match) {
        bump(host, 'ads', details);
        return callback({ cancel: true });
      }
      if (shields.trackers && engines.trackers && engines.trackers.match(request).match) {
        bump(host, 'trackers', details);
        return callback({ cancel: true });
      }
      return callback({});
    } catch (err) {
      return callback({});
    }
  });

  // Third-party cookie blocking: drop the Cookie header when the request goes
  // to a host other than the page's own.
  session.webRequest.onBeforeSendHeaders({ urls: ['<all_urls>'] }, (details, callback) => {
    try {
      const host = siteForDetails(details);
      const shields = shieldsFor(host);
      if (shields.thirdPartyCookies && host) {
        const requestHost = hostnameOf(details.url);
        const thirdParty = requestHost && requestHost !== host && !requestHost.endsWith('.' + host);
        if (thirdParty) {
          const headers = details.requestHeaders || {};
          delete headers.Cookie;
          delete headers.cookie;
          return callback({ requestHeaders: headers });
        }
      }
    } catch (err) {
      /* fall through */
    }
    return callback({ requestHeaders: details.requestHeaders });
  });
}

function setSite(webContentsId, url) {
  if (webContentsId == null) return;
  siteByWebContents.set(webContentsId, hostnameOf(url));
}

function forgetSite(webContentsId) {
  if (webContentsId == null) return;
  siteByWebContents.delete(webContentsId);
}

function stateFor(host, webContentsId) {
  const site = String(host || '').toLowerCase();
  const saverOk = webContentsId != null && saverAllowed.has(webContentsId);
  const counts = countsBySite.get(site) || { ads: 0, trackers: 0 };
  const override = overrideFor(site);
  return {
    ready: !!(engines.ads || engines.trackers),
    error: loadError,
    host: site,
    global: globalShields(),
    effective: shieldsFor(site),
    override: override ? override.value : null,
    origin: override ? override.origin : site ? 'https://' + site : '',
    blocked: {
      ads: counts.ads || 0,
      trackers: counts.trackers || 0,
      saved: counts.saved || 0,
      total: (counts.ads || 0) + (counts.trackers || 0),
    },
    total: totalBlocked,
    tab: tabCounts(webContentsId),
    dataSaver: {
      enabled: settings.get('dataSaver') === true,
      blocked: counts.saved || 0,
      total: saverBlocked,
      allowed: saverOk,
    },
    filters: Object.values(LISTS),
  };
}

function setOverride(origin, key, value) {
  const map = settings.get('siteOverrides') || {};
  const target = String(origin || '').toLowerCase();
  if (!/^https?:\/\/[a-z0-9.-]+(:\d+)?$/i.test(target)) return stateFor('');
  const next = Object.assign({}, map);
  const patch = Object.assign({}, next[target] || {});
  if (key) {
    if (value === null || value === undefined) delete patch[key];
    else patch[key] = !!value;
  }
  if (Object.keys(patch).length === 0) delete next[target];
  else next[target] = patch;
  settings.set('siteOverrides', next);
  return stateFor(hostnameOf(target));
}

function clearOverride(origin) {
  const map = settings.get('siteOverrides') || {};
  const target = String(origin || '').toLowerCase();
  const next = Object.assign({}, map);
  delete next[target];
  settings.set('siteOverrides', next);
  return stateFor(hostnameOf(target));
}

function setGlobal(key, value) {
  settings.set('shields.' + key, !!value);
  return globalShields();
}

function setStatsListener(listener) {
  statsListener = listener;
}

function stats() {
  return { total: totalBlocked, counts: Object.fromEntries(countsBySite) };
}

function setSaverAllow(webContentsId, allow) {
  if (webContentsId == null) return;
  if (allow) saverAllowed.add(webContentsId);
  else saverAllowed.delete(webContentsId);
}

function saverStats() {
  return { blocked: saverBlocked, enabled: settings.get('dataSaver') === true };
}

module.exports = {
  init,
  reload,
  allowRequest,
  forgetAllowed,
  allowList,
  blockedFor,
  tabCounts,
  setSaverAllow,
  saverStats,
  attach,
  isReady: () => !!(engines.ads || engines.trackers),
  setSite,
  forgetSite,
  stateFor,
  shieldsFor,
  globalShields,
  setGlobal,
  setOverride,
  clearOverride,
  overrideFor,
  setStatsListener,
  stats,
};
