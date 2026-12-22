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
};

async function main() {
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
  document.getElementById('query').focus();
}

main().catch((err) => console.error('start page failed', err));
