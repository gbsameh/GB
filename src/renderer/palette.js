'use strict';

// The command palette: one box over the window where he types instead of
// hunting for a button.
//
// The matching half is plain functions with no DOM, so it is tested in node with
// the same Arabic folding the interface needs. The drawing half only runs in the
// window.

/* ---------- matching ---------- */

// Arabic written with and without hamza, taa marbuta and alef maqsura are the
// same word to a reader, so they are the same word to the search too. Diacritics
// are dropped for the same reason.
function normalise(text) {
  return String(text === undefined || text === null ? '' : text)
    .toLowerCase()
    .replace(/[\u064B-\u0652\u0670\u06D6-\u06ED]/g, '')
    .replace(/\u0640/g, '')
    .replace(/[\u0623\u0625\u0622\u0671]/g, '\u0627')
    .replace(/\u0629/g, '\u0647')
    .replace(/\u0649/g, '\u064A')
    .replace(/\u0624/g, '\u0648')
    .replace(/\u0626/g, '\u064A')
    .replace(/\s+/g, ' ')
    .trim();
}

function words(text) {
  return normalise(text).split(' ').filter(Boolean);
}

// Higher is better; 0 means "no match". A title that starts with what he typed
// beats a title that merely contains it, which beats a match in the address.
function scoreEntry(entry, query) {
  const needle = normalise(query);
  if (!needle) return 1;
  const title = normalise(entry.title);
  const subtitle = normalise(entry.subtitle);
  const keywords = normalise(entry.keywords);
  let score = 0;
  if (title === needle) score = 120;
  else if (title.startsWith(needle)) score = 100;
  else if (title.indexOf(' ' + needle) > 0) score = 80;
  else if (title.indexOf(needle) >= 0) score = 60;
  else if (subtitle.indexOf(needle) >= 0) score = 40;
  else if (keywords.indexOf(needle) >= 0) score = 30;
  if (!score) {
    // Every word he typed appearing somewhere is still a match, just a weak one.
    const haystack = title + ' ' + subtitle + ' ' + keywords;
    const parts = words(query);
    if (parts.length > 1 && parts.every((part) => haystack.indexOf(part) >= 0)) score = 20;
  }
  return score;
}

// The list he sees: best match first, and nothing at all when nothing matches.
function rank(entries, query, limit) {
  const cap0 = limit || 40;
  // With nothing typed the list is not a search: tabs first, then apps, then
  // actions, in the order they were collected.
  if (!normalise(query)) return entries.slice(0, cap0);
  const scored = [];
  for (const entry of entries) {
    const score = scoreEntry(entry, query);
    if (score > 0) scored.push({ entry: entry, score: score });
  }
  scored.sort((a, b) => (b.score - a.score) || String(a.entry.title).localeCompare(String(b.entry.title)));
  const cap = limit || 40;
  return scored.slice(0, cap).map((item) => item.entry);
}

// Enter must never fire on an empty list, and never on a stale highlight.
function runnable(items, index) {
  if (!Array.isArray(items) || !items.length) return null;
  const item = items[index];
  if (!item || typeof item.run !== 'function') return null;
  return item;
}

// A label for the fallback row: an address goes somewhere, anything else is a
// search. The browser's own rule still decides when the row runs.
function looksLikeAddress(text) {
  const value = String(text || '').trim();
  if (!value) return false;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) return true;
  if (/^(localhost|\d{1,3}(\.\d{1,3}){3})(:\d+)?(\/|$)/i.test(value)) return true;
  return /^[^\s/]+\.[^\s]{2,}(\/|$)/.test(value) && value.indexOf(' ') === -1;
}

/* ---------- the window ---------- */

if (typeof document !== 'undefined' && document.getElementById('palette')) {
  const overlay = document.getElementById('palette');
  const input = document.getElementById('palette-input');
  const listNode = document.getElementById('palette-list');
  const hintNode = document.getElementById('palette-hint');

  let items = [];
  let visible = [];
  let index = 0;
  let opened = false;
  let built = 0;

  const translate = (key) => (window.gbChrome && window.gbChrome.t ? window.gbChrome.t(key) : key);

  function actions() {
    const panels = [
      ['downloads', 'palette.actDownloads'],
      ['settings', 'palette.actSettings'],
      ['audio', 'palette.actAudio'],
      ['quality', 'palette.actQuality'],
      ['privacy', 'palette.actPrivacy'],
      ['notify', 'palette.actNotify'],
      ['apps', 'palette.actApps'],
      ['extensions', 'palette.actExtensions'],
      ['footprint', 'palette.actFootprint'],
    ];
    const list = [
      { title: translate('palette.actNewTab'), keywords: 'new tab', run: () => window.gb.tabs.create('') },
      { title: translate('palette.actShot'), keywords: 'screenshot shot capture', run: () => window.gb.shot.start('visible') },
      { title: translate('palette.actNewPrivate'), keywords: 'private incognito', run: () => window.gb.window.newPrivate() },
      { title: translate('palette.actReload'), keywords: 'reload refresh', run: () => window.gb.tabs.nav('reload') },
      { title: translate('palette.actBack'), keywords: 'back', run: () => window.gb.tabs.nav('back') },
      { title: translate('palette.actForward'), keywords: 'forward', run: () => window.gb.tabs.nav('forward') },
      { title: translate('palette.actClear'), keywords: 'clear history cookies saved', run: () => window.gb.privacy.clear() },
      { title: translate('palette.actHistoryPage'), keywords: 'history', run: () => window.gb.tabs.create('gb://history/') },
      { title: translate('palette.actBookmarksPage'), keywords: 'bookmarks', run: () => window.gb.tabs.create('gb://bookmarks/') },
      { title: translate('palette.actDownloadsPage'), keywords: 'downloads page', run: () => window.gb.tabs.create('gb://downloads/') },
    ];
    for (const pair of panels) {
      list.push({
        title: translate(pair[1]),
        keywords: 'panel ' + pair[0],
        run: () => {
          if (window.gbChrome && window.gbChrome.openPanel) window.gbChrome.openPanel(pair[0]);
        },
      });
    }
    return list.map((item) => Object.assign({ kind: 'action', subtitle: '' }, item));
  }

  async function collect() {
    const tabs = (window.gbChrome && window.gbChrome.tabs ? window.gbChrome.tabs() : []) || [];
    const entries = [];
    for (const tab of tabs) {
      entries.push({
        kind: 'tab',
        title: tab.title || tab.url || translate('palette.untitled'),
        subtitle: tab.url || '',
        keywords: tab.host || '',
        run: () => window.gb.tabs.activate(tab.id),
      });
    }
    try {
      const result = await window.gb.apps.list();
      for (const app of (result && result.apps) || []) {
        entries.push({
          kind: 'app',
          title: app.name,
          subtitle: app.host,
          keywords: 'app ' + app.host,
          run: () => window.gb.apps.open(app.id),
        });
      }
    } catch (err) {
      /* no apps yet */
    }
    return entries.concat(actions());
  }

  function fallbackEntry() {
    const text = input.value.trim();
    if (!text) return null;
    const address = looksLikeAddress(text);
    return {
      kind: 'go',
      title: address ? translate('palette.open').replace('{text}', text) : translate('palette.search').replace('{text}', text),
      subtitle: '',
      keywords: text,
      run: () => window.gb.tabs.navigate(text),
    };
  }

  function draw() {
    const query = input.value;
    const fallback = fallbackEntry();
    const matched = rank(items, query);
    visible = query && fallback ? matched.concat([fallback]) : matched;
    if (!visible.length && query) visible = fallback ? [fallback] : [];
    if (index >= visible.length) index = Math.max(0, visible.length - 1);
    listNode.textContent = '';
    if (!visible.length) {
      const empty = document.createElement('div');
      empty.className = 'palette-empty';
      empty.textContent = translate('palette.nothing');
      listNode.appendChild(empty);
      return;
    }
    visible.forEach((item, position) => {
      const row = document.createElement('div');
      row.className = 'palette-row' + (position === index ? ' is-active' : '');
      const title = document.createElement('span');
      title.className = 'palette-title';
      title.textContent = item.title;
      row.appendChild(title);
      if (item.subtitle) {
        const subtitle = document.createElement('span');
        subtitle.className = 'palette-subtitle';
        subtitle.textContent = item.subtitle;
        row.appendChild(subtitle);
      }
      const badge = document.createElement('span');
      badge.className = 'palette-kind';
      badge.textContent = translate('palette.kind_' + item.kind);
      row.appendChild(badge);
      row.addEventListener('mousedown', (event) => {
        event.preventDefault();
        index = position;
        run();
      });
      listNode.appendChild(row);
    });
  }

  function close() {
    opened = false;
    overlay.hidden = true;
    document.body.classList.remove('palette-open');
    window.gb.palette.space(false);
    input.value = '';
    visible = [];
    index = 0;
  }

  function run() {
    const item = runnable(visible, index);
    if (!item) return;
    close();
    try {
      item.run();
    } catch (err) {
      console.error('[palette] action failed', err && err.message);
    }
  }

  async function open() {
    opened = true;
    await window.gb.palette.space(true);
    document.body.classList.add('palette-open');
    overlay.hidden = false;
    input.value = '';
    index = 0;
    items = await collect();
    built = Date.now();
    draw();
    input.focus();
  }

  input.addEventListener('input', () => {
    index = 0;
    draw();
  });

  input.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (visible.length) index = (index + 1) % visible.length;
      draw();
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (visible.length) index = (index - 1 + visible.length) % visible.length;
      draw();
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      run();
    }
  });

  overlay.addEventListener('mousedown', (event) => {
    if (event.target === overlay) close();
  });

  window.gb.palette.onToggle(() => {
    if (opened) close();
    else open();
  });

  window.gb.palette.state().then((result) => {
    if (result && result.ok) hintNode.textContent = result.label;
  });

  input.placeholder = translate('palette.placeholder');
  window.gbPalette = { open: open, close: close, isOpen: () => opened };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { normalise, scoreEntry, rank, runnable, looksLikeAddress };
}
