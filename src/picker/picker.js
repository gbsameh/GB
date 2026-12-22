'use strict';

// Image picker renderer: grid, selection, filters, sort, save.

const el = (id) => document.getElementById(id);

const S = {
  lang: 'ar',
  strings: {},
  images: [],
  selected: new Set(),
  minWidth: 0,
  minHeight: 0,
  sort: 'none',
  host: '',
  dir: '',
};

function t(key, vars) {
  const value = key.split('.').reduce((acc, part) => (acc == null ? acc : acc[part]), S.strings);
  let text = typeof value === 'string' ? value : key;
  if (vars) {
    for (const [name, replacement] of Object.entries(vars)) {
      text = text.split('{' + name + '}').join(String(replacement));
    }
  }
  return text;
}

function applyTheme(theme) {
  if (!theme || !theme.tokens) return;
  const root = document.documentElement;
  for (const [name, value] of Object.entries(theme.tokens)) root.style.setProperty(name, value);
  root.dataset.mode = theme.dark ? 'dark' : 'light';
}

function formatSize(bytes) {
  if (!bytes) return '-';
  if (bytes > 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
  return Math.max(1, Math.round(bytes / 1024)) + ' KB';
}

function visibleImages() {
  let list = S.images.filter((image) => {
    if (S.minWidth && (image.width || 0) < S.minWidth) return false;
    if (S.minHeight && (image.height || 0) < S.minHeight) return false;
    return true;
  });
  if (S.sort === 'size') list = list.slice().sort((a, b) => (b.size || 0) - (a.size || 0));
  else if (S.sort === 'area') {
    list = list.slice().sort((a, b) => (b.width || 0) * (b.height || 0) - (a.width || 0) * (a.height || 0));
  }
  return list;
}

function updateCount() {
  let bytes = 0;
  for (const image of S.images) if (S.selected.has(image.url)) bytes += image.size || 0;
  el('count').textContent = t('images.count', { n: S.selected.size, size: formatSize(bytes) });
  el('save').disabled = S.selected.size === 0;
}

function remember() {
  window.gbPicker.remember({ host: S.host, minWidth: S.minWidth, minHeight: S.minHeight, sort: S.sort });
}

function toggle(url, on) {
  if (on) S.selected.add(url);
  else S.selected.delete(url);
  updateCount();
  remember();
}

function applyLanguage(payload) {
  S.lang = payload.lang;
  S.strings = payload.strings;
  document.documentElement.lang = S.lang;
  document.documentElement.dir = payload.dir;
  el('title').textContent = t('images.pickerTitle');
  el('select-all').textContent = t('images.selectAll');
  el('clear').textContent = t('images.clear');
  el('min-w-label').textContent = t('images.minWidth');
  el('min-h-label').textContent = t('images.minHeight');
  el('sort-label').textContent = t('images.sort');
  el('sort').options[0].text = t('images.sortNone');
  el('sort').options[1].text = t('images.sortSize');
  el('sort').options[2].text = t('images.sortArea');
  el('save').textContent = t('images.saveSelected');
  render();
}

function render() {
  const grid = el('grid');
  const list = visibleImages();
  grid.textContent = '';
  el('empty').hidden = list.length > 0;
  el('empty').textContent = t('images.empty');
  for (const image of list) {
    const card = document.createElement('div');
    card.className = 'card' + (S.selected.has(image.url) ? ' selected' : '');
    card.tabIndex = 0;
    card.dataset.url = image.url;
    const thumb = document.createElement('div');
    thumb.className = 'thumb';
    const img = document.createElement('img');
    img.src = image.url;
    img.alt = '';
    img.loading = 'lazy';
    img.decoding = 'async';
    thumb.appendChild(img);
    const check = document.createElement('input');
    check.type = 'checkbox';
    check.checked = S.selected.has(image.url);
    check.addEventListener('click', (event) => event.stopPropagation());
    check.addEventListener('change', () => {
      toggle(image.url, check.checked);
      card.classList.toggle('selected', check.checked);
    });
    const open = document.createElement('button');
    open.className = 'btn open';
    open.textContent = t('images.openFull');
    open.addEventListener('click', (event) => {
      event.stopPropagation();
      window.gbPicker.openImage(image.url);
    });
    const meta = document.createElement('div');
    meta.className = 'meta';
    const dims = document.createElement('span');
    dims.textContent = (image.width || '?') + ' x ' + (image.height || '?');
    const size = document.createElement('span');
    size.textContent = formatSize(image.size);
    meta.append(dims, size);
    card.append(thumb, check, open, meta);
    card.addEventListener('click', () => {
      check.checked = !check.checked;
      toggle(image.url, check.checked);
      card.classList.toggle('selected', check.checked);
    });
    card.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        card.click();
      } else if (event.key.indexOf('Arrow') === 0) {
        event.preventDefault();
        const cards = Array.from(grid.querySelectorAll('.card'));
        const index = cards.indexOf(card);
        const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : -1;
        const next = cards[Math.max(0, Math.min(cards.length - 1, index + step))];
        if (next) next.focus();
      }
    });
    grid.appendChild(card);
  }
  updateCount();
}

async function load() {
  const data = await window.gbPicker.load();
  if (!data || data.ok === false) return;
  S.images = data.images || [];
  S.host = data.host || '';
  S.dir = data.dir || '';
  applyTheme(data.theme);
  applyLanguage({ lang: data.lang, dir: data.dir, strings: data.strings });
  const options = data.options || {};
  S.minWidth = Number(options.minWidth) || 0;
  S.minHeight = Number(options.minHeight) || 0;
  S.sort = options.sort || 'none';
  el('min-w').value = S.minWidth || '';
  el('min-h').value = S.minHeight || '';
  el('sort').value = S.sort;
  S.selected.clear();
  render();
}

function wire() {
  el('close').addEventListener('click', () => window.gbPicker.close());
  el('select-all').addEventListener('click', () => {
    for (const image of visibleImages()) S.selected.add(image.url);
    render();
    remember();
  });
  el('clear').addEventListener('click', () => {
    S.selected.clear();
    render();
    remember();
  });
  el('min-w').addEventListener('change', (event) => {
    S.minWidth = Number(event.target.value) || 0;
    render();
    remember();
  });
  el('min-h').addEventListener('change', (event) => {
    S.minHeight = Number(event.target.value) || 0;
    render();
    remember();
  });
  el('sort').addEventListener('change', (event) => {
    S.sort = event.target.value;
    render();
    remember();
  });
  el('save').addEventListener('click', async () => {
    const urls = Array.from(S.selected);
    if (!urls.length) return;
    el('save').disabled = true;
    await window.gbPicker.save(urls);
    window.gbPicker.close();
  });
  window.gbPicker.onRefresh(() => load());
  window.gbPicker.onTheme((theme) => applyTheme(theme));
  window.gbPicker.onLanguage((payload) => applyLanguage(payload));
}

window.GBIcons.render(document);
wire();
load().catch((err) => {
  el('empty').hidden = false;
  el('empty').textContent = String((err && err.message) || err);
});
