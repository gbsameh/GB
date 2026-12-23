'use strict';

// Two dimensions:
//   accent theme  - one JSON file per theme in src/themes
//   mode          - light | dark | system (system follows Windows live)
//
// A theme file holds an "accent" token block plus a "dark" and a "light"
// palette. The tokens we hand to the UI are the accent block merged with the
// palette of the resolved mode, so every surface can paint itself from CSS
// custom properties alone.

const fs = require('fs');
const path = require('path');
const { nativeTheme } = require('electron');

const settings = require('./settings');

const THEMES_DIR = path.join(__dirname, '..', 'themes');
const WALLPAPERS_DIR = path.join(__dirname, '..', '..', 'assets', 'wallpapers');
const WALLPAPER_NAMES = {
  '01-volumetric-glass': { ar: 'زجاج حجمي', en: 'Volumetric Glass' },
  '02-silk-ribbons': { ar: 'شرائط حرير', en: 'Silk Ribbons' },
  '03-caustic-slabs': { ar: 'ألواح ضوئية', en: 'Caustic Slabs' },
  '04-dune-horizon': { ar: 'أفق الكثبان', en: 'Dune Horizon' },
  '05-pearl-light': { ar: 'لؤلؤي فاتح', en: 'Pearl Light' },
};
// One generated gradient per theme, used when a wallpaper file is missing.
const FALLBACK_PREFIX = 'fallback-';
const DEFAULT_THEME = 'modern';
const MODES = ['light', 'dark', 'system'];

let cache = null;

const FALLBACK = {
  id: DEFAULT_THEME,
  order: 0,
  name: { ar: 'حديث', en: 'Modern' },
  startBg: 'wallpaper',
  accent: {
    '--accent': '#3DDC97',
    '--accent-soft': 'rgba(61, 220, 151, 0.16)',
    '--wordmark-2': '#5FE3AE',
    '--start-glow-1': 'rgba(61, 220, 151, 0.18)',
    '--start-glow-2': 'rgba(61, 220, 151, 0.08)',
    '--private': '#B07CFF',
  },
  palettes: {
    dark: {
      '--bg': '#0F1218',
      '--surface': '#151A21',
      '--surface-2': '#1B222B',
      '--surface-3': '#232C37',
      '--border': '#2A3441',
      '--text': '#E8EEF2',
      '--text-muted': '#93A1AE',
      '--danger': '#FF6B6B',
      '--shadow': '0 18px 44px rgba(0, 0, 0, 0.45)',
      '--tab-active-bg': '#1B222B',
      '--wordmark-1': '#FFFFFF',
      '--accent-contrast': '#062018',
    },
    light: {
      '--bg': '#F4F8F6',
      '--surface': '#FFFFFF',
      '--surface-2': '#EAF2EE',
      '--surface-3': '#DDE9E3',
      '--border': '#CFDDD6',
      '--text': '#10201A',
      '--text-muted': '#556A61',
      '--danger': '#C43D3D',
      '--shadow': '0 10px 30px rgba(16, 32, 26, 0.10)',
      '--tab-active-bg': '#FFFFFF',
      '--wordmark-1': '#12261F',
      '--accent-contrast': '#04231A',
    },
  },
};

function loadAll() {
  if (cache) return cache;
  const themes = [];
  let files = [];
  try {
    files = fs.readdirSync(THEMES_DIR).filter((name) => name.endsWith('.json'));
  } catch (err) {
    console.error('[themes] cannot read the themes folder:', err && err.message);
  }
  for (const file of files) {
    try {
      const raw = JSON.parse(fs.readFileSync(path.join(THEMES_DIR, file), 'utf8'));
      if (!raw || !raw.id || !raw.accent || !raw.palettes) continue;
      if (!raw.palettes.dark || !raw.palettes.light) continue;
      // fonts and decor are just more custom properties: merge them into the
      // accent block so tokens() hands the UI one flat map.
      const accent = Object.assign({}, raw.accent, raw.fonts || {}, raw.decor || {});
      themes.push({
        id: String(raw.id),
        order: Number(raw.order) || 99,
        name: {
          ar: (raw.name && raw.name.ar) || raw.id,
          en: (raw.name && raw.name.en) || raw.id,
        },
        accent: accent,
        startBg: raw.startBg === 'theme' ? 'theme' : 'wallpaper',
        palettes: raw.palettes,
      });
    } catch (err) {
      console.error('[themes] skipping broken theme file', file, err && err.message);
    }
  }
  themes.sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
  cache = themes.length ? themes : [FALLBACK];
  return cache;
}

function list() {
  return loadAll().map((theme) => ({
    id: theme.id,
    name: theme.name,
    accent: theme.accent['--accent'] || '#3DDC97',
  }));
}

function get(id) {
  const themes = loadAll();
  return themes.find((theme) => theme.id === id) || themes[0];
}

function activeId() {
  const stored = settings.get('theme');
  const themes = loadAll();
  return themes.some((theme) => theme.id === stored) ? stored : themes[0].id;
}

function setActive(id) {
  const themes = loadAll();
  if (!themes.some((theme) => theme.id === id)) return activeId();
  settings.set('theme', id);
  return id;
}

function mode() {
  const stored = settings.get('mode');
  return MODES.includes(stored) ? stored : 'dark';
}

function resolvedMode() {
  const current = mode();
  if (current === 'system') return nativeTheme.shouldUseDarkColors ? 'dark' : 'light';
  return current;
}

function setMode(next) {
  const value = MODES.includes(next) ? next : 'dark';
  settings.set('mode', value);
  nativeTheme.themeSource = value;
  return value;
}

// Keep Chromium's own UI (native menus, dialogs, form controls) in step with
// the chosen mode, including when Windows switches while "system" is selected.
function applyThemeSource() {
  nativeTheme.themeSource = mode();
}

function tokens() {
  const theme = get(activeId());
  const palette = theme.palettes[resolvedMode()] || theme.palettes.dark;
  return Object.assign({}, theme.accent, palette);
}

// The built-in wallpaper set that ships with the app.
function wallpapers() {
  let files = [];
  try {
    files = fs
      .readdirSync(WALLPAPERS_DIR)
      .filter((name) => /\.(jpe?g|png|webp)$/i.test(name))
      .filter((name) => name.indexOf(FALLBACK_PREFIX) !== 0);
  } catch (err) {
    files = [];
  }
  return files
    .map((file) => {
      const id = path.basename(file, path.extname(file)).toLowerCase();
      return {
        id,
        file,
        name: WALLPAPER_NAMES[id] || { ar: id, en: id },
        url: 'gb://start/wallpaper/' + encodeURIComponent(file),
      };
    })
    .sort((a, b) => a.id.localeCompare(b.id));
}

function builtinWallpaper() {
  const chosen = settings.get('wallpaper');
  const list = wallpapers();
  const found = list.find((item) => item.id === chosen);
  if (found) return found;
  if (list.length) return list[0];
  return null;
}

// A gradient that always exists, one per accent theme, for when the chosen
// wallpaper file is gone.
function fallbackWallpaper() {
  const theme = activeId();
  const candidates = [FALLBACK_PREFIX + theme + '.jpg', FALLBACK_PREFIX + 'mint.jpg'];
  for (const name of candidates) {
    const file = path.join(WALLPAPERS_DIR, name);
    try {
      if (fs.existsSync(file)) return { id: name.replace(/\.jpg$/, ''), file: name, url: 'gb://start/wallpaper/' + encodeURIComponent(name) };
    } catch (err) {
      /* try the next one */
    }
  }
  return null;
}

function wallpaper() {
  const configured = settings.get('wallpaperPath');
  if (!configured || typeof configured !== 'string') return null;
  try {
    if (!fs.existsSync(configured) || !fs.statSync(configured).isFile()) return null;
  } catch (err) {
    return null;
  }
  return configured;
}

function payload() {
  const transparency = require('./transparency');
  const theme = get(activeId());
  const userWallpaper = wallpaper();
  // A theme that carries its own paper, sand or star field shows that instead
  // of the stock wallpaper; a wallpaper the user picked himself always wins.
  const builtin = theme.startBg === 'theme' ? null : builtinWallpaper();
  return {
    themeId: theme.id,
    reduceMotion: require('./settings').get('reduceMotion') === true,
    themeName: theme.name,
    mode: mode(),
    resolvedMode: resolvedMode(),
    dark: resolvedMode() === 'dark',
    tokens: tokens(),
    // The chrome gets the same tokens, with translucent surfaces when the user
    // asked for them. The page area is never touched by this.
    chromeTokens: transparency.chromeTokens(tokens()),
    transparency: transparency.status(),
    wallpaper: userWallpaper ? 'gb://start/wallpaper' : builtin ? builtin.url : null,
    wallpaperKind: userWallpaper ? 'user' : builtin ? 'builtin' : 'theme',
    wallpapers: wallpapers(),
    startTiles: settings.get('startTiles') !== false,
    themes: list(),
    modes: MODES,
  };
}

function refresh() {
  cache = null;
  return loadAll();
}

module.exports = {
  wallpapers,
  builtinWallpaper,
  fallbackWallpaper,
  list,
  get,
  activeId,
  setActive,
  mode,
  resolvedMode,
  setMode,
  applyThemeSource,
  tokens,
  wallpaper,
  payload,
  refresh,
  MODES,
  DEFAULT_THEME,
};
