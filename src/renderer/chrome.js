'use strict';

// The chrome UI: tab strip, toolbar, banners and the two panels.
// It talks to the main process only through window.gb (see preload.js).

const el = (id) => document.getElementById(id);

const state = {
  lang: 'ar',
  dir: 'rtl',
  strings: {},
  incognito: false,
  tor: false,
  theme: null,
  tabs: [],
  activeId: null,
  adblock: { ready: false, globalEnabled: true, allowed: false, blocked: 0, total: 0 },
  downloads: { status: {}, dir: '' },
  torStatus: { enabled: false, available: false },
  quality: 'best',
  jobs: [],
  noticeAction: null,
  update: { status: 'idle', version: '', ready: false },
  tools: { status: 'idle', progress: 0, current: '', error: '' },
  bookmarked: false,
  splitId: null,
  panelOpen: false,
  reduceMotion: false,
  lastActiveId: null,
  toolsNotice: false,
  updateNotice: '',
  addressDirty: false,
  // Vertical tab sidebar: width 0 means it is not shown at all; the rail width
  // is what a collapsed panel keeps.
  sidebar: { width: 0, side: 'left', collapsed: false, rail: false },
  chromeHeight: 96,
  tabsLayout: 'strip',
  filter: '',
  openGroups: {},
  dragId: null,
  drag: null,
  suppressClick: false,
  pressed: null,
  listSignature: '',
};

const QUALITIES = ['best', '1080', '720', 'audio'];

function t(key, vars) {
  const value = key.split('.').reduce((acc, part) => (acc == null ? acc : acc[part]), state.strings);
  let text = typeof value === 'string' ? value : key;
  if (vars) {
    for (const [name, replacement] of Object.entries(vars)) {
      text = text.split('{' + name + '}').join(String(replacement));
    }
  }
  return text;
}

function activeTab() {
  return state.tabs.find((tab) => tab.id === state.activeId) || state.tabs.find((tab) => tab.active) || null;
}

/* ---------- theme and language ---------- */

function applyTheme(theme) {
  if (!theme || !theme.tokens) return;
  state.theme = theme;
  const root = document.documentElement;
  const tokens = theme.chromeTokens || theme.tokens;
  for (const [name, value] of Object.entries(tokens)) root.style.setProperty(name, value);
  root.dataset.mode = theme.dark ? 'dark' : 'light';
  const transparency = theme.transparency || {};
  root.dataset.glass = transparency.window ? 'on' : 'off';
  root.style.setProperty('--window-glass', transparency.window ? '1' : '0');
}

function applyLanguage(payload) {
  state.lang = payload.lang;
  state.dir = payload.dir;
  state.strings = payload.strings;
  document.documentElement.lang = state.lang;
  document.documentElement.dir = state.dir;
  el('tabstrip').dir = state.dir;
  for (const node of document.querySelectorAll('[data-i18n]')) node.textContent = t(node.dataset.i18n);
  for (const node of document.querySelectorAll('[data-i18n-title]')) node.title = t(node.dataset.i18nTitle);
  for (const node of document.querySelectorAll('[data-i18n-placeholder]')) {
    node.placeholder = t(node.dataset.i18nPlaceholder);
  }
  renderTabs();
  renderLanguageOptions();
  renderAdblockControls();
  renderTorControls();
  renderQualityOptions();
  renderJobs();
  renderShelf();
  updateBanners();
  renderFindCount();
  renderUpdatePill();
}

/* ---------- tabs ---------- */

function createTabNode(id) {
  const node = document.createElement('div');
  node.className = 'tab';
  node.dataset.tabId = String(id);
  node.setAttribute('role', 'tab');

  const favicon = document.createElement('img');
  favicon.className = 'favicon placeholder';
  favicon.alt = '';

  const title = document.createElement('span');
  title.className = 'tab-title';

  // The loading line: a real progress bar along the bottom edge of the tab.
  const line = document.createElement('span');
  line.className = 'tab-line';
  const fill = document.createElement('span');
  fill.className = 'tab-line-fill';
  line.appendChild(fill);

  const sleepMark = document.createElement('span');
  sleepMark.className = 'tab-sleep';
  sleepMark.innerHTML = window.GBIcons.markup('sleep', { size: 12, stroke: 2 });
  sleepMark.hidden = true;

  const close = document.createElement('button');
  close.className = 'tab-close';
  close.innerHTML = window.GBIcons.markup('close', { size: 12, stroke: 2.2 });
  close.addEventListener('click', (event) => {
    event.stopPropagation();
    window.gb.tabs.close(Number(node.dataset.tabId));
  });

  node.addEventListener('click', () => window.gb.tabs.activate(Number(node.dataset.tabId)));
  node.addEventListener('auxclick', (event) => {
    if (event.button === 1) window.gb.tabs.close(Number(node.dataset.tabId));
  });

  node.append(favicon, title, sleepMark, close, line);
  return node;
}

// Two real recordings, played only when the setting is on. The bytes come over
// IPC and are decoded with Web Audio: a file:// page cannot load media from
// disk, and data: URLs are rejected by the same check.
const tabSounds = { context: null, buffers: {}, failed: false };

function soundContext() {
  if (tabSounds.failed) return null;
  if (!tabSounds.context) {
    const Ctor = window.AudioContext || window.webkitAudioContext;
    if (!Ctor) {
      tabSounds.failed = true;
      return null;
    }
    try {
      tabSounds.context = new Ctor();
    } catch (err) {
      tabSounds.failed = true;
      return null;
    }
  }
  return tabSounds.context;
}

async function playTabSound(which) {
  if (!state.sounds) return;
  const ctx = soundContext();
  if (!ctx) return;
  try {
    if (!tabSounds.buffers[which]) {
      const result = await window.gb.sounds.bytes('tab-' + which);
      if (!result || !result.ok) return;
      const bytes = result.data instanceof Uint8Array ? result.data : new Uint8Array(result.data);
      tabSounds.buffers[which] = await ctx.decodeAudioData(bytes.buffer.slice(0));
    }
    const source = ctx.createBufferSource();
    const gain = ctx.createGain();
    gain.gain.value = which === 'open' ? 0.28 : 0.22;
    source.buffer = tabSounds.buffers[which];
    source.connect(gain).connect(ctx.destination);
    if (ctx.state === 'suspended') await ctx.resume();
    source.start(0);
  } catch (err) {
    /* no audio device, or a sound that will not decode: never break a tab */
  }
}

function prefersReducedMotion() {
  if (state.reduceMotion) return true;
  return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
}

function renderTabs() {
  const container = el('tabs');
  const seen = new Set();
  for (const tab of state.tabs) {
    seen.add(tab.id);
    let node = container.querySelector('[data-tab-id="' + tab.id + '"]');
    if (!node) {
      node = createTabNode(tab.id);
      // It arrives from the inline end and takes its space rather than
      // appearing in it.
      if (!prefersReducedMotion() && state.tabs.length > 1) {
        node.classList.add('entering');
        container.appendChild(node);
        requestAnimationFrame(() => requestAnimationFrame(() => node.classList.remove('entering')));
      } else {
        container.appendChild(node);
      }
      playTabSound('open');
    }
    node.classList.toggle('active', tab.id === state.activeId);
    node.classList.toggle('loading', !!tab.loading);
    node.classList.toggle('sleeping', !!tab.sleeping);
    node.classList.toggle('failed', !!tab.failed);
    node.classList.toggle('loaded', !tab.loading && !tab.failed && (tab.progress || 0) >= 1);
    const lineFill = node.querySelector('.tab-line-fill');
    if (lineFill) lineFill.style.width = Math.round(Math.max(0, Math.min(1, tab.progress || 0)) * 100) + '%';
    node.classList.toggle('split', !!state.splitId && (tab.id === state.splitId || tab.id === state.activeId));
    const sleepMark = node.querySelector('.tab-sleep');
    if (sleepMark) sleepMark.hidden = !tab.sleeping;
    node.title = tab.title || tab.url || '';

    const title = node.querySelector('.tab-title');
    const label = tab.title || tab.host || t('tabs.untitled');
    if (title.textContent !== label) title.textContent = label;

    const favicon = node.querySelector('.favicon');
    if (tab.favicon && favicon.dataset.src !== tab.favicon) {
      favicon.dataset.src = tab.favicon;
      favicon.src = tab.favicon;
      favicon.classList.remove('placeholder');
    } else if (!tab.favicon && favicon.dataset.src) {
      favicon.removeAttribute('src');
      delete favicon.dataset.src;
      favicon.classList.add('placeholder');
    }
  }
  for (const node of Array.from(container.children)) {
    if (seen.has(Number(node.dataset.tabId))) continue;
    // Let the tab shrink away before it leaves the DOM, unless motion is off.
    if (node.classList.contains('closing') || prefersReducedMotion()) {
      node.remove();
      continue;
    }
    node.classList.add('closing');
    playTabSound('close');
    setTimeout(() => node.remove(), 140);
  }
}

/* ---------- tab strip scrolling ---------- */

// A strip that overflows scrolls sideways, with the wheel, and always brings the
// active tab into view. Both directions work: the browser handles the RTL case.
function stripScroller() {
  return el('tabs');
}

function revealActiveTab() {
  const container = stripScroller();
  const node = container.querySelector('.tab.active');
  if (!node) return;
  const left = node.offsetLeft;
  const right = left + node.offsetWidth;
  const viewLeft = container.scrollLeft;
  const viewRight = viewLeft + container.clientWidth;
  if (left < viewLeft) container.scrollTo({ left: left, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
  else if (right > viewRight) container.scrollTo({ left: right - container.clientWidth, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
}

function installStripWheel() {
  const container = stripScroller();
  if (!container) return;
  container.addEventListener(
    'wheel',
    (event) => {
      if (container.scrollWidth <= container.clientWidth) return;
      const delta = Math.abs(event.deltaY) > Math.abs(event.deltaX) ? event.deltaY : event.deltaX;
      if (!delta) return;
      container.scrollLeft += delta;
      event.preventDefault();
    },
    { passive: false }
  );
}

/* ---------- audio mixer ---------- */

// One row per tab: jump to it, mute it, set its level. The master level and the
// normalization toggle sit above. Everything is remembered per site by the main
// process, so this panel only shows and sends.

function mixerRow(tab) {
  const row = document.createElement('div');
  row.className = 'mixer-row' + (tab.active ? ' is-active' : '') + (tab.audible ? ' is-audible' : '');
  row.dataset.tabId = String(tab.id);

  const jump = document.createElement('button');
  jump.type = 'button';
  jump.className = 'mixer-jump';
  jump.title = t('audio.jump');
  if (tab.favicon) {
    const image = document.createElement('img');
    image.className = 'favicon';
    image.src = tab.favicon;
    jump.appendChild(image);
  }
  const label = document.createElement('span');
  label.className = 'mixer-title';
  label.textContent = tab.title || tab.host || t('tabs.untitled');
  jump.appendChild(label);
  jump.addEventListener('click', async () => {
    await window.gb.tabs.activate(tab.id);
    renderMixer();
  });
  row.appendChild(jump);

  const mute = document.createElement('button');
  mute.type = 'button';
  mute.className = 'icon-btn mixer-mute' + (tab.muted ? ' is-muted' : '');
  mute.title = t(tab.muted ? 'audio.unmute' : 'audio.mute');
  mute.innerHTML = window.GBIcons.markup(tab.muted ? 'volumeOff' : 'volume', { size: 15, stroke: 2 });
  mute.addEventListener('click', async () => {
    await window.gb.audio.toggleMute(tab.id);
    renderMixer();
  });
  row.appendChild(mute);

  const slider = document.createElement('input');
  slider.type = 'range';
  slider.min = '0';
  slider.max = '100';
  slider.step = '1';
  slider.className = 'mixer-slider';
  slider.value = String(Math.round((tab.muted ? 0 : tab.volume) * 100));
  slider.title = t('audio.level');
  slider.addEventListener('change', async () => {
    await window.gb.audio.setTab({ tabId: tab.id, volume: Number(slider.value) / 100, muted: Number(slider.value) === 0 });
    renderMixer();
  });
  row.appendChild(slider);
  return row;
}

let mixerBusy = false;

async function renderMixer() {
  const panel = el('audio-panel');
  if (!panel || panel.hidden || mixerBusy) return;
  mixerBusy = true;
  try {
    const result = await window.gb.audio.list();
    if (!result || !result.ok) return;
    el('audio-master').value = String(Math.round(result.master * 100));
    el('audio-master-value').textContent = Math.round(result.master * 100) + '%';
    el('audio-normalize').checked = result.normalize === true;
    const list = el('audio-tabs');
    list.textContent = '';
    const tabs = result.tabs.slice().sort((a, b) => Number(b.audible) - Number(a.audible) || a.id - b.id);
    el('audio-empty').hidden = tabs.length > 0;
    for (const tab of tabs) list.appendChild(mixerRow(tab));
  } finally {
    mixerBusy = false;
  }
}

function installMixer() {
  const toggle = el('audio-toggle');
  if (toggle) toggle.addEventListener('click', () => openPanel('audio'));

  const master = el('audio-master');
  if (master) {
    master.addEventListener('input', () => {
      el('audio-master-value').textContent = master.value + '%';
    });
    master.addEventListener('change', async () => {
      await window.gb.audio.setMaster(Number(master.value) / 100);
      renderMixer();
    });
  }

  const normalize = el('audio-normalize');
  if (normalize) {
    normalize.addEventListener('change', async () => {
      await window.gb.audio.setNormalize(normalize.checked === true);
      renderMixer();
    });
  }
}

/* ---------- nothing remembered ---------- */

// What GB keeps between visits, in one place: three switches, and a list that
// says for each kind of trace whether it is kept and why.

async function renderPrivacy() {
  const result = await window.gb.privacy.state();
  if (!result || !result.ok) return;
  el('privacy-history').checked = result.privacy.keepHistory === true;
  el('privacy-downloads').checked = result.privacy.keepDownloads === true;
  el('privacy-caches').checked = result.privacy.keepCaches !== false;
  const list = el('privacy-list');
  list.textContent = '';
  for (const item of result.items) {
    const row = document.createElement('div');
    row.className = 'privacy-item' + (item.kept ? ' is-kept' : ' is-off');
    const dot = document.createElement('span');
    dot.className = 'privacy-dot';
    row.appendChild(dot);
    const text = document.createElement('span');
    text.className = 'privacy-text';
    const name = document.createElement('strong');
    name.textContent = t(item.label);
    const why = document.createElement('span');
    why.textContent = '\u00A0' + t(item.why);
    text.appendChild(name);
    text.appendChild(why);
    row.appendChild(text);
    list.appendChild(row);
  }
}

function installPrivacy() {
  const toggle = el('privacy-toggle');
  if (toggle) toggle.addEventListener('click', () => openPanel('privacy'));
  const wire = (id, key) => {
    const node = el(id);
    if (!node) return;
    node.addEventListener('change', async () => {
      await window.gb.privacy.set({ [key]: node.checked === true });
      renderPrivacy();
    });
  };
  wire('privacy-history', 'keepHistory');
  wire('privacy-downloads', 'keepDownloads');
  wire('privacy-caches', 'keepCaches');
  const clear = el('privacy-clear');
  if (clear) {
    clear.addEventListener('click', async () => {
      clear.disabled = true;
      const result = await window.gb.privacy.clear();
      clear.disabled = false;
      if (result && result.ok) {
        el('privacy-cleared').textContent = t('privacy.cleared').replace('{size}', sizeText(result.freedMb || 0));
        renderPrivacy();
      }
    });
  }
}

/* ---------- command palette ---------- */

// The palette draws its own overlay; it borrows the translator, the panel
// opener and the tab list from here rather than keeping a second copy.

function installPaletteSettings() {
  const input = el('palette-shortcut');
  if (!input) return;
  window.gb.palette.state().then((result) => {
    if (result && result.ok) input.value = result.shortcut;
  });
  input.addEventListener('change', async () => {
    const result = await window.gb.palette.setShortcut(input.value);
    const status = el('palette-shortcut-status');
    if (result && result.ok) {
      input.value = result.shortcut;
      if (status) status.textContent = t('palette.saved');
    } else if (status) {
      status.textContent = t(result && result.error === 'clash' ? 'palette.clash' : 'palette.badShortcut');
    }
  });
}

/* ---------- extensions ---------- */

// Experimental: a folder with a manifest, loaded into the browser. The panel is
// deliberately plain about the ceiling - it says what is loaded, what is on, and
// what an extension cannot do here - because a half-working extension presented
// as a working one is worse than an honest list.

async function renderExtensions() {
  const result = await window.gb.extensions.list();
  if (!result || !result.ok) return;
  const list = el('ext-list');
  list.textContent = '';
  if (!result.extensions.length) {
    const empty = document.createElement('div');
    empty.className = 'ext-empty';
    empty.textContent = t('extensions.empty');
    list.appendChild(empty);
    return;
  }
  for (const item of result.extensions) {
    const row = document.createElement('div');
    row.className = 'ext-row';
    const text = document.createElement('div');
    text.className = 'ext-text';
    const name = document.createElement('span');
    name.className = 'ext-name';
    name.textContent = item.name;
    const meta = document.createElement('span');
    meta.className = 'ext-meta';
    const bits = [];
    if (item.version) bits.push(t('extensions.version') + ' ' + item.version);
    bits.push(t('extensions.manifest') + ' ' + (item.manifestVersion || '?'));
    if (item.contentScripts) bits.push(item.contentScripts + ' ' + t('extensions.scripts'));
    if (item.missing) bits.push(t('extensions.missing'));
    else if (item.error) bits.push(item.error);
    meta.textContent = bits.join(' · ');
    meta.title = item.path;
    text.appendChild(name);
    text.appendChild(meta);

    // What the extension reported to nobody: a load warning or an error from
    // its own pages, with the rest one click away.
    if (item.errorCount) {
      const last = (item.errors && item.errors.length ? item.errors[item.errors.length - 1] : null) || null;
      const errors = document.createElement('div');
      errors.className = 'ext-errors';
      // The count is a number and the message is usually English, so both are
      // isolated: Arabic bidi otherwise reorders them into "· أخطاء 2".
      const summary = document.createElement('span');
      summary.className = 'ext-error-count';
      summary.dir = 'ltr';
      summary.textContent = t(item.errorCount === 1 ? 'extensions.errorsOne' : 'extensions.errors', { n: item.errorCount });
      errors.appendChild(summary);
      if (last) {
        const message = document.createElement('span');
        message.className = 'ext-error-text';
        message.dir = 'ltr';
        message.textContent = last.text.slice(0, 90);
        errors.appendChild(message);
      }
      const more = document.createElement('button');
      more.className = 'link-btn';
      more.textContent = t('extensions.showErrors');
      const detail = document.createElement('ul');
      detail.className = 'ext-error-list';
      detail.hidden = true;
      for (const entry of item.errors || []) {
        const line = document.createElement('li');
        line.textContent = (entry.at || '').slice(11, 19) + ' ' + entry.level + ': ' + entry.text;
        detail.appendChild(line);
      }
      more.addEventListener('click', () => {
        detail.hidden = !detail.hidden;
        more.textContent = detail.hidden ? t('extensions.showErrors') : t('extensions.hideErrors');
      });
      errors.appendChild(more);
      text.appendChild(errors);
      text.appendChild(detail);
    }

    row.appendChild(text);

    const toggle = document.createElement('button');
    const isOn = item.enabled && item.loaded;
    toggle.className = 'toggle' + (isOn ? ' on' : '');
    toggle.textContent = isOn ? t('extensions.on') : t('extensions.off');
    toggle.addEventListener('click', async () => {
      await window.gb.extensions.toggle(item.path, !(item.enabled && item.loaded));
      renderExtensions();
    });
    row.appendChild(toggle);

    if (item.popup) {
      const popup = document.createElement('button');
      popup.className = 'toggle';
      popup.textContent = t('extensions.popup');
      popup.addEventListener('click', () => window.gb.extensions.popup(item.path));
      row.appendChild(popup);
    }

    const remove = document.createElement('button');
    remove.className = 'link-btn';
    remove.textContent = t('extensions.remove');
    remove.addEventListener('click', async () => {
      await window.gb.extensions.remove(item.path);
      renderExtensions();
    });
    row.appendChild(remove);
    list.appendChild(row);
  }
}

function installExtensions() {
  const toggle = el('ext-toggle');
  if (toggle) toggle.addEventListener('click', () => openPanel('extensions'));
  el('ext-add').addEventListener('click', async () => {
    const button = el('ext-add');
    button.disabled = true;
    const result = await window.gb.extensions.add();
    button.disabled = false;
    const status = el('ext-status');
    if (!result || result.ok) status.textContent = result && result.ok ? t('extensions.added') : '';
    else if (result.error === 'no-manifest') status.textContent = t('extensions.noManifest');
    else if (result.error === 'canceled') status.textContent = '';
    else status.textContent = result.error || t('extensions.failed');
    renderExtensions();
  });
}

/* ---------- apps ---------- */

// A site in its own window. The panel installs the page he is on, lists what is
// installed, and holds the two switches that matter: start at login, and whether
// the app's notifications use the route chosen in the notification panel.

function appIcon(app) {
  const node = document.createElement('img');
  node.className = 'app-icon';
  node.alt = '';
  node.src = app.url + '/favicon.ico';
  node.addEventListener('error', () => {
    const letter = document.createElement('span');
    letter.className = 'app-letter';
    letter.textContent = (app.name || app.host || '?').slice(0, 1).toUpperCase();
    if (node.parentNode) node.parentNode.replaceChild(letter, node);
  });
  return node;
}

function appButton(label, onClick, on) {
  const button = document.createElement('button');
  button.className = 'toggle' + (on ? ' on' : '');
  button.textContent = t(label);
  button.addEventListener('click', onClick);
  return button;
}

async function renderApps() {
  const result = await window.gb.apps.list();
  if (!result || !result.ok) return;
  const input = el('apps-name');
  const installable = !!result.current.host;
  if (document.activeElement !== input) {
    input.value = installable ? result.current.name || result.current.host : '';
  }
  input.disabled = !installable;
  el('apps-install').disabled = !installable;
  el('apps-current').textContent = installable
    ? t('apps.fromPage').replace('{host}', result.current.host)
    : t('apps.notInstallable');

  const list = el('apps-list');
  list.textContent = '';
  if (!result.apps.length) {
    const empty = document.createElement('div');
    empty.className = 'apps-empty';
    empty.textContent = t('apps.empty');
    list.appendChild(empty);
    return;
  }
  for (const app of result.apps) {
    const row = document.createElement('div');
    row.className = 'app-row';
    row.appendChild(appIcon(app));
    const text = document.createElement('div');
    text.className = 'app-text';
    const name = document.createElement('span');
    name.className = 'app-name';
    name.textContent = app.name;
    const host = document.createElement('span');
    host.className = 'app-host';
    host.textContent = app.host;
    text.appendChild(name);
    text.appendChild(host);
    row.appendChild(text);
    row.appendChild(appButton('apps.open', () => window.gb.apps.open(app.id), false));
    row.appendChild(
      appButton(
        'apps.startOnLogin',
        async () => {
          await window.gb.apps.update(app.id, { startOnLogin: !app.startOnLogin });
          renderApps();
        },
        app.startOnLogin
      )
    );
    row.appendChild(
      appButton(
        'apps.notify',
        async () => {
          await window.gb.apps.update(app.id, { notifications: !app.notifications });
          renderApps();
        },
        app.notifications
      )
    );
    if (result.canShortcut) {
      row.appendChild(
        appButton('apps.shortcut', async () => {
          const made = await window.gb.apps.shortcut(app.id, 'desktop');
          el('apps-current').textContent = made && made.ok ? t('apps.shortcutMade') : t('apps.shortcutFailed');
        }, false)
      );
    }
    const remove = document.createElement('button');
    remove.className = 'link-btn';
    remove.textContent = t('apps.remove');
    remove.addEventListener('click', async () => {
      await window.gb.apps.remove(app.id);
      renderApps();
    });
    row.appendChild(remove);
    list.appendChild(row);
  }
}

function installApps() {
  const toggle = el('apps-toggle');
  if (toggle) toggle.addEventListener('click', () => openPanel('apps'));
  const install = async () => {
    const result = await window.gb.apps.list();
    if (!result || !result.ok || !result.current.host) return;
    await window.gb.apps.install({ url: result.current.url, name: el('apps-name').value });
    renderApps();
  };
  el('apps-install').addEventListener('click', install);
  el('apps-name').addEventListener('keydown', (event) => {
    if (event.key === 'Enter') install();
  });
}

/* ---------- notifications ---------- */

// Where an alert appears, how big it is, how long it stays and what it sounds
// like, plus the one thing a browser must never forget: which site was allowed
// to notify and which was turned down. Windows owns all of it for its own
// toasts, so the panel says plainly which route honours the choices.

const NOTIFY_SOUNDS = ['chime', 'ding', 'pop', 'none'];
let notifyAsk = null;

function cornerButtons() {
  return Array.from(document.querySelectorAll('.corner-btn'));
}

async function renderNotify() {
  const result = await window.gb.notify.state();
  if (!result || !result.ok) return;
  const config = result.notifications;
  const windowsMode = config.mode !== 'window';
  el('notify-mode-windows').classList.toggle('on', windowsMode);
  el('notify-mode-window').classList.toggle('on', !windowsMode);
  for (const node of cornerButtons()) {
    node.classList.toggle('on', node.dataset.corner === config.corner);
    node.disabled = windowsMode;
  }
  el('notify-width').value = String(config.width);
  el('notify-width').disabled = windowsMode;
  el('notify-width-value').textContent = config.width + ' px';
  el('notify-seconds').value = String(config.seconds);
  el('notify-seconds').disabled = windowsMode;
  el('notify-seconds-value').textContent = config.seconds + ' ' + t('notifications.secondsShort');
  const sound = el('notify-sound');
  if (!sound.options.length) {
    for (const name of NOTIFY_SOUNDS) {
      const option = document.createElement('option');
      option.value = name;
      option.textContent = t('notifications.sound_' + name);
      sound.appendChild(option);
    }
  }
  sound.value = config.sound;
  sound.disabled = windowsMode;
  el('notify-limit').textContent = windowsMode ? t('notifications.windowsDecides') : t('notifications.gbDecides');

  const list = el('notify-sites');
  list.textContent = '';
  if (!result.sites.length) {
    const empty = document.createElement('div');
    empty.className = 'notify-site is-empty';
    empty.textContent = t('notifications.noSites');
    list.appendChild(empty);
    return;
  }
  for (const site of result.sites) {
    const row = document.createElement('div');
    row.className = 'notify-site';
    const host = document.createElement('span');
    host.className = 'notify-host';
    host.textContent = site.host;
    row.appendChild(host);
    const make = (label, decision, css) => {
      const button = document.createElement('button');
      button.className = css + (site.decision === decision ? ' on' : '');
      button.textContent = t(label);
      button.addEventListener('click', async () => {
        await window.gb.notify.site(site.origin, decision);
        renderNotify();
      });
      return button;
    };
    row.appendChild(make('notifications.allow', 'allow', 'toggle'));
    row.appendChild(make('notifications.block', 'deny', 'toggle'));
    const forget = document.createElement('button');
    forget.className = 'link-btn';
    forget.textContent = t('notifications.forget');
    forget.addEventListener('click', async () => {
      await window.gb.notify.site(site.origin, 'forget');
      renderNotify();
    });
    row.appendChild(forget);
    list.appendChild(row);
  }
}

function showNotifyAsk(payload) {
  if (!payload || !payload.id) return;
  notifyAsk = payload;
  el('notify-ask-host').textContent = payload.host || '';
  el('notify-ask').hidden = false;
}

async function answerNotifyAsk(allow) {
  if (!notifyAsk) return;
  const id = notifyAsk.id;
  notifyAsk = null;
  el('notify-ask').hidden = true;
  await window.gb.notify.answer(id, allow === true);
  if (el('notify-panel') && !el('notify-panel').hidden) renderNotify();
}

function installNotify() {
  const toggle = el('notify-toggle');
  if (toggle) toggle.addEventListener('click', () => openPanel('notify'));

  const save = async (patch) => {
    await window.gb.notify.set(patch);
    renderNotify();
  };

  el('notify-mode-windows').addEventListener('click', () => save({ mode: 'windows' }));
  el('notify-mode-window').addEventListener('click', () => save({ mode: 'window' }));
  for (const node of cornerButtons()) {
    node.addEventListener('click', () => save({ corner: node.dataset.corner }));
  }

  const width = el('notify-width');
  width.addEventListener('input', () => {
    el('notify-width-value').textContent = width.value + ' px';
  });
  width.addEventListener('change', () => save({ width: Number(width.value) }));

  const seconds = el('notify-seconds');
  seconds.addEventListener('input', () => {
    el('notify-seconds-value').textContent = seconds.value + ' ' + t('notifications.secondsShort');
  });
  seconds.addEventListener('change', () => save({ seconds: Number(seconds.value) }));

  el('notify-sound').addEventListener('change', () => save({ sound: el('notify-sound').value }));

  el('notify-test').addEventListener('click', async () => {
    const button = el('notify-test');
    button.disabled = true;
    const result = await window.gb.notify.test();
    button.disabled = false;
    const status = el('notify-status');
    if (!result || !result.ok) status.textContent = t('notifications.testFailed');
    else if (result.route === 'window') status.textContent = t('notifications.testWindow');
    else status.textContent = t('notifications.testWindows');
  });

  el('notify-ask-allow').addEventListener('click', () => answerNotifyAsk(true));
  el('notify-ask-block').addEventListener('click', () => answerNotifyAsk(false));
  if (window.gb.notify.onAsk) window.gb.notify.onAsk(showNotifyAsk);
}

/* ---------- memory and disk ---------- */

// What GB costs, measured from Electron's own numbers, and the one button that
// gives disk back: the caches that rebuild themselves.

// A file size from bytes: KB, MB or GB, whichever reads best.
function bytesText(value) {
  const bytes = Number(value) || 0;
  if (bytes >= 1024 * 1024 * 1024) return (Math.round((bytes / (1024 * 1024 * 1024)) * 10) / 10) + ' GB';
  if (bytes >= 1024 * 1024) return (Math.round((bytes / (1024 * 1024)) * 10) / 10) + ' MB';
  if (bytes >= 1024) return Math.round(bytes / 1024) + ' KB';
  return bytes + ' B';
}

function sizeText(value) {
  const number = Number(value) || 0;
  if (number >= 1024) return (Math.round((number / 1024) * 10) / 10) + ' GB';
  return (Math.round(number * 10) / 10) + ' MB';
}

let footprintLive = null;

function stopFootprintLive() {
  if (footprintLive) {
    clearInterval(footprintLive);
    footprintLive = null;
  }
}

// Live only while the panel is open: one IPC call and a short list every two
// seconds, which is nothing next to the cost of the window itself.
function startFootprintLive() {
  stopFootprintLive();
  footprintLive = setInterval(() => {
    if (el('footprint-panel').hidden) stopFootprintLive();
    else renderFootprint();
  }, 2000);
}

function processLabel(type) {
  if (type === 'Browser') return t('footprint.procBrowser');
  if (type === 'GPU') return t('footprint.procGpu');
  if (type === 'Tab') return t('footprint.procTab');
  if (type === 'Utility') return t('footprint.procUtility');
  return t('footprint.procOther');
}

function renderProcessList(memory) {
  const node = el('footprint-procs');
  if (!node) return;
  node.textContent = '';
  for (const item of (memory.list || []).slice(0, 20)) {
    const row = document.createElement('li');
    row.className = 'footprint-proc';
    const name = document.createElement('span');
    name.className = 'footprint-proc-name';
    name.textContent = processLabel(item.type);
    const value = document.createElement('span');
    value.className = 'footprint-proc-value';
    // Isolated, left-to-right: "232.9 MB · 0.5%" is a number, and Arabic
    // bidi reorders it into nonsense if the browser is left to guess.
    value.dir = 'ltr';
    value.textContent = sizeText(item.mb) + (item.cpu ? ' · ' + item.cpu + '%' : '');
    row.append(name, value);
    node.append(row);
  }
}

async function renderFootprint() {
  const result = await window.gb.footprint.state();
  if (!result || !result.ok) return;
  const data = result.footprint;
  const memNode = el('footprint-memory');
  memNode.textContent = '';
  const totalNode = document.createElement('span');
  totalNode.className = 'footprint-total';
  totalNode.dir = 'ltr';
  totalNode.textContent = sizeText(data.memory.totalMb);
  memNode.append(totalNode, ' · ' + data.memory.processes + ' ' + t('footprint.processes'));
  el('footprint-disk').textContent = sizeText(data.disk.totalMb);
  const parts = Object.entries(data.disk.caches || {}).map(([name, size]) => name + ' ' + sizeText(size));
  el('footprint-caches').textContent = parts.length ? parts.join(' · ') : t('footprint.noCaches');
  renderProcessList(data.memory);
}

function installFootprint() {
  const toggle = el('footprint-toggle');
  if (toggle) toggle.addEventListener('click', () => openPanel('footprint'));
  const trim = el('footprint-trim');
  if (trim) {
    trim.addEventListener('click', async () => {
      trim.disabled = true;
      const result = await window.gb.footprint.trim();
      trim.disabled = false;
      if (result && result.ok) {
        el('footprint-freed').textContent = t('footprint.freed').replace('{size}', sizeText(result.result.freedMb));
        renderFootprint();
      }
    });
  }
}

/* ---------- video quality ---------- */

// The presets and the "ask for the best stream" switch. The ceiling line under
// them is the honest part: GB plays what the site sends.

const QUALITY_LABELS = {
  off: 'quality.presetOff',
  natural: 'quality.presetNatural',
  vivid: 'quality.presetVivid',
  cinema: 'quality.presetCinema',
  sharp: 'quality.presetSharp',
};

let qualityState = { preset: 'off', preferHighest: true };

async function renderQuality() {
  const result = await window.gb.quality.state();
  if (!result || !result.ok) return;
  qualityState = result.quality;
  const row = el('quality-presets');
  row.textContent = '';
  for (const id of result.presets) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'seg-btn' + (id === result.quality.preset ? ' is-on' : '');
    button.textContent = t(QUALITY_LABELS[id] || id);
    button.addEventListener('click', async () => {
      const next = await window.gb.quality.set({ preset: id });
      if (next && next.ok) renderQuality();
    });
    row.appendChild(button);
  }
  el('quality-prefer').checked = result.quality.preferHighest === true;
}

function installQuality() {
  const toggle = el('quality-toggle');
  if (toggle) toggle.addEventListener('click', () => openPanel('quality'));
  const prefer = el('quality-prefer');
  if (prefer) {
    prefer.addEventListener('change', async () => {
      await window.gb.quality.set({ preferHighest: prefer.checked === true });
      renderQuality();
    });
  }
}

/* ---------- toolbar ---------- */

function updateToolbar() {
  const tab = activeTab();
  el('back').disabled = !tab || !tab.canGoBack;
  el('forward').disabled = !tab || !tab.canGoForward;

  const input = el('address');
  if (!state.addressDirty) {
    const url = tab ? tab.url : '';
    input.value = url && url.startsWith('gb://start') ? '' : url;
  }

  const shield = el('shield');
  const effective = state.adblock.effective || {};
  const shieldsOn = !!(effective.ads !== undefined ? effective.ads : state.adblock.globalEnabled) && !state.adblock.allowed;
  shield.classList.toggle('active', shieldsOn);
  if (window.GBIcons) window.GBIcons.setState(shield, shieldsOn ? 'shieldOn' : 'shieldOff', shieldsOn, 18);
  const count = el('shield-count');
  const blockedInfo = state.adblock.blocked || {};
  const blocked = typeof blockedInfo === 'number' ? blockedInfo : blockedInfo.total || 0;
  count.hidden = !blocked;
  count.textContent = blocked > 999 ? '999+' : String(blocked);

  const saver = el('saver');
  if (saver) {
    const ds = state.adblock.dataSaver || {};
    const show = !!ds.enabled && !ds.allowed;
    saver.hidden = !show;
    saver.title = t('saver.badge');
    saver.setAttribute('aria-label', t('saver.badge'));
  }

  const assistantBtn = el('assistant-toggle');
  if (assistantBtn) {
    assistantBtn.classList.toggle('active', !!state.panelOpen);
  }

  const readerBtn = el('reader-toggle');
  if (readerBtn) {
    readerBtn.hidden = !(tab && tab.readerAvailable);
    readerBtn.classList.toggle('active', !!(tab && tab.readerOpen));
  }

  const splitBtn = el('split-toggle');
  if (splitBtn) {
    splitBtn.classList.toggle('active', !!state.splitId);
    splitBtn.hidden = state.tabs.length < 2;
  }

  const translateBtn = el('translate-toggle');
  if (translateBtn) {
    const page = tab && /^https?:/i.test(tab.url || '');
    translateBtn.hidden = !page;
  }

  const star = el('bookmark-star');
  if (star) {
    const page = tab && /^https?:/i.test(tab.url || '');
    star.hidden = !page;
    star.classList.toggle('active', !!(page && state.bookmarked));
    if (window.GBIcons) window.GBIcons.setState(star, 'star', !!(page && state.bookmarked), 17);
  }

  const badge = el('site-badge');
  if (state.tor) {
    badge.hidden = false;
    badge.textContent = t('tor.badge');
    badge.className = 'badge tor';
  } else if (state.incognito) {
    badge.hidden = false;
    badge.textContent = t('private.badge');
    badge.className = 'badge private';
  } else {
    badge.hidden = true;
  }
}

function updateBanners() {
  el('private-banner').hidden = !state.incognito;
  el('tor-banner').hidden = !state.tor;
}

function showNotice(text, options = {}) {
  const notice = el('notice');
  el('notice-text').textContent = text;
  const action = el('notice-action');
  state.noticeAction = options.action || null;
  if (options.actionLabel && state.noticeAction) {
    action.hidden = false;
    action.textContent = options.actionLabel;
  } else {
    action.hidden = true;
  }
  notice.hidden = false;
  if (options.autoHideMs) {
    setTimeout(() => {
      if (el('notice-text').textContent === text) notice.hidden = true;
    }, options.autoHideMs);
  }
}

function applyVaultOffer(info) {
  if (!info) return;
  if (!info.available) {
    const reason = t('vault.reason.' + (info.reason || 'os-unavailable'));
    showNotice(t('vault.unavailable', { reason }));
    return;
  }
  const who = info.username ? info.username + ' - ' : '';
  showNotice(t('vault.saveOffer', { site: info.origin, user: who }), {
    actionLabel: t('vault.save'),
    action: () => {
      hideNotice();
      if (window.gb.vault) window.gb.vault.savePending();
    },
  });
}

function applyToolsState(info) {
  if (!info) return;
  state.tools = info;
  if (info.status === 'checking' || info.status === 'downloading') {
    const name = info.current === 'ffmpeg' ? t('tools.nameFfmpeg') : t('tools.nameYtdlp');
    el('notice-text').textContent =
      info.status === 'checking' ? t('tools.checking') : t('tools.downloading', { name, percent: info.progress || 0 });
    el('notice-action').hidden = true;
    state.noticeAction = null;
    el('notice').hidden = false;
    state.toolsNotice = true;
    return;
  }
  if (info.status === 'ready') {
    if (state.toolsNotice) {
      hideNotice();
      state.toolsNotice = false;
    }
    return;
  }
  if (info.status === 'error') {
    showNotice(t('tools.failed', { detail: info.error || '' }), {
      actionLabel: t('tools.retry'),
      action: () => {
        if (window.gb.tools) window.gb.tools.retry();
      },
    });
    state.toolsNotice = true;
  }
}

function formatSize(bytes) {
  const value = Number(bytes);
  if (!Number.isFinite(value) || value <= 0) return '';
  if (value >= 1024 * 1024 * 1024) return (value / (1024 * 1024 * 1024)).toFixed(1) + ' GB';
  if (value >= 1024 * 1024) return (value / (1024 * 1024)).toFixed(1) + ' MB';
  return Math.max(1, Math.round(value / 1024)) + ' KB';
}

// The update indicator: a small pill in the toolbar. It shows a percentage
// while the update downloads, turns into the restart button when it is ready,
// and never restarts anything by itself.
function renderUpdatePill() {
  const pill = el('update-pill');
  if (!pill) return;
  const update = state.update || {};
  const status = update.status;
  pill.className = 'update-pill';
  pill.innerHTML = '';
  pill.onclick = null;

  if (status === 'downloading') {
    const percent = Math.max(0, Math.min(100, Math.round(Number(update.percent) || 0)));
    const bar = document.createElement('span');
    bar.className = 'update-bar';
    const fill = document.createElement('span');
    fill.style.width = percent + '%';
    bar.appendChild(fill);
    const label = document.createElement('span');
    label.textContent = percent + '%';
    pill.appendChild(bar);
    pill.appendChild(label);
    pill.title = t('update.downloading', { version: update.version || '', percent });
    pill.hidden = false;
    return;
  }

  if (status === 'ready') {
    pill.classList.add('ready');
    pill.textContent = t('update.restart');
    const size = formatSize(update.downloadBytes);
    const full = formatSize(update.fullBytes);
    pill.title = update.mode === 'differential' && size
      ? t('update.readyDiffTitle', { version: update.version || '', size, full })
      : t('update.readyFullTitle', { version: update.version || '', size: size || full });
    pill.onclick = () => {
      if (window.gb.updates) window.gb.updates.restart();
    };
    pill.hidden = false;
    return;
  }

  if (status === 'error') {
    pill.classList.add('failed');
    pill.textContent = t('update.failedShort');
    pill.title = t('update.failedHint', { detail: update.error || '' });
    pill.onclick = () => {
      if (window.gb.updates) window.gb.updates.openPage();
    };
    pill.hidden = false;
    return;
  }

  pill.hidden = true;
}

function applyUpdateState(update) {
  if (!update) return;
  state.update = update;
  renderUpdatePill();
  if (!update.ready) return;
  const version = update.version || '';
  if (state.updateNotice === version) return; // one notice per version
  state.updateNotice = version;
  const size = formatSize(update.downloadBytes);
  const full = formatSize(update.fullBytes);
  let text;
  if (update.mode === 'differential' && size) text = t('update.readyDiff', { version, size, full });
  else if (size && update.fallbackReason) text = t('update.readyFallback', { version, size });
  else if (size) text = t('update.readyFull', { version, size });
  else text = t('update.ready', { version });
  showNotice(text, {
    actionLabel: t('update.restart'),
    action: () => {
      if (window.gb.updates) window.gb.updates.restart();
    },
  });
}

/* ---------- find in page ---------- */

const findState = { open: false, matches: 0, active: 0 };

function renderFindCount() {
  const node = el('find-count');
  const input = el('find-input');
  if (!node || !input) return;
  const query = input.value.trim();
  if (!query) {
    node.textContent = '';
    node.classList.remove('empty');
    return;
  }
  if (!findState.matches) {
    node.textContent = t('find.none');
    node.classList.add('empty');
    return;
  }
  node.classList.remove('empty');
  node.textContent = t('find.count', {
    current: findState.active || 1,
    total: findState.matches,
  });
}

function openFind() {
  const bar = el('findbar');
  const input = el('find-input');
  if (!bar || !input) return;
  bar.hidden = false;
  findState.open = true;
  input.focus();
  input.select();
  renderFindCount();
}

function closeFind() {
  const bar = el('findbar');
  const input = el('find-input');
  if (!bar) return;
  bar.hidden = true;
  findState.open = false;
  findState.matches = 0;
  findState.active = 0;
  if (input) input.value = '';
  renderFindCount();
  if (window.gb.find) window.gb.find.stop().catch(() => {});
}

let findTimer = null;

function runFind(findNext, forward) {
  const input = el('find-input');
  const query = input ? input.value.trim() : '';
  if (!window.gb.find) return;
  if (!query) {
    findState.matches = 0;
    findState.active = 0;
    renderFindCount();
    window.gb.find.stop().catch(() => {});
    return;
  }
  const call = findNext ? window.gb.find.next : window.gb.find.start;
  call(query, forward !== false).catch(() => {});
}

function hideNotice() {
  el('notice').hidden = true;
  state.noticeAction = null;
}

/* ---------- panels that live in the chrome ---------- */

function renderLanguageOptions() {}
function renderAdblockControls() {}
function renderTorControls() {}

function renderQualityOptions() {
  const container = el('quality-options');
  if (!container) return;
  const options = [
    { id: 'best', label: t('downloads.best') },
    { id: '1080', label: t('downloads.p1080') },
    { id: '720', label: t('downloads.p720') },
    { id: 'audio', label: t('downloads.audio') },
  ];
  container.textContent = '';
  for (const option of options) {
    const node = document.createElement('button');
    node.textContent = option.label;
    node.className = state.quality === option.id ? 'selected' : '';
    node.addEventListener('click', () => {
      state.quality = option.id;
      renderQualityOptions();
    });
    container.appendChild(node);
  }
}

// The shelf: the files that arrived, as tiles with their size, newest first.
// It sits above the job list in the same panel rather than replacing it: the
// list is about work in flight, the shelf is about what came out of it.
async function renderShelf() {
  const shelf = el('downloads-shelf');
  if (!shelf) return;
  let items = [];
  try {
    const result = await window.gb.downloads.shelf();
    items = (result && result.items) || [];
  } catch (err) {
    items = [];
  }
  shelf.textContent = '';
  shelf.hidden = items.length === 0;
  if (!items.length) return;
  const label = document.createElement('div');
  label.className = 'shelf-label';
  label.textContent = t('downloads.shelf');
  shelf.appendChild(label);
  const track = document.createElement('div');
  track.className = 'shelf-track';
  for (const item of items) {
    const tile = document.createElement('button');
    tile.className = 'shelf-tile' + (item.exists ? '' : ' missing');
    tile.title = item.path;
    const name = document.createElement('span');
    name.className = 'shelf-name';
    name.textContent = item.name || '';
    const size = document.createElement('span');
    size.className = 'shelf-size';
    size.dir = 'ltr';
    size.textContent = bytesText(item.size);
    tile.append(name, size);
    tile.addEventListener('click', () => {
      if (!item.exists) return;
      window.gb.downloads.openFile(item.path);
    });
    track.appendChild(tile);
  }
  shelf.appendChild(track);
}

function renderJobs() {
  const list = el('job-list');
  if (!list) return;
  list.textContent = '';
  if (!state.jobs.length) {
    const empty = document.createElement('div');
    empty.className = 'hint';
    empty.textContent = t('downloads.title');
    list.appendChild(empty);
    return;
  }
  for (const job of state.jobs.slice(0, 10)) {
    const row = document.createElement('div');
    row.className = 'job' + (job.status === 'failed' ? ' failed' : '');
    const text = document.createElement('div');
    text.className = 'job-text';
    const title = document.createElement('div');
    title.className = 'job-title';
    title.textContent = job.title || '';
    const meta = document.createElement('div');
    meta.className = 'job-meta';
    meta.textContent = job.detail || '';
    const bar = document.createElement('div');
    bar.className = 'bar';
    const fill = document.createElement('span');
    fill.style.width = Math.max(0, Math.min(100, job.percent || 0)) + '%';
    bar.appendChild(fill);
    text.append(title, meta, bar);
    const actions = document.createElement('div');
    actions.className = 'job-actions';
    if (job.status === 'running' && job.jobId) {
      const cancel = document.createElement('button');
      cancel.className = 'btn';
      cancel.textContent = t('downloads.cancel');
      cancel.addEventListener('click', () => window.gb.downloads.cancel(job.jobId));
      actions.appendChild(cancel);
    }
    row.append(text, actions);
    list.appendChild(row);
  }
}

function upsertJob(key, patch) {
  let job = state.jobs.find((item) => item.key === key);
  if (!job) {
    job = { key, percent: 0, status: 'running', title: '', detail: '' };
    state.jobs.unshift(job);
  }
  Object.assign(job, patch);
  renderJobs();
}

function handleDownloadEvent(data) {
  if (!data || !data.type) return;
  if (data.type === 'started') {
    upsertJob('job-' + data.jobId, { jobId: data.jobId, title: data.url, detail: t('downloads.preparing') });
    openPanel('downloads');
  } else if (data.type === 'progress') {
    upsertJob('job-' + data.jobId, {
      percent: typeof data.percent === 'number' ? data.percent : 0,
      detail: data.phase === 'merge' ? t('downloads.merging') : (data.percent || 0) + '%',
    });
  } else if (data.type === 'done') {
    upsertJob('job-' + data.jobId, {
      percent: 100,
      status: 'done',
      detail: data.path ? t('downloads.savedTo', { path: data.path }) : t('downloads.done'),
    });
  } else if (data.type === 'cancelled') {
    upsertJob('job-' + data.jobId, { status: 'cancelled', detail: t('downloads.cancelled') });
  } else if (data.type === 'failed') {
    upsertJob('job-' + data.jobId, { status: 'failed', detail: (data.message || '') });
  } else if (data.type === 'browser-started') {
    upsertJob('file-' + (data.path || data.filename), { title: data.filename, detail: t('downloads.preparing') });
    openPanel('downloads');
  } else if (data.type === 'browser-progress') {
    upsertJob('file-' + (data.path || data.filename), { percent: data.percent || 0, detail: (data.percent || 0) + '%' });
  } else if (data.type === 'browser-done' || data.type === 'browser-failed') {
    upsertJob('file-' + (data.path || data.filename), {
      percent: data.type === 'browser-done' ? 100 : 0,
      status: data.type === 'browser-done' ? 'done' : 'failed',
      detail: data.path || '',
    });
  }
}

function openPanel(name) {
  const panels = {
    downloads: el('downloads-panel'),
    settings: el('settings-panel'),
    audio: el('audio-panel'),
    quality: el('quality-panel'),
    footprint: el('footprint-panel'),
    privacy: el('privacy-panel'),
    notify: el('notify-panel'),
    apps: el('apps-panel'),
    extensions: el('ext-panel'),
  };
  for (const [key, node] of Object.entries(panels)) {
    if (!node) continue;
    node.hidden = key !== name ? true : node.hidden ? false : true;
  }
  if (name === 'audio' && el('audio-panel') && !el('audio-panel').hidden) renderMixer();
  if (name === 'quality' && el('quality-panel') && !el('quality-panel').hidden) renderQuality();
  if (name === 'footprint' && el('footprint-panel') && !el('footprint-panel').hidden) {
    renderFootprint();
    startFootprintLive();
  } else {
    stopFootprintLive();
  }
  if (name === 'privacy' && el('privacy-panel') && !el('privacy-panel').hidden) renderPrivacy();
  if (name === 'notify' && el('notify-panel') && !el('notify-panel').hidden) renderNotify();
  if (name === 'apps' && el('apps-panel') && !el('apps-panel').hidden) renderApps();
  if (name === 'extensions' && el('ext-panel') && !el('ext-panel').hidden) renderExtensions();
}

/* ---------- state from main ---------- */

function applyTabsState(payload) {
  state.tabs = payload.tabs || [];
  state.sounds = payload.sounds === true;
  if (payload.sidebar) state.sidebar = Object.assign({}, state.sidebar, payload.sidebar);
  state.activeId = payload.activeId;
  state.bookmarked = !!payload.bookmarked;
  state.splitId = payload.splitId || null;
  state.panelOpen = !!payload.panelOpen;
  if (payload.adblock) state.adblock = payload.adblock;
  if (state.activeId !== state.lastActiveId) {
    state.lastActiveId = state.activeId;
    const chromeNode = el('chrome');
    if (chromeNode && !prefersReducedMotion()) {
      chromeNode.classList.remove('switching');
      void chromeNode.offsetWidth;
      chromeNode.classList.add('switching');
      setTimeout(() => chromeNode.classList.remove('switching'), 220);
    }
  }
  renderTabs();
  updateToolbar();
  renderAdblockControls();
  renderSidebar();
  revealActiveTab();
  if (el('audio-panel') && !el('audio-panel').hidden) renderMixer();
}

/* ---------- vertical tab sidebar ----------
 * The list lives in the gutter the page views step away from, so it never
 * covers a page. It reads and writes the same tab order as the horizontal
 * strip, so the two never disagree.
 */

const SIDEBAR_RAIL = 44;

function positionSidebar() {
  const node = el('sidebar');
  if (!node) return;
  node.style.top = Math.round(state.chromeHeight || 96) + 'px';
  node.style.width = Math.max(0, state.sidebar.width || 0) + 'px';
}

function groupKeyOf(tab) {
  // GB's own pages group together whatever host they carry, then real sites
  // group by hostname.
  if (String(tab.url || '').startsWith('gb://')) return 'gb';
  const host = String(tab.host || '');
  return host || 'other';
}

function tabMatches(tab, needle) {
  if (!needle) return true;
  const haystack = (String(tab.title || '') + ' ' + String(tab.url || '') + ' ' + String(tab.host || '')).toLowerCase();
  return haystack.includes(needle);
}

function miniButton(icon, title, onClick) {
  const button = document.createElement('button');
  button.className = 'sidebar-mini';
  button.type = 'button';
  button.title = title;
  button.setAttribute('aria-label', title);
  if (window.GBIcons) button.innerHTML = window.GBIcons.markup(icon, { size: 13, stroke: 2 });
  button.addEventListener('click', (event) => {
    event.stopPropagation();
    onClick();
  });
  return button;
}

// The row a drag is hovering: the row under the pointer, or the nearest row when
// the pointer sits in a gap or on a group heading, so a drop is never lost.
function dropTargetAt(x, y, dragged) {
  const list = el('sidebar-list');
  if (!list) return null;
  const box = list.getBoundingClientRect();
  if (x < box.left || x > box.right || y < box.top || y > box.bottom) return null;
  const under = document.elementFromPoint(x, y);
  const direct = under ? under.closest('.sidebar-row') : null;
  if (direct && direct !== dragged) {
    const rect = direct.getBoundingClientRect();
    return { node: direct, after: y > rect.top + rect.height / 2 };
  }
  let best = null;
  let bestDist = Infinity;
  for (const node of list.querySelectorAll('.sidebar-row')) {
    if (node === dragged) continue;
    const rect = node.getBoundingClientRect();
    const dist = Math.abs(y - (rect.top + rect.height / 2));
    if (dist < bestDist) {
      bestDist = dist;
      best = { node, after: y > rect.top + rect.height / 2 };
    }
  }
  return best;
}

function clearDropMarks() {
  for (const node of document.querySelectorAll('.sidebar-row.drop-before, .sidebar-row.drop-after')) {
    node.classList.remove('drop-before', 'drop-after');
  }
}

function sidebarRow(tab) {
  const row = document.createElement('div');
  row.className = 'sidebar-row';
  row.dataset.tabId = String(tab.id);
  row.setAttribute('role', 'button');
  row.tabIndex = 0;
  row.classList.toggle('active', tab.id === state.activeId);
  row.classList.toggle('muted', !!tab.muted);
  row.title = tab.title || tab.url || '';

  if (tab.favicon) {
    const image = document.createElement('img');
    image.className = 'favicon';
    image.alt = '';
    image.src = tab.favicon;
    image.addEventListener('error', () => image.remove());
    row.appendChild(image);
  }

  const label = document.createElement('span');
  label.className = 'sidebar-row-title';
  label.textContent = tab.title || t('tabs.untitled');
  row.appendChild(label);

  if (tab.audible && !tab.muted) {
    const dot = document.createElement('span');
    dot.className = 'sidebar-audio-dot';
    row.appendChild(dot);
  }

  const actions = document.createElement('div');
  actions.className = 'sidebar-row-actions';
  const mute = miniButton(tab.muted ? 'volumeOff' : 'volume', tab.muted ? t('sidebar.unmute') : t('sidebar.mute'), () => {
    window.gb.tabs.mute(tab.id, !tab.muted);
  });
  mute.classList.add('tab-mute');
  actions.appendChild(mute);
  actions.appendChild(
    miniButton('close', t('tabs.close'), () => {
      window.gb.tabs.close(tab.id);
    })
  );
  row.appendChild(actions);

  row.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      window.gb.tabs.activate(tab.id);
    }
  });

  return row;
}

function sidebarRowFor(id) {
  return document.querySelector('.sidebar-row[data-tab-id="' + Number(id) + '"]');
}

function endSidebarDrag(commit) {
  const drag = state.drag;
  if (!drag) return;
  state.drag = null;
  clearDropMarks();
  document.body.classList.remove('sidebar-dragging');
  const row = sidebarRowFor(drag.id);
  if (row) row.classList.remove('dragging');
  if (!commit || !drag.active) return;
  // A finished drag must not also count as a click on the tab.
  state.suppressClick = true;
  setTimeout(() => {
    state.suppressClick = false;
  }, 300);
  if (drag.targetId == null) return;
  const fromIndex = state.tabs.findIndex((item) => item.id === drag.id);
  const targetIndex = state.tabs.findIndex((item) => item.id === drag.targetId);
  if (fromIndex === -1 || targetIndex === -1) return;
  let index = targetIndex + (drag.after ? 1 : 0);
  if (fromIndex < index) index -= 1;
  if (index === fromIndex) return;
  window.gb.tabs.move(drag.id, index);
}

// Rows are rebuilt whenever tab state changes, so clicks and drags are handled
// on the list itself instead of on the rows: a rebuild in the middle of a press
// would otherwise swallow the release.
function wireSidebarList() {
  const list = el('sidebar-list');
  if (!list) return;
  list.addEventListener('click', (event) => {
    if (state.suppressClick) return;
    if (event.target.closest('.sidebar-row-actions')) return;
    const row = event.target.closest('.sidebar-row');
    // A rebuild during the press makes the click land on the list itself, so
    // fall back to the row the press started on.
    const pressed = state.pressed;
    state.pressed = null;
    if (row) {
      window.gb.tabs.activate(Number(row.dataset.tabId));
      return;
    }
    if (pressed && !pressed.fromActions && state.tabs.some((tab) => tab.id === pressed.id)) {
      window.gb.tabs.activate(pressed.id);
    }
  });
  list.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    const fromActions = !!event.target.closest('.sidebar-row-actions');
    const row = event.target.closest('.sidebar-row');
    if (!row) return;
    state.pressed = { id: Number(row.dataset.tabId), fromActions };
    if (fromActions) return;
    state.drag = {
      id: Number(row.dataset.tabId),
      startX: event.clientX,
      startY: event.clientY,
      active: false,
      targetId: null,
      after: false
    };
  });
  document.addEventListener('pointermove', (event) => {
    const drag = state.drag;
    if (!drag) return;
    if (!drag.active) {
      if (Math.abs(event.clientX - drag.startX) < 4 && Math.abs(event.clientY - drag.startY) < 4) return;
      drag.active = true;
      const row = sidebarRowFor(drag.id);
      if (row) row.classList.add('dragging');
      document.body.classList.add('sidebar-dragging');
    }
    const hit = dropTargetAt(event.clientX, event.clientY, sidebarRowFor(drag.id));
    clearDropMarks();
    if (hit) {
      hit.node.classList.toggle('drop-after', hit.after);
      hit.node.classList.toggle('drop-before', !hit.after);
      drag.targetId = Number(hit.node.dataset.tabId);
      drag.after = hit.after;
    } else {
      drag.targetId = null;
    }
  });
  document.addEventListener('pointerup', () => endSidebarDrag(true));
  document.addEventListener('pointercancel', () => endSidebarDrag(false));
}

function renderSidebarList() {
  const list = el('sidebar-list');
  if (!list) return;
  // Never rebuild rows under an active drag: the row being dragged would vanish.
  if (state.drag && state.drag.active) return;
  const needle = state.filter.trim().toLowerCase();
  const signature = JSON.stringify({
    lang: state.language,
    filter: state.filter,
    open: state.openGroups,
    tabs: state.tabs.map((tab) => [tab.id, tab.title, tab.url, tab.muted, tab.audible, tab.id === state.activeId])
  });
  if (signature === state.listSignature) return;
  state.listSignature = signature;
  list.innerHTML = '';

  const groups = [];
  const byKey = new Map();
  for (const tab of state.tabs) {
    const key = groupKeyOf(tab);
    let group = byKey.get(key);
    if (!group) {
      group = { key, label: key === 'gb' ? t('sidebar.internal') : key === 'other' ? t('sidebar.other') : key, tabs: [] };
      byKey.set(key, group);
      groups.push(group);
    }
    group.tabs.push(tab);
  }

  let shown = 0;
  for (const group of groups) {
    const visible = group.tabs.filter((tab) => tabMatches(tab, needle));
    if (!visible.length) continue;
    shown += visible.length;

    const section = document.createElement('div');
    section.className = 'sidebar-group';
    const open = state.openGroups[group.key] !== false;
    section.dataset.open = open ? 'true' : 'false';

    const head = document.createElement('button');
    head.type = 'button';
    head.className = 'sidebar-group-head';
    const chevron = document.createElement('span');
    chevron.className = 'chevron';
    if (window.GBIcons) chevron.innerHTML = window.GBIcons.markup('back', { size: 10, stroke: 2.4 });
    const label = document.createElement('span');
    label.className = 'sidebar-group-label';
    label.textContent = group.label;
    const count = document.createElement('span');
    count.className = 'sidebar-group-count';
    count.textContent = String(visible.length);
    head.appendChild(chevron);
    head.appendChild(label);
    head.appendChild(count);
    head.addEventListener('click', () => {
      state.openGroups[group.key] = state.openGroups[group.key] === false;
      renderSidebarList();
    });
    section.appendChild(head);

    const rows = document.createElement('div');
    rows.className = 'sidebar-rows';
    for (const tab of visible) rows.appendChild(sidebarRow(tab));
    section.appendChild(rows);
    list.appendChild(section);
  }

  if (!shown) {
    const empty = document.createElement('p');
    empty.className = 'sidebar-empty';
    empty.textContent = state.tabs.length ? t('sidebar.noMatch') : t('sidebar.empty');
    list.appendChild(empty);
  }
}

function renderSidebar() {
  const node = el('sidebar');
  if (!node) return;
  const width = Math.max(0, state.sidebar.width || 0);
  const rail = width > 0 && width <= SIDEBAR_RAIL;
  node.hidden = width <= 0;
  node.dataset.side = state.sidebar.side === 'right' ? 'right' : 'left';
  node.classList.toggle('rail', rail);
  positionSidebar();

  const toggle = el('sidebar-toggle');
  if (toggle) {
    toggle.hidden = state.tabsLayout === 'strip';
    toggle.classList.toggle('active', width > 0 && !rail);
  }
  if (width <= 0) return;

  el('sidebar-title').textContent = t('sidebar.title');
  el('sidebar-count').textContent = String(state.tabs.length);
  el('sidebar-rail-count').textContent = String(state.tabs.length);
  el('sidebar-expand').hidden = !rail;
  el('sidebar-collapse').hidden = rail;
  if (rail) return;
  renderSidebarList();
}

function applySidebarState(sidebar) {
  if (!sidebar) return;
  state.sidebar = Object.assign({}, state.sidebar, sidebar);
  renderSidebar();
}

function reportHeight() {
  const chromeNode = el('chrome');
  let last = 0;
  const send = () => {
    const height = Math.round(chromeNode.getBoundingClientRect().height);
    if (Math.abs(height - last) >= 1) {
      last = height;
      state.chromeHeight = height;
      window.gb.setChromeHeight(height);
      positionSidebar();
    }
  };
  if (typeof ResizeObserver === 'function') new ResizeObserver(send).observe(chromeNode);
  window.addEventListener('resize', send);
  send();
}

function wire() {
  if (window.gb && window.gb.onShareOpenFile) {
    window.gb.onShareOpenFile(() => {
      if (window.gb.share) window.gb.share.openFile();
    });
  }
  if (window.gb && window.gb.onShareSavePdf) {
    window.gb.onShareSavePdf(() => {
      if (window.gb.share) window.gb.share.savePdf();
    });
  }

  el('new-tab').addEventListener('click', () => window.gb.tabs.create());
  el('back').addEventListener('click', () => window.gb.tabs.nav('back'));
  el('forward').addEventListener('click', () => window.gb.tabs.nav('forward'));
  el('reload').addEventListener('click', () => window.gb.tabs.nav('reload'));

  const address = el('address');
  address.addEventListener('input', () => {
    state.addressDirty = true;
  });
  address.addEventListener('blur', () => {
    state.addressDirty = false;
    updateToolbar();
  });
  address.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      state.addressDirty = false;
      window.gb.tabs.navigate(address.value);
      address.blur();
    } else if (event.key === 'Escape') {
      state.addressDirty = false;
      address.blur();
      updateToolbar();
    }
  });
  address.addEventListener('focus', () => address.select());

  el('shield').addEventListener('click', () => window.gb.shield.menu());
  el('float-video').addEventListener('click', async () => {
    const result = await window.gb.video.float();
    if (result && !result.ok) {
      const reason = result.reason;
      showNotice(reason === 'stream' ? t('video.stream') : reason === 'no-video' ? t('video.noVideo') : t('video.failed'));
    }
  });
  el('native-pip').addEventListener('click', async () => {
    const result = await window.gb.video.nativePip();
    if (result && !result.ok) {
      showNotice(result.reason === 'unsupported' ? t('video.unsupported') : t('video.failed'));
    }
  });
  el('media-download').addEventListener('click', () => {
    openPanel('downloads');
    window.gb.downloads.start('best');
  });
  el('downloads-toggle').addEventListener('click', () => openPanel('downloads'));
  installMixer();
  installQuality();
  installFootprint();
  installPrivacy();
  installNotify();
  installApps();
  installExtensions();
  installPaletteSettings();
  if (window.gb.audioOpen) window.gb.audioOpen(() => openPanel('audio'));
  if (window.gb.audioChanged) window.gb.audioChanged(() => renderMixer());
  el('settings-toggle').addEventListener('click', () => window.gb.openSettings());
  el('images-toggle').addEventListener('click', async () => {
    const result = await window.gb.images.pick();
    if (result && result.ok === false) showNotice(t('images.none'));
  });
  el('lang-toggle').addEventListener('click', () => {
    window.gb.setLanguage(state.lang === 'ar' ? 'en' : 'ar');
  });

  for (const node of document.querySelectorAll('[data-win]')) {
    node.addEventListener('click', () => window.gb.window.control(node.dataset.win));
  }

  const workspacesBtn = el('workspaces-toggle');
  if (workspacesBtn) {
    workspacesBtn.addEventListener('click', () => {
      if (window.gb.workspaces) window.gb.workspaces.open();
    });
  }

  const shareBtn = el('share-toggle');
  if (shareBtn) {
    shareBtn.addEventListener('click', () => {
      if (window.gb.share) window.gb.share.menu();
    });
  }

  const assistantBtn = el('assistant-toggle');
  if (assistantBtn) {
    assistantBtn.addEventListener('click', () => {
      if (window.gb.assistant) window.gb.assistant.toggle();
    });
  }

  const readerBtn = el('reader-toggle');
  if (readerBtn) {
    readerBtn.addEventListener('click', () => {
      if (window.gb.reader) window.gb.reader.toggle();
    });
  }

  const splitBtn = el('split-toggle');
  if (splitBtn) {
    splitBtn.addEventListener('click', () => {
      if (window.gb.split) window.gb.split.menu();
    });
  }

  const translateBtn = el('translate-toggle');
  if (translateBtn) {
    translateBtn.addEventListener('click', () => {
      if (window.gb.translate) window.gb.translate.menu();
    });
  }

  window.gb.on.translateNotice((info) => {
    const reason = info && info.error === 'disabled' ? t('translate.disabled') : t('translate.unavailable');
    showNotice(reason);
  });

  el('notice-close').addEventListener('click', () => hideNotice());
  el('notice-action').addEventListener('click', () => {
    if (typeof state.noticeAction === 'function') state.noticeAction();
  });
  const saverBtn = el('saver');
  if (saverBtn) {
    saverBtn.addEventListener('click', () => {
      const ds = state.adblock.dataSaver || {};
      showNotice(t('saver.notice', { count: ds.blocked || 0 }), {
        actionLabel: t('settings.saverAllow'),
        action: () => {
          hideNotice();
          if (window.gb.saver) window.gb.saver.allowSite();
        },
      });
    });
  }

  const star = el('bookmark-star');
  if (star) {
    star.addEventListener('click', () => {
      if (window.gb.bookmarks) window.gb.bookmarks.menu();
    });
  }

  el('start-download').addEventListener('click', () => window.gb.downloads.start(state.quality));
  el('open-folder').addEventListener('click', () => window.gb.downloads.openFolder());
  const manager = el('open-manager');
  if (manager) manager.addEventListener('click', () => window.gb.downloads.manager());

  const findInput = el('find-input');
  if (findInput) {
    findInput.addEventListener('input', () => {
      if (findTimer) clearTimeout(findTimer);
      findTimer = setTimeout(() => runFind(false, true), 140);
    });
    findInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        runFind(true, !event.shiftKey);
      } else if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        closeFind();
      }
    });
  }
  const findPrev = el('find-prev');
  if (findPrev) findPrev.addEventListener('click', () => runFind(true, false));
  const findNextBtn = el('find-next');
  if (findNextBtn) findNextBtn.addEventListener('click', () => runFind(true, true));
  const findClose = el('find-close');
  if (findClose) findClose.addEventListener('click', () => closeFind());
  window.gb.on.findOpen(() => openFind());
  window.gb.on.findResult((result) => {
    if (!result) return;
    findState.matches = Number(result.matches) || 0;
    findState.active = Number(result.active) || 0;
    renderFindCount();
  });

  wireSidebarList();
  const filter = el('sidebar-filter');
  if (filter) {
    filter.addEventListener('input', () => {
      state.filter = filter.value;
      renderSidebarList();
    });
  }
  const collapse = el('sidebar-collapse');
  if (collapse) {
    collapse.addEventListener('click', () => {
      window.gb.sidebar.set({ collapsed: true }).then((result) => applySidebarState(result && result.sidebar));
    });
  }
  const expand = el('sidebar-expand');
  if (expand) {
    expand.addEventListener('click', () => {
      window.gb.sidebar.set({ collapsed: false }).then((result) => applySidebarState(result && result.sidebar));
    });
  }
  const sidebarToggle = el('sidebar-toggle');
  if (sidebarToggle) {
    sidebarToggle.addEventListener('click', () => {
      const collapsed = !(state.sidebar.width > SIDEBAR_RAIL);
      window.gb.sidebar.set({ collapsed }).then((result) => applySidebarState(result && result.sidebar));
    });
  }

  window.gb.on.tabsState((payload) => applyTabsState(payload));
  window.gb.on.updateState((update) => applyUpdateState(update));
  window.gb.on.toolsState((info) => applyToolsState(info));
  window.gb.on.vaultOffer((info) => applyVaultOffer(info));
  window.gb.on.theme((theme) => applyTheme(theme));
  window.gb.on.language((payload) => applyLanguage(payload));
  window.gb.on.downloads((data) => handleDownloadEvent(data));
  window.gb.on.notice((data) => {
    if (!data) return;
    if (data.kind === 'load-error') {
      showNotice(t('notice.loadFailed', { desc: data.description || data.code || '' }), {
        actionLabel: t('notice.retry'),
        action: () => window.gb.tabs.retry(),
      });
      return;
    }
    showNotice([data.title, data.message].filter(Boolean).join(' '));
  });
  window.gb.on.focusAddress(() => {
    address.focus();
    address.select();
  });
}

async function boot() {
  let data = null;
  try {
    installStripWheel();
    data = await window.gb.bootstrap();
  } catch (err) {
    data = null;
  }
  if (!data || data.ok === false) {
    document.body.textContent = 'GB could not start.';
    return;
  }
  state.reduceMotion = !!data.reduceMotion;
  document.documentElement.classList.toggle('reduce-motion', state.reduceMotion);
  state.lang = data.lang;
  state.dir = data.dir;
  state.strings = data.strings;
  state.incognito = !!data.incognito;
  state.tor = !!data.tor;
  state.downloads = data.downloads || state.downloads;
  state.tabsLayout = data.tabsLayout || 'strip';
  el('chrome').dataset.tabs = state.tabsLayout;
  applyTheme(data.theme);
  applyLanguage({ lang: data.lang, dir: data.dir, strings: data.strings });
  applyTabsState(data.tabs || { tabs: [], activeId: null, adblock: data.adblock });
  updateBanners();
  const dir = (data.downloads && data.downloads.dir) || '';
  const hint = el('downloads-hint');
  if (hint) hint.textContent = dir ? t('downloads.downloadsDir', { dir }) : '';
  if (window.gb.tools) {
    window.gb.tools
      .state()
      .then((result) => applyToolsState(result && result.tools))
      .catch(() => {});
  }
  if (window.gb.updates) {
    window.gb.updates
      .state()
      .then((result) => applyUpdateState(result && result.update))
      .catch(() => {});
  }
  wire();
  reportHeight();
  if (window.gb.sidebar) {
    window.gb.sidebar
      .state()
      .then((result) => applySidebarState(result && result.sidebar))
      .catch(() => {});
  }
  window.GBIcons.render(document);
  if (addressIsEmpty()) el('address').focus();
}

function addressIsEmpty() {
  const address = el('address');
  return address && !address.value;
}

// What the command palette borrows: one translator, one panel opener, the live
// tab list. Nothing else of the chrome is reachable from there.
window.gbChrome = {
  t: t,
  openPanel: openPanel,
  tabs: () => state.tabs.slice(),
  activeId: () => state.activeId,
};

boot().catch((err) => {
  console.error('chrome boot failed', err && err.stack ? err.stack : err);
});
