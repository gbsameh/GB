'use strict';

// Focus mode: chosen sites, blocked during chosen windows.
//
// Off by default. When it is on, a site on the list that is visited inside one
// of the windows is not loaded at all; GB shows its own page that says why and
// until when, and that page can turn the whole mode off in one click. Nothing
// is scheduled on the machine, nothing syncs, and the list and the windows live
// in the local settings file.
//
// A window is stored as one compact string: "1,2,3,4,5:09:00-17:00", where the
// days are 0 (Sunday) to 6 (Saturday). Ranges are allowed: "1-5:09:00-17:00".

const settings = require('./settings');

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function config() {
  const stored = settings.get('focus') || {};
  return {
    enabled: stored.enabled === true,
    sites: Array.isArray(stored.sites)
      ? stored.sites.map((value) => String(value).trim().toLowerCase()).filter(Boolean)
      : [],
    windows: Array.isArray(stored.windows) ? stored.windows.map(String) : [],
  };
}

function parseDays(text) {
  const days = new Set();
  for (const part of String(text || '').split(',')) {
    const value = part.trim();
    if (!value) continue;
    const range = /^(\d)-(\d)$/.exec(value);
    if (range) {
      const from = Number(range[1]);
      const to = Number(range[2]);
      if (from >= 0 && from <= 6 && to >= 0 && to <= 6) {
        for (let day = Math.min(from, to); day <= Math.max(from, to); day += 1) days.add(day);
      }
      continue;
    }
    const single = Number(value);
    if (Number.isInteger(single) && single >= 0 && single <= 6) days.add(single);
  }
  return days;
}

function parseMinutes(text) {
  const match = /^(\d{1,2}):(\d{2})$/.exec(String(text || '').trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return null;
  return hours * 60 + minutes;
}

// "1-5:09:00-17:00" -> { days:Set, start:540, end:1020, spec }
function parseWindow(spec) {
  const match = /^([0-9,\-]+)\s*:\s*([0-9:]+)\s*-\s*([0-9:]+)$/.exec(String(spec || '').trim());
  if (!match) return null;
  const days = parseDays(match[1]);
  const start = parseMinutes(match[2]);
  const end = parseMinutes(match[3]);
  if (!days.size || start == null || end == null) return null;
  if (start === end) return null;
  return { days: days, start: start, end: end, spec: String(spec).trim() };
}

function formatWindow(window_) {
  const days = Array.from(window_.days).sort((a, b) => a - b);
  const pad = (value) => (value < 10 ? '0' + value : String(value));
  return (
    days.join(',') +
    ':' +
    pad(Math.floor(window_.start / 60)) +
    ':' +
    pad(window_.start % 60) +
    '-' +
    pad(Math.floor(window_.end / 60)) +
    ':' +
    pad(window_.end % 60)
  );
}

// Is this window covering the given moment?
function windowCovers(window_, now) {
  const day = now.getDay();
  const minutes = now.getHours() * 60 + now.getMinutes();
  if (window_.start < window_.end) {
    return window_.days.has(day) && minutes >= window_.start && minutes < window_.end;
  }
  // A window that runs past midnight: the tail belongs to the next day.
  if (window_.days.has(day) && minutes >= window_.start) return true;
  const previous = (day + 6) % 7;
  return window_.days.has(previous) && minutes < window_.end;
}

function hostMatches(host, sites) {
  const value = String(host || '').toLowerCase();
  if (!value) return null;
  return (
    sites.find((site) => {
      const clean = site.replace(/^www\./, '');
      return value === clean || value.endsWith('.' + clean);
    }) || null
  );
}

// The decision for one address at one moment.
function decide(url, now) {
  const cfg = config();
  if (!cfg.enabled) return { blocked: false };
  let host = '';
  try {
    host = new URL(String(url || '')).hostname.toLowerCase();
  } catch (err) {
    return { blocked: false };
  }
  const site = hostMatches(host, cfg.sites);
  if (!site) return { blocked: false };
  const moment = now instanceof Date ? now : new Date();
  for (const spec of cfg.windows) {
    const window_ = parseWindow(spec);
    if (!window_ || !windowCovers(window_, moment)) continue;
    return { blocked: true, site: site, host: host, window: formatWindow(window_), until: window_.end };
  }
  return { blocked: false, site: site };
}

// A short description of what is on right now, for the settings window.
function status(now) {
  const cfg = config();
  const moment = now instanceof Date ? now : new Date();
  const windows = cfg.windows.map(parseWindow).filter(Boolean).map((window_) => ({
    spec: formatWindow(window_),
    days: Array.from(window_.days).sort((a, b) => a - b).map((day) => DAY_NAMES[day]),
    active: windowCovers(window_, moment),
  }));
  return {
    enabled: cfg.enabled,
    sites: cfg.sites,
    windows: windows,
    active: windows.some((item) => item.active),
    now: moment.toISOString(),
  };
}

function setEnabled(value) {
  const stored = settings.get('focus') || {};
  const next = Object.assign({}, stored, { enabled: !!value });
  settings.set('focus', next);
  return status();
}

function setSites(text) {
  const stored = settings.get('focus') || {};
  const sites = String(text || '')
    .split(/[,\s]+/)
    .map((value) => value.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, ''))
    .filter((value) => /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(value))
    .slice(0, 100);
  const next = Object.assign({}, stored, { sites: sites });
  settings.set('focus', next);
  return status();
}

function addWindow(spec) {
  const window_ = parseWindow(spec);
  if (!window_) return { ok: false, error: 'bad-window', status: status() };
  const stored = settings.get('focus') || {};
  const windows = Array.isArray(stored.windows) ? stored.windows.slice() : [];
  const formatted = formatWindow(window_);
  if (windows.indexOf(formatted) === -1) windows.push(formatted);
  settings.set('focus', Object.assign({}, stored, { windows: windows.slice(0, 20) }));
  return { ok: true, status: status() };
}

function removeWindow(spec) {
  const stored = settings.get('focus') || {};
  const windows = (Array.isArray(stored.windows) ? stored.windows : []).filter((value) => value !== spec);
  settings.set('focus', Object.assign({}, stored, { windows: windows }));
  return { ok: true, status: status() };
}

module.exports = {
  config,
  decide,
  status,
  setEnabled,
  setSites,
  addWindow,
  removeWindow,
  parseWindow,
  formatWindow,
  windowCovers,
  DAY_NAMES,
};
