'use strict';

// One settings module for the whole app: one schema, one JSON file, validated
// on load so a corrupted or hand-edited file falls back to defaults instead of
// breaking startup.

const { app } = require('electron');
const fs = require('fs');
const path = require('path');

const SHIELD_FIELDS = {
  ads: { type: 'boolean', default: true },
  trackers: { type: 'boolean', default: true },
  thirdPartyCookies: { type: 'boolean', default: false },
  fingerprinting: { type: 'boolean', default: false },
  httpsOnly: { type: 'boolean', default: false },
};

const SCHEMA = {
  language: { type: 'enum', values: ['ar', 'en'], default: 'ar' },
  theme: { type: 'string', default: 'modern', maxLength: 64 },
  mode: { type: 'enum', values: ['light', 'dark', 'system'], default: 'dark' },
  wallpaper: { type: 'string', default: '01-volumetric-glass', maxLength: 64 },
  wallpaperPath: { type: 'string', default: '', maxLength: 4096 },
  startTiles: { type: 'boolean', default: true },
  dataSaver: { type: 'boolean', default: false },
  clearHistoryOnExit: { type: 'boolean', default: false },
  reduceMotion: { type: 'boolean', default: false },
  shieldsAllow: { type: 'stringList', default: [], maxItems: 200, maxLength: 2048 },
  focus: {
    type: 'object',
    fields: {
      enabled: { type: 'boolean', default: false },
      sites: { type: 'stringList', default: [], maxItems: 100, maxLength: 200 },
      windows: { type: 'stringList', default: [], maxItems: 20, maxLength: 60 },
    },
  },
  autoMinimize: {
    type: 'object',
    fields: {
      enabled: { type: 'boolean', default: false },
      minutes: { type: 'number', default: 5, min: 1, max: 120 },
    },
  },
  transparency: {
    type: 'object',
    fields: {
      chromeAlpha: { type: 'number', default: 100, min: 20, max: 100 },
      window: { type: 'boolean', default: false },
      pageDim: { type: 'number', default: 0, min: 0, max: 80 },
    },
  },
  assistant: {
    type: 'object',
    fields: {
      endpoint: { type: 'string', default: '', maxLength: 300 },
      model: { type: 'string', default: '', maxLength: 120 },
      hidden: { type: 'boolean', default: false },
    },
  },
  reader: {
    type: 'object',
    fields: {
      fontSize: { type: 'number', default: 19, min: 14, max: 30 },
      width: { type: 'enum', values: ['narrow', 'normal', 'wide'], default: 'normal' },
      theme: { type: 'enum', values: ['auto', 'light', 'dark'], default: 'auto' },
    },
  },
  translate: {
    type: 'object',
    fields: {
      enabled: { type: 'boolean', default: true },
      provider: { type: 'enum', values: ['lingva', 'libre'], default: 'lingva' },
      endpoint: { type: 'string', default: '', maxLength: 300 },
      apiKey: { type: 'string', default: '', maxLength: 300 },
      target: { type: 'enum', values: ['', 'ar', 'en'], default: '' },
    },
  },
  // The two paper sounds. Off by default: he asked for a quiet browser by
  // default and a switch for anyone who wants the sound.
  sounds: {
    type: 'object',
    fields: {
      tabs: { type: 'boolean', default: false },
    },
  },
  tabs: {
    type: 'object',
    fields: {
      sleepMinutes: { type: 'number', default: 30, min: 0, max: 1440 },
      // How tabs are shown: the strip, the sidebar, or both. New optional
      // surfaces start off, so the strip alone is the default.
      layout: { type: 'enum', values: ['strip', 'sidebar', 'both'], default: 'strip' },
      // auto follows the interface language: right in Arabic, left in English.
      sidebarSide: { type: 'enum', values: ['auto', 'left', 'right'], default: 'auto' },
      sidebarWidth: { type: 'number', default: 260, min: 200, max: 480 },
    },
  },
  // The audio mixer: one master level, an optional normalization toggle, and a
  // level remembered per site (0 means muted for that site).
  audio: {
    type: 'object',
    fields: {
      master: { type: 'number', default: 1, min: 0, max: 1 },
      normalize: { type: 'boolean', default: false },
      sites: { type: 'plain', default: {}, maxEntries: 300 },
    },
  },
  // Video quality: the display preset, and whether GB asks sites for their best
  // stream. The picture enhancement is off by default.
  videoQuality: {
    type: 'object',
    fields: {
      preset: { type: 'enum', values: ['off', 'natural', 'vivid', 'cinema', 'sharp'], default: 'off' },
      preferHighest: { type: 'boolean', default: true },
    },
  },
  // Nothing remembered: what GB keeps between visits. History and the download
  // list are off by default; cookies and caches stay, because a login that does
  // not survive a restart and a second visit that is slow are not acceptable.
  privacy: {
    type: 'object',
    fields: {
      keepHistory: { type: 'boolean', default: false },
      keepDownloads: { type: 'boolean', default: false },
      keepCaches: { type: 'boolean', default: true },
    },
  },
  notifications: {
    type: 'object',
    fields: {
      mode: { type: 'enum', values: ['windows', 'window'], default: 'windows' },
      corner: {
        type: 'enum',
        values: ['top-right', 'top-left', 'bottom-right', 'bottom-left'],
        default: 'top-right',
      },
      width: { type: 'number', default: 380, min: 300, max: 560 },
      sound: { type: 'enum', values: ['chime', 'ding', 'pop', 'none'], default: 'chime' },
      seconds: { type: 'number', default: 6, min: 3, max: 30 },
      sites: { type: 'sites', default: {}, maxEntries: 400 },
    },
  },
  palette: {
    type: 'object',
    fields: {
      shortcut: { type: 'string', default: 'CommandOrControl+Shift+K', maxLength: 40 },
    },
  },
  shields: { type: 'object', fields: SHIELD_FIELDS },
  siteOverrides: { type: 'map', default: {}, maxEntries: 400 },
  downloads: {
    type: 'object',
    fields: {
      dir: { type: 'string', default: '', maxLength: 4096 },
      askWhereToSave: { type: 'boolean', default: false },
      history: { type: 'history', default: [], maxItems: 60 },
      concurrency: { type: 'number', default: 2, min: 1, max: 5 },
    },
  },
  images: {
    type: 'object',
    fields: {
      dir: { type: 'string', default: '', maxLength: 4096 },
      minWidth: { type: 'number', default: 100, min: 0, max: 4000 },
      minHeight: { type: 'number', default: 100, min: 0, max: 4000 },
      types: { type: 'stringList', default: ['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif'], maxItems: 12 },
      picker: { type: 'plain', default: {}, maxEntries: 200 },
    },
  },
  floatingVideo: { type: 'object', fields: { alwaysOnTop: { type: 'boolean', default: true } } },
  tor: { type: 'object', fields: { enabled: { type: 'boolean', default: false } } },
  // Virtual camera (OBS). The OBS password is stored encrypted by the OS, never
  // as text; everything else here is an ordinary preference.
  camera: {
    type: 'object',
    fields: {
      host: { type: 'string', default: '127.0.0.1', maxLength: 128 },
      port: { type: 'number', default: 4455, min: 1, max: 65535 },
      passwordEnc: { type: 'string', default: '', maxLength: 4096 },
      file: { type: 'string', default: '', maxLength: 4096 },
      files: { type: 'stringList', default: [], maxItems: 500, maxLength: 4096 },
      loop: { type: 'boolean', default: true },
      fit: { type: 'enum', values: ['fit', 'fill'], default: 'fit' },
      muted: { type: 'boolean', default: false },
      volume: { type: 'number', default: 100, min: 0, max: 100 },
    },
  },
  // Pages kept aside for the restart an update needs. Written only by the
  // updater right before it restarts, and cleared when the next launch reads it.
  update: { type: 'object', fields: { restoreTabs: { type: 'stringList', default: [], maxItems: 40, maxLength: 4096 } } },
};

const ORIGIN_RE = /^https?:\/\/[a-z0-9.-]+(:\d+)?$/i;

let data = null;

function filePath() {
  return path.join(app.getPath('userData'), 'settings.json');
}

function defaults() {
  const out = {};
  for (const [key, spec] of Object.entries(SCHEMA)) out[key] = defaultFor(spec);
  return out;
}

function defaultFor(spec) {
  if (spec.type === 'object') {
    const out = {};
    for (const [key, child] of Object.entries(spec.fields)) out[key] = defaultFor(child);
    return out;
  }
  if (Array.isArray(spec.default)) return JSON.parse(JSON.stringify(spec.default));
  if (spec.default && typeof spec.default === 'object') return JSON.parse(JSON.stringify(spec.default));
  return spec.default;
}

function validateHistory(value, spec) {
  if (!Array.isArray(value)) return [];
  return value
    .filter((item) => item && typeof item === 'object' && typeof item.path === 'string')
    .slice(0, spec.maxItems || 60)
    .map((item) => ({
      path: String(item.path).slice(0, 4096),
      name: typeof item.name === 'string' ? item.name.slice(0, 300) : '',
      at: Number(item.at) || Date.now(),
      size: Number(item.size) || 0,
    }));
}

// A site answer is one word: allowed or blocked. Kept apart from the shield
// overrides because it answers a different question about the same site.
function validateSiteAnswers(value, spec) {
  const out = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return out;
  let count = 0;
  for (const [origin, answer] of Object.entries(value)) {
    if (count >= (spec.maxEntries || 400)) break;
    if (!ORIGIN_RE.test(origin)) continue;
    if (answer !== 'allow' && answer !== 'deny') continue;
    out[origin.toLowerCase()] = answer;
    count += 1;
  }
  return out;
}

function validateOverrides(value, spec) {
  const out = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return out;
  let count = 0;
  for (const [origin, patch] of Object.entries(value)) {
    if (count >= (spec.maxEntries || 400)) break;
    if (!ORIGIN_RE.test(origin) || !patch || typeof patch !== 'object') continue;
    const clean = {};
    let any = false;
    for (const [key, spec2] of Object.entries(SHIELD_FIELDS)) {
      if (typeof patch[key] === 'boolean') {
        clean[key] = patch[key];
        any = true;
      }
    }
    if (!any) continue;
    out[origin.toLowerCase()] = clean;
    count += 1;
  }
  return out;
}

function validateValue(value, spec) {
  switch (spec.type) {
    case 'boolean':
      return typeof value === 'boolean' ? value : spec.default;
    case 'string':
      return typeof value === 'string' && value.length <= (spec.maxLength || 512) ? value : spec.default;
    case 'enum':
      return spec.values.includes(value) ? value : spec.default;
    case 'number': {
      const num = Number(value);
      if (!Number.isFinite(num)) return spec.default;
      const min = typeof spec.min === 'number' ? spec.min : -Infinity;
      const max = typeof spec.max === 'number' ? spec.max : Infinity;
      return Math.min(max, Math.max(min, num));
    }
    case 'stringList':
      return Array.isArray(value)
        ? value.filter((item) => typeof item === 'string' && item.length <= (spec.maxLength || 40)).slice(0, spec.maxItems || 20)
        : JSON.parse(JSON.stringify(spec.default));
    case 'plain': {
      const out = {};
      if (!value || typeof value !== 'object' || Array.isArray(value)) return out;
      let count = 0;
      for (const [key, item] of Object.entries(value)) {
        if (count >= (spec.maxEntries || 200)) break;
        if (typeof key !== 'string' || key.length > 200) continue;
        if (typeof item === 'number' && Number.isFinite(item)) out[key] = item;
        else if (typeof item === 'boolean') out[key] = item;
        else if (typeof item === 'string' && item.length <= 200) out[key] = item;
        else continue;
        count += 1;
      }
      return out;
    }
    case 'history':
      return validateHistory(value, spec);
    case 'map':
      return validateOverrides(value, spec);
    case 'sites':
      return validateSiteAnswers(value, spec);
    case 'object': {
      const stored = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
      const out = {};
      for (const [key, child] of Object.entries(spec.fields)) {
        out[key] = validateValue(stored[key], child);
      }
      return out;
    }
    default:
      return spec.default;
  }
}

function validate(candidate) {
  const out = {};
  for (const [key, spec] of Object.entries(SCHEMA)) {
    out[key] = validateValue(candidate ? candidate[key] : undefined, spec);
  }
  return out;
}

function load() {
  if (data) return data;
  let stored = null;
  try {
    stored = JSON.parse(fs.readFileSync(filePath(), 'utf8'));
  } catch (err) {
    stored = null; // missing or broken file: start from defaults
  }
  data = validate(stored);
  return data;
}

function save() {
  const target = filePath();
  const tmp = target + '.tmp';
  try {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmp, target);
  } catch (err) {
    console.error('[settings] could not save settings:', err && err.message);
  }
}

function get(key) {
  const store = load();
  return key.split('.').reduce((acc, part) => (acc == null ? acc : acc[part]), store);
}

function set(key, value) {
  const store = load();
  const parts = key.split('.');
  const last = parts.pop();
  const clone = JSON.parse(JSON.stringify(store));
  let node = clone;
  for (const part of parts) {
    if (!node[part] || typeof node[part] !== 'object') node[part] = {};
    node = node[part];
  }
  node[last] = value;
  // Validate the whole tree; an invalid value simply keeps the old one.
  data = validate(clone);
  save();
  return get(key);
}

function all() {
  return JSON.parse(JSON.stringify(load()));
}

function reset() {
  data = defaults();
  save();
  return all();
}

function setLanguage(language) {
  return set('language', language === 'en' ? 'en' : 'ar');
}

module.exports = { get, set, all, reset, setLanguage, defaults, filePath, SHIELD_FIELDS, SCHEMA };
