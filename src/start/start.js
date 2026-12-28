'use strict';

// Start page script. Everything it needs is local: the language comes from the
// app settings through gb://start/lang, the words from the shared locale files,
// and the colours plus the wallpaper from the active theme through
// gb://start/theme. No second copy of the strings lives here.

const LINKS = [
  { label: 'YouTube', url: 'https://www.youtube.com/' },
  { label: 'Wikipedia', url: 'https://ar.wikipedia.org/' },
  { label: 'WhatsApp', url: 'https://web.whatsapp.com/' },
  { label: 'Gmail', url: 'https://mail.google.com/' },
  { label: 'Facebook', url: 'https://www.facebook.com/' },
  { label: 'GitHub', url: 'https://github.com/' },
];

const SEARCH_URL = 'https://duckduckgo.com/?q=';

const state = {
  lang: 'ar',
  strings: {},
  theme: null,
  isPrivate: false,
  isTor: false,
};

async function readJson(path) {
  const response = await fetch(path, { cache: 'no-store' });
  if (!response.ok) throw new Error('HTTP ' + response.status);
  return response.json();
}

function looksLikeAddress(text) {
  if (/\s/.test(text)) return false;
  if (/^localhost(:\d+)?(\/.*)?$/i.test(text)) return true;
  if (/^\d{1,3}(\.\d{1,3}){3}(:\d+)?(\/.*)?$/.test(text)) return true;
  return /^[^\s@/?#@:]+(\.[^\s@/?#@:]+)+(:\d+)?([/?#].*)?$/i.test(text);
}

function go(rawValue) {
  const text = String(rawValue || '').trim();
  if (!text) return;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) {
    window.location.href = text;
    return;
  }
  if (looksLikeAddress(text)) {
    window.location.href = 'https://' + text;
    return;
  }
  window.location.href = SEARCH_URL + encodeURIComponent(text);
}

function applyTheme(theme) {
  if (!theme || !theme.tokens) return;
  state.theme = theme;
  const root = document.documentElement;
  for (const [name, value] of Object.entries(theme.tokens)) root.style.setProperty(name, value);
  root.dataset.mode = theme.dark ? 'dark' : 'light';
  // Only themes that define a pattern get the extra layer at all.
  document.body.classList.toggle('has-pattern', !!theme.tokens['--start-bg-image']);

  const body = document.body;
  if (theme.wallpaper) {
    body.classList.add('has-wallpaper');
    body.style.backgroundImage = 'url("' + theme.wallpaper + '")';
    body.style.backgroundSize = 'cover';
    body.style.backgroundPosition = 'center';
    body.style.backgroundRepeat = 'no-repeat';
  } else {
    // No wallpaper (or the user's file is gone): fall back to the theme's own
    // gradient, which the stylesheet draws from the accent tokens.
    body.classList.remove('has-wallpaper');
    body.style.backgroundImage = '';
  }
}

function applyStrings() {
  const start = state.strings.start || {};
  const app = state.strings.app || {};

  document.documentElement.lang = state.lang;
  document.documentElement.dir = state.lang === 'ar' ? 'rtl' : 'ltr';
  document.title = app.name || 'GB';

  document.getElementById('tagline').textContent = start.tagline || '';
  const query = document.getElementById('query');
  query.placeholder = start.searchPlaceholder || '';
  query.setAttribute('aria-label', start.searchPlaceholder || 'search');
  document.getElementById('links-title').textContent = start.linksTitle || '';
  document.getElementById('footer').textContent = start.footer || '';

  const privateNote = document.getElementById('private-note');
  privateNote.textContent = state.isTor ? start.torNote || start.privateNote || '' : start.privateNote || '';
  privateNote.hidden = !(state.isPrivate || state.isTor);

  const linksBlock = document.querySelector('.links-block');
  const tiles = !state.theme || state.theme.startTiles !== false;
  linksBlock.hidden = !tiles;
}

// Bookmarks and recent history, read through the gb:// bridge. Both are
// optional: if the bridge is missing the start page still works.
function chip(label, url, title) {
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.textContent = label;
  if (title) anchor.title = title;
  return anchor;
}

async function loadStore() {
  const bridge = window.gbStore;
  if (!bridge) return;
  const strings = state.strings || {};
  const bookmarksTitle = (strings.bookmarks && strings.bookmarks.title) || 'Bookmarks';
  const historyTitle = (strings.history && strings.history.recent) || 'Recently visited';

  try {
    const data = await bridge.call('store:bookmarks');
    const list = (data && data.bookmarks) || [];
    const box = document.getElementById('bookmarks-chips');
    box.textContent = '';
    const recent = list.slice(-10).reverse();
    for (const item of recent) box.appendChild(chip(item.title || item.url, item.url, item.url));
    document.getElementById('bookmarks-title').textContent = bookmarksTitle;
    document.getElementById('bookmarks-block').hidden = !recent.length;
  } catch (err) {
    document.getElementById('bookmarks-block').hidden = true;
  }

  try {
    const data = await bridge.call('store:history', { op: 'list', limit: 40 });
    const entries = (data && data.entries) || [];
    const seen = new Set();
    const box = document.getElementById('history-chips');
    box.textContent = '';
    for (const entry of entries) {
      const host = entry.host || entry.url;
      if (seen.has(host)) continue;
      seen.add(host);
      box.appendChild(chip(entry.title || host, entry.url, entry.url));
      if (seen.size >= 8) break;
    }
    document.getElementById('history-title').textContent = historyTitle;
    document.getElementById('history-block').hidden = !seen.size;
  } catch (err) {
    document.getElementById('history-block').hidden = true;
  }
}

async function loadMotion() {
  try {
    const theme = await readJson('/theme');
    document.documentElement.classList.toggle('reduce-motion', !!theme.reduceMotion);
  } catch (err) {
    /* the page still works without it */
  }
}

async function loadTheme() {
  try {
    const theme = await readJson('/theme');
    applyTheme(theme);
    applyStrings();
  } catch (err) {
    console.error('start page: could not load the theme', err);
  }
}

async function loadLanguage() {
  try {
    const info = await readJson('/lang');
    state.lang = info.lang === 'en' ? 'en' : 'ar';
    state.strings = await readJson('/locales/' + state.lang + '.json');
  } catch (err) {
    console.error('start page: could not load the strings', err);
  }
  applyStrings();
}

// The browser calls these after a theme or language change, so open start pages
// follow along without a reload.
window.gbApplyTheme = () => {
  loadTheme();
};
window.gbApplyLanguage = async () => {
  await loadLanguage();
  await loadTheme();
  await loadMotion();
  await loadStore();
};

async function main() {
  if (window.GBBrand) window.GBBrand.render(document);
  const params = new URLSearchParams(window.location.search);
  state.isPrivate = params.get('private') === '1';
  state.isTor = params.get('tor') === '1';
  if (state.isPrivate || state.isTor) document.body.classList.add('private');

  const links = document.getElementById('links');
  for (const item of LINKS) {
    const anchor = document.createElement('a');
    anchor.href = item.url;
    anchor.textContent = item.label;
    links.appendChild(anchor);
  }

  document.getElementById('search-form').addEventListener('submit', (event) => {
    event.preventDefault();
    go(document.getElementById('query').value);
  });

  await loadLanguage();
  await loadTheme();
  await loadMotion();
  await loadStore();
  document.getElementById('query').focus();
}

// The launch assembly: once per session, on the first window only. The vector
// mark draws itself, then the lit cut takes its place. A start page opened
// later shows the settled mark straight away.
function playLaunchAssembly() {
  const brand = document.getElementById('brand');
  const depth = document.getElementById('brand-depth');
  if (!brand) return;
  let already = false;
  try {
    already = window.sessionStorage.getItem('gb-assembled') === '1';
  } catch (err) {
    already = false;
  }
  const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (already || reduced) {
    if (depth) depth.hidden = false;
    const flat = brand.querySelector('.brand-flat');
    if (flat) flat.hidden = true;
    return;
  }
  brand.classList.add('assembling');
  setTimeout(() => {
    brand.classList.remove('assembling');
    // The lit cut takes over once the mark is complete, and only in the dark
    // theme: on paper the ring is dark and the light cut would vanish.
    const dark = document.documentElement.dataset.mode !== 'light';
    if (dark && depth) {
      depth.hidden = false;
      const flat = brand.querySelector('.brand-flat');
      if (flat) flat.hidden = true;
    }
    try {
      window.sessionStorage.setItem('gb-assembled', '1');
    } catch (err) {
      /* private mode: it plays again next time, which is harmless */
    }
  }, 1060);
}

playLaunchAssembly();

main().catch((err) => console.error('start page failed', err));
