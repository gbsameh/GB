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

  node.append(favicon, title, sleepMark, close);
  return node;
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
      container.appendChild(node);
    }
    node.classList.toggle('active', tab.id === state.activeId);
    node.classList.toggle('loading', !!tab.loading);
    node.classList.toggle('sleeping', !!tab.sleeping);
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
    setTimeout(() => node.remove(), 140);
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
  const panels = { downloads: el('downloads-panel'), settings: el('settings-panel') };
  for (const [key, node] of Object.entries(panels)) {
    if (!node) continue;
    node.hidden = key !== name ? true : node.hidden ? false : true;
  }
}

/* ---------- state from main ---------- */

function applyTabsState(payload) {
  state.tabs = payload.tabs || [];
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
}

function reportHeight() {
  const chromeNode = el('chrome');
  let last = 0;
  const send = () => {
    const height = Math.round(chromeNode.getBoundingClientRect().height);
    if (Math.abs(height - last) >= 1) {
      last = height;
      window.gb.setChromeHeight(height);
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
  window.GBIcons.render(document);
  if (addressIsEmpty()) el('address').focus();
}

function addressIsEmpty() {
  const address = el('address');
  return address && !address.value;
}

boot().catch((err) => {
  console.error('chrome boot failed', err && err.stack ? err.stack : err);
});
