'use strict';

// The settings window. Sections are built from a small declarative list, so the
// search box can filter every row by its own label.

const el = (id) => document.getElementById(id);

const S = {
  lang: 'ar',
  dir: 'rtl',
  strings: {},
  settings: {},
  theme: null,
  themes: [],
  site: null,
  downloads: [],
  downloadsStatus: {},
  wallpapers: [],
  tor: {},
  voice: {},
  voiceInput: '',
  voiceJob: null,
  voicePercent: 0,
  voiceOutput: '',
  version: '',
  appName: 'GB',
  licenses: [],
  perf: {},
  dataOptions: { cookies: true, cache: true, siteSettings: false, downloadsList: false, range: 'all' },
  query: '',
  assistant: {},
  lock: {},
  lockFile: '',
  transparency: {},
  focus: {},
  autoMin: {},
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

function button(label, onClick, className) {
  const node = document.createElement('button');
  node.className = 'btn' + (className ? ' ' + className : '');
  node.textContent = label;
  node.addEventListener('click', onClick);
  return node;
}

function toggleButton(label, on, onClick) {
  const node = document.createElement('button');
  node.className = 'toggle' + (on ? ' on' : '');
  node.textContent = label;
  node.addEventListener('click', onClick);
  return node;
}

function segmented(options, current, onSelect) {
  const wrap = document.createElement('div');
  wrap.className = 'segmented';
  for (const option of options) {
    const node = document.createElement('button');
    node.className = option.value === current ? 'selected' : '';
    if (option.icon) {
      const icon = document.createElement('span');
      icon.innerHTML = window.GBIcons.markup(option.icon, { size: 15, filled: option.value === current });
      node.appendChild(icon);
    }
    if (option.label) {
      const text = document.createElement('span');
      text.textContent = option.label;
      node.appendChild(text);
    }
    node.addEventListener('click', () => onSelect(option.value));
    wrap.appendChild(node);
  }
  return wrap;
}

// "Tabs you are not using are unloaded after 30 minutes and reload when you
// come back" - said plainly, and it changes as the number changes.
function sleepStateText(minutes) {
  if (!minutes) return t('settings.sleepOff');
  return t('settings.sleepOn', { n: minutes });
}

function row(labelKey, hint, control, searchExtra) {
  const node = document.createElement('div');
  node.className = 'row';
  const label = document.createElement('div');
  label.className = 'row-label';
  const name = document.createElement('div');
  name.textContent = t(labelKey);
  label.appendChild(name);
  if (hint) {
    const hintNode = document.createElement('div');
    hintNode.className = 'row-hint';
    hintNode.textContent = hint;
    label.appendChild(hintNode);
  }
  const controlWrap = document.createElement('div');
  controlWrap.className = 'row-control';
  const items = Array.isArray(control) ? control : [control];
  for (const item of items) if (item) controlWrap.appendChild(item);
  node.append(label, controlWrap);
  node.dataset.search = [t(labelKey), hint || '', searchExtra || ''].join(' ').toLowerCase();
  return node;
}

function section(id, titleKey, hintKey) {
  const node = document.createElement('section');
  node.className = 'section';
  node.id = 'section-' + id;
  const title = document.createElement('h2');
  title.textContent = t(titleKey);
  node.appendChild(title);
  if (hintKey) {
    const hint = document.createElement('p');
    hint.className = 'section-hint';
    hint.textContent = t(hintKey);
    node.appendChild(hint);
  }
  return node;
}

function formatBytes(bytes) {
  if (!bytes) return '0 MB';
  if (bytes > 1024 * 1024 * 1024) return (bytes / (1024 * 1024 * 1024)).toFixed(2) + ' GB';
  return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
}

function applyTheme(theme) {
  if (!theme || !theme.tokens) return;
  S.theme = theme;
  const root = document.documentElement;
  for (const [name, value] of Object.entries(theme.tokens)) root.style.setProperty(name, value);
  root.dataset.mode = theme.dark ? 'dark' : 'light';
}

async function save(key, value) {
  const result = await window.gbSettings.set(key, value);
  if (result && result.settings) S.settings = result.settings;
  if (result && result.theme) applyTheme(result.theme);
  render();
  return result;
}

function buildAppearance() {
  const node = section('appearance', 'settings.section.appearance', 'settings.section.appearanceHint');
  const theme = S.theme || { themes: S.themes };

  const swatches = document.createElement('div');
  swatches.className = 'swatches';
  for (const item of theme.themes || S.themes || []) {
    const swatch = document.createElement('button');
    swatch.className = 'swatch' + (item.id === theme.themeId ? ' selected' : '');
    const dot = document.createElement('span');
    dot.className = 'dot';
    dot.style.background = item.accent || 'var(--accent)';
    const label = document.createElement('span');
    label.textContent = (item.name && (item.name[S.lang] || item.name.en)) || item.id;
    swatch.append(dot, label);
    swatch.addEventListener('click', () => save('theme', item.id));
    swatches.appendChild(swatch);
  }
  node.appendChild(row('settings.theme', t('settings.themeHint'), swatches, 'mint blue amber pearl theme accent'));

  node.appendChild(
    row(
      'settings.mode',
      t('settings.modeHint'),
      segmented(
        [
          { value: 'light', label: t('settings.light'), icon: 'sun' },
          { value: 'dark', label: t('settings.dark'), icon: 'moon' },
          { value: 'system', label: t('settings.system'), icon: 'monitor' },
        ],
        (S.theme && S.theme.mode) || S.settings.mode,
        (value) => save('mode', value)
      ),
      'light dark system theme windows'
    )
  );

  // Where tabs live: the strip, the sidebar, or both, and which edge.
  const tabsSettings = S.settings.tabs || {};
  node.appendChild(
    row(
      'settings.tabsLayout',
      t('settings.tabsLayoutHint'),
      segmented(
        [
          { value: 'strip', label: t('settings.tabsLayoutStrip') },
          { value: 'both', label: t('settings.tabsLayoutBoth') },
          { value: 'sidebar', label: t('settings.tabsLayoutSidebar') },
        ],
        tabsSettings.layout || 'strip',
        (value) => save('tabs.layout', value)
      ),
      'tabs strip sidebar vertical layout'
    )
  );

  node.appendChild(
    row(
      'settings.sidebarSide',
      t('settings.sidebarSideHint'),
      segmented(
        [
          { value: 'auto', label: t('settings.sidebarAuto') },
          { value: 'left', label: t('settings.sidebarLeft') },
          { value: 'right', label: t('settings.sidebarRight') },
        ],
        tabsSettings.sidebarSide || 'auto',
        (value) => save('tabs.sidebarSide', value)
      ),
      'sidebar side left right arabic direction'
    )
  );

  const wallpaperPath = S.settings.wallpaperPath || '';
  const wallpaperButtons = [
    button(t('settings.chooseImage'), async () => {
      const result = await window.gbSettings.pickWallpaper();
      if (result && result.settings) {
        S.settings = result.settings;
        render();
      }
    }),
  ];
  if (wallpaperPath) {
    wallpaperButtons.push(
      button(t('settings.clearWallpaper'), async () => {
        const result = await window.gbSettings.clearWallpaper();
        if (result && result.settings) {
          S.settings = result.settings;
          render();
        }
      })
    );
  }
  node.appendChild(row('settings.wallpaper', wallpaperPath || t('settings.wallpaperHint'), wallpaperButtons, 'wallpaper background image start page'));

  node.appendChild(
    row(
      'settings.startTiles',
      t('settings.startTilesHint'),
      toggleButton(S.settings.startTiles ? t('settings.on') : t('settings.off'), !!S.settings.startTiles, () =>
        save('startTiles', !S.settings.startTiles)
      ),
      'tiles shortcuts links start page'
    )
  );

  const motion = toggleButton(
    S.settings.reduceMotion ? t('settings.on') : t('settings.off'),
    !!S.settings.reduceMotion,
    () => save('reduceMotion', !S.settings.reduceMotion)
  );
  node.appendChild(row('settings.reduceMotion', t('settings.reduceMotionHint'), motion, 'motion animation transitions'));

  return node;
}

function buildShields() {
  const node = section('shields', 'settings.section.shields', 'settings.section.shieldsHint');
  const global = S.settings.shields || {};
  const site = S.site || { effective: global, blocked: { total: 0 }, override: null, origin: '', host: '' };

  const globalToggle = (key, labelKey, hintKey) =>
    row(
      labelKey,
      t(hintKey),
      toggleButton(global[key] ? t('settings.on') : t('settings.off'), !!global[key], () => save('shields.' + key, !global[key])),
      'shields privacy ' + key
    );

  node.appendChild(globalToggle('ads', 'shields.ads', 'shields.adsHint'));
  node.appendChild(globalToggle('trackers', 'shields.trackers', 'shields.trackersHint'));
  node.appendChild(globalToggle('thirdPartyCookies', 'shields.thirdPartyCookies', 'shields.thirdPartyCookiesHint'));
  node.appendChild(globalToggle('fingerprinting', 'shields.fingerprinting', 'shields.fingerprintingHint'));
  node.appendChild(globalToggle('httpsOnly', 'shields.httpsOnly', 'shields.httpsOnlyHint'));
  node.appendChild(
    row(
      'settings.dataSaver',
      t('settings.dataSaverHint'),
      toggleButton(S.settings.dataSaver ? t('settings.on') : t('settings.off'), !!S.settings.dataSaver, () =>
        save('dataSaver', !S.settings.dataSaver)
      ),
      'data saver images media bandwidth'
    )
  );

  const siteTitle = document.createElement('h2');
  siteTitle.textContent = t('settings.siteTitle');
  siteTitle.style.marginTop = '18px';
  node.appendChild(siteTitle);

  const siteHint = document.createElement('p');
  siteHint.className = 'section-hint';
  siteHint.textContent = site.host
    ? t('settings.siteHint', { host: site.host, n: (site.blocked && site.blocked.total) || 0 })
    : t('settings.siteNone');
  node.appendChild(siteHint);

  if (site.host) {
    const origin = site.origin || 'https://' + site.host;
    const siteToggle = (key, labelKey) => {
      const value = !!(site.effective && site.effective[key]);
      const overridden = !!(site.override && typeof site.override[key] === 'boolean');
      return row(
        labelKey,
        overridden ? t('settings.siteOverridden') : t('settings.siteInherited'),
        toggleButton(value ? t('settings.on') : t('settings.off'), value, async () => {
          const result = await window.gbSettings.setSite(origin, key, !value);
          if (result && result.site) {
            S.site = result.site;
            render();
          }
        }),
        'site override ' + key
      );
    };
    node.appendChild(siteToggle('ads', 'shields.ads'));
    node.appendChild(siteToggle('trackers', 'shields.trackers'));
    node.appendChild(siteToggle('thirdPartyCookies', 'shields.thirdPartyCookies'));
    node.appendChild(siteToggle('fingerprinting', 'shields.fingerprinting'));
    node.appendChild(siteToggle('httpsOnly', 'shields.httpsOnly'));

    node.appendChild(
      row(
        'settings.siteReset',
        t('settings.siteResetHint'),
        button(t('settings.siteReset'), async () => {
          const result = await window.gbSettings.clearSite(origin);
          if (result && result.site) {
            S.site = result.site;
            render();
          }
        }),
        'reset site default'
      )
    );
  }
  return node;
}

function buildData() {
  const node = section('data', 'settings.section.data', 'settings.section.dataHint');
  const checks = document.createElement('div');
  checks.className = 'checks';
  const options = [
    { key: 'cookies', labelKey: 'settings.dataCookies' },
    { key: 'cache', labelKey: 'settings.dataCache' },
    { key: 'siteSettings', labelKey: 'settings.dataSite' },
    { key: 'downloadsList', labelKey: 'settings.dataDownloads' },
  ];
  for (const option of options) {
    const label = document.createElement('label');
    label.className = 'check';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = !!S.dataOptions[option.key];
    input.addEventListener('change', () => {
      S.dataOptions[option.key] = input.checked;
    });
    const text = document.createElement('span');
    text.textContent = t(option.labelKey);
    label.append(input, text);
    checks.appendChild(label);
  }
  node.appendChild(row('settings.dataWhat', t('settings.dataWhatHint'), checks, 'cookies cache site data downloads clear'));

  const clearOnExit = toggleButton(
    S.settings.clearHistoryOnExit ? t('settings.on') : t('settings.off'),
    !!S.settings.clearHistoryOnExit,
    () => save('clearHistoryOnExit', !S.settings.clearHistoryOnExit)
  );
  node.appendChild(row('history.clearOnExit', t('history.clearOnExitHint'), clearOnExit, 'history clear exit privacy'));

  const range = document.createElement('select');
  for (const option of [
    { value: 'hour', labelKey: 'settings.rangeHour' },
    { value: 'day', labelKey: 'settings.rangeDay' },
    { value: 'week', labelKey: 'settings.rangeWeek' },
    { value: 'all', labelKey: 'settings.rangeAll' },
  ]) {
    const item = document.createElement('option');
    item.value = option.value;
    item.textContent = t(option.labelKey);
    if (S.dataOptions.range === option.value) item.selected = true;
    range.appendChild(item);
  }
  range.addEventListener('change', () => {
    S.dataOptions.range = range.value;
  });
  node.appendChild(
    row(
      'settings.dataRange',
      t('settings.dataRangeHint'),
      [range, button(t('settings.dataClear'), async () => {
        const result = await window.gbSettings.clearData({
          cookies: S.dataOptions.cookies,
          cache: S.dataOptions.cache,
          siteSettings: S.dataOptions.siteSettings,
          downloadsList: S.dataOptions.downloadsList,
          range: S.dataOptions.range,
        });
        if (result && result.downloads) S.downloads = result.downloads;
        if (result && result.result) {
          showStatus(t('settings.dataCleared', { n: result.result.cookies || 0 }));
        }
        render();
      }, 'danger')],
      'clear browsing data range time'
    )
  );
  node.appendChild(row('settings.dataWhere', t('settings.dataWhereHint'), [], 'storage profile folder user data'));
  return node;
}

function buildReader() {
  const node = section('reader', 'reader.sectionTitle', 'reader.sectionHint');
  const current = S.settings.reader || {};

  const size = segmented(
    [
      { value: 16, label: 'A' },
      { value: 19, label: 'A' },
      { value: 22, label: 'A' },
      { value: 26, label: 'A' },
    ],
    Number(current.fontSize) || 19,
    (value) => save('reader.fontSize', value)
  );
  node.appendChild(row('reader.fontSize', '', size, 'reader font size text'));

  const width = segmented(
    [
      { value: 'narrow', label: t('reader.narrow') },
      { value: 'normal', label: t('reader.normal') },
      { value: 'wide', label: t('reader.wide') },
    ],
    current.width || 'normal',
    (value) => save('reader.width', value)
  );
  node.appendChild(row('reader.width', '', width, 'reader column width measure'));

  const theme = segmented(
    [
      { value: 'auto', label: t('reader.themeAuto') },
      { value: 'light', label: t('reader.themeLight') },
      { value: 'dark', label: t('reader.themeDark') },
    ],
    current.theme || 'auto',
    (value) => save('reader.theme', value)
  );
  node.appendChild(row('reader.theme', t('reader.themeHint'), theme, 'reader light dark theme'));

  return node;
}

function buildTranslate() {
  const node = section('translate', 'translate.sectionTitle', 'translate.sectionHint');
  const current = S.settings.translate || {};

  const toggle = toggleButton(
    current.enabled !== false ? t('settings.on') : t('settings.off'),
    current.enabled !== false,
    () => save('translate.enabled', current.enabled === false)
  );
  node.appendChild(row('translate.enabled', t('translate.note'), toggle, 'translation provider'));

  const provider = segmented(
    [
      { value: 'lingva', label: 'Lingva (free)' },
      { value: 'libre', label: 'LibreTranslate' },
    ],
    current.provider || 'lingva',
    (value) => save('translate.provider', value)
  );
  node.appendChild(row('translate.provider', '', provider, 'translation provider free paid'));

  const endpoint = document.createElement('input');
  endpoint.type = 'text';
  endpoint.className = 'text-input';
  endpoint.value = current.endpoint || '';
  endpoint.addEventListener('change', () => save('translate.endpoint', endpoint.value.trim()));
  node.appendChild(row('translate.endpoint', '', endpoint, 'translation url endpoint'));

  const key = document.createElement('input');
  key.type = 'password';
  key.className = 'text-input';
  key.value = current.apiKey || '';
  key.addEventListener('change', () => save('translate.apiKey', key.value.trim()));
  node.appendChild(row('translate.apiKey', '', key, 'translation api key paid'));

  const target = segmented(
    [
      { value: '', label: t('translate.auto') },
      { value: 'ar', label: 'العربية' },
      { value: 'en', label: 'English' },
    ],
    current.target || '',
    (value) => save('translate.target', value)
  );
  node.appendChild(row('translate.target', '', target, 'translation language target'));

  return node;
}

function buildFocus() {
  const node = section('focus', 'focus.sectionTitle', 'focus.sectionHint');
  const status = S.focus || {};
  const current = status.sites || [];

  const toggle = toggleButton(
    status.enabled ? t('settings.on') : t('settings.off'),
    status.enabled === true,
    () => setFocusEnabled(status.enabled !== true)
  );
  node.appendChild(row('focus.enable', t('focus.enableHint'), toggle, 'focus mode block distract'));

  const sites = document.createElement('input');
  sites.type = 'text';
  sites.className = 'text-input';
  sites.value = current.join(', ');
  sites.placeholder = 'youtube.com, x.com';
  sites.addEventListener('change', async () => {
    const result = await window.gbSettings.focusSites(sites.value);
    if (result && result.focus) S.focus = result.focus;
    showStatus(t('focus.saved'));
    render();
  });
  node.appendChild(row('focus.sites', t('focus.sitesHint'), sites, 'focus sites list domains'));

  const add = document.createElement('input');
  add.type = 'text';
  add.className = 'text-input';
  add.placeholder = '1-5:09:00-17:00';
  const addButton = button(t('focus.addWindow'), async () => {
    const result = await window.gbSettings.focusAddWindow(add.value.trim());
    if (result && result.focus) S.focus = result.focus;
    showStatus(t(result && result.ok ? 'focus.saved' : 'focus.windowBad'));
    add.value = '';
    render();
  });
  const addWrap = document.createElement('div');
  addWrap.className = 'slider-row';
  addWrap.append(add, addButton);
  node.appendChild(row('focus.windows', t('focus.windowsHint'), addWrap, 'focus windows schedule'));

  const list = document.createElement('div');
  list.className = 'checks';
  for (const window_ of status.windows || []) {
    const item = document.createElement('div');
    item.className = 'list-item';
    const label = document.createElement('span');
    label.textContent = window_.spec + (window_.active ? ' · ' + t('focus.nowOn') : '');
    const remove = button(t('focus.removeWindow'), async () => {
      const result = await window.gbSettings.focusRemoveWindow(window_.spec);
      if (result && result.focus) S.focus = result.focus;
      render();
    });
    item.append(label, remove);
    list.appendChild(item);
  }
  if ((status.windows || []).length) node.appendChild(list);

  const now = document.createElement('p');
  now.className = 'section-hint';
  now.textContent = t('focus.now') + ': ' + t(status.active ? 'focus.nowOn' : 'focus.nowOff');
  node.appendChild(now);
  return node;
}

async function setFocusEnabled(enabled) {
  const result = await window.gbSettings.focusEnable(enabled === true);
  if (result && result.focus) S.focus = result.focus;
  render();
}

async function refreshFocus() {
  try {
    const result = await window.gbSettings.focusStatus();
    if (result && result.focus) S.focus = result.focus;
  } catch (err) {
    S.focus = {};
  }
}

function buildAutoMinimize() {
  const node = section('autoMin', 'autoMin.sectionTitle', 'autoMin.sectionHint');
  const status = S.autoMin || {};
  const enabled = status.enabled === true;
  const minutes = Number(status.minutes) || 5;

  const toggle = toggleButton(enabled ? t('settings.on') : t('settings.off'), enabled, () =>
    setAutoMinimize({ enabled: !enabled })
  );
  node.appendChild(row('autoMin.enable', t('autoMin.enableHint'), toggle, 'auto minimize idle taskbar leave'));

  const input = document.createElement('input');
  input.type = 'number';
  input.min = '1';
  input.max = '120';
  input.value = String(minutes);
  input.style.width = '80px';
  input.addEventListener('change', () => setAutoMinimize({ minutes: Number(input.value) || 5 }));
  node.appendChild(row('autoMin.minutes', t('autoMin.minutesHint'), input, 'idle minutes duration time taskbar'));

  const note = document.createElement('p');
  note.className = 'section-hint';
  note.textContent = t('autoMin.note');
  node.appendChild(note);
  return node;
}

async function setAutoMinimize(patch) {
  try {
    const result = await window.gbSettings.autoMinimizeSet(patch || {});
    if (result && result.autoMinimize) S.autoMin = result.autoMinimize;
  } catch (err) {
    S.autoMin = S.autoMin || {};
  }
  render();
}

async function refreshAutoMinimize() {
  try {
    const result = await window.gbSettings.autoMinimizeStatus();
    if (result && result.autoMinimize) S.autoMin = result.autoMinimize;
  } catch (err) {
    S.autoMin = {};
  }
}

function buildTransparency() {
  const node = section('transparency', 'transparency.sectionTitle', 'transparency.sectionHint');
  const current = S.settings.transparency || {};
  const status = S.transparency || {};

  const alpha = Number.isFinite(Number(current.chromeAlpha)) ? Number(current.chromeAlpha) : 100;
  const slider = document.createElement('input');
  slider.type = 'range';
  slider.min = '20';
  slider.max = '100';
  slider.step = '5';
  slider.className = 'slider';
  slider.value = String(alpha);
  const value = document.createElement('span');
  value.className = 'slider-value';
  value.textContent = alpha + '%';
  const wrap = document.createElement('div');
  wrap.className = 'slider-row';
  wrap.append(slider, value);
  slider.addEventListener('input', () => {
    value.textContent = slider.value + '%';
  });
  slider.addEventListener('change', () => save('transparency.chromeAlpha', Number(slider.value)));
  node.appendChild(row('transparency.chrome', t('transparency.chromeHint'), wrap, 'transparency chrome toolbar opacity slider'));

  const dim = Number.isFinite(Number(current.pageDim)) ? Number(current.pageDim) : 0;
  const dimSlider = document.createElement('input');
  dimSlider.type = 'range';
  dimSlider.min = '0';
  dimSlider.max = '80';
  dimSlider.step = '5';
  dimSlider.className = 'slider';
  dimSlider.value = String(dim);
  const dimValue = document.createElement('span');
  dimValue.className = 'slider-value';
  dimValue.textContent = dim + '%';
  const dimWrap = document.createElement('div');
  dimWrap.className = 'slider-row';
  dimWrap.append(dimSlider, dimValue);
  dimSlider.addEventListener('input', () => {
    dimValue.textContent = dimSlider.value + '%';
  });
  dimSlider.addEventListener('change', () => save('transparency.pageDim', Number(dimSlider.value)));
  node.appendChild(row('transparency.page', t('transparency.pageHint'), dimWrap, 'transparency page dim readability'));

  const glass = toggleButton(
    current.window === true ? t('settings.on') : t('settings.off'),
    current.window === true,
    () => save('transparency.window', current.window !== true)
  );
  node.appendChild(row('transparency.window', transparencyEffect(status), glass, 'transparency window see through glass restart'));

  const note = document.createElement('p');
  note.className = 'section-hint';
  note.textContent = t('transparency.restart');
  node.appendChild(note);
  return node;
}

function transparencyEffect(status) {
  const effect = status && status.description ? status.description.effect : 'off';
  if (effect === 'acrylic') return t('transparency.effectAcrylic');
  if (effect === 'see-through') return t('transparency.effectSeethrough');
  return t('transparency.effectOff');
}

async function refreshTransparency() {
  try {
    const result = await window.gbSettings.transparencyStatus();
    if (result && result.transparency) S.transparency = result.transparency;
  } catch (err) {
    S.transparency = {};
  }
}

function buildLock() {
  const node = section('lock', 'lock.sectionTitle', 'lock.sectionHint');
  const status = S.lock || {};

  if (!status.hasPassword) {
    const password = document.createElement('input');
    password.type = 'password';
    password.className = 'text-input';
    password.placeholder = t('lock.newPassword');
    password.addEventListener('change', () => {
      const value = password.value;
      if (value.length < 6) {
        showStatus(t('lock.tooShort'));
        return;
      }
      password.value = '';
      enableLock(value);
    });
    node.appendChild(row('lock.setPassword', t('lock.setPasswordHint'), password, 'app lock password set'));

    const confirm = document.createElement('input');
    confirm.type = 'password';
    confirm.className = 'text-input';
    confirm.placeholder = t('lock.repeat');
    confirm.addEventListener('change', () => {
      const value = confirm.value;
      confirm.value = '';
      if (value.length < 6) return;
      enableLock(value);
    });
    node.appendChild(row('lock.repeat', t('lock.repeatHint'), confirm, 'app lock password repeat'));
  } else {
    const on = toggleButton(t('lock.enabled'), true, () => {});
    on.disabled = true;
    node.appendChild(row('lock.state', t('lock.enabledHint'), on, 'app lock on enabled'));

    const lockNow = button(t('lock.lockNow'), async () => {
      await window.gbSettings.lockNow();
      window.gbSettings.close();
    });
    node.appendChild(row('lock.lockNowLabel', t('lock.lockNowHint'), lockNow, 'app lock now immediate'));

    const idle = segmented(
      [
        { value: 0, label: t('lock.off') },
        { value: 1, label: '1' },
        { value: 5, label: '5' },
        { value: 15, label: '15' },
        { value: 30, label: '30' },
        { value: 60, label: '60' },
      ],
      Number(status.idleMinutes) || 5,
      (value) => setLockIdle(value)
    );
    node.appendChild(row('lock.idle', t('lock.idleHint'), idle, 'app lock idle minutes relock'));

    const password = document.createElement('input');
    password.type = 'password';
    password.className = 'text-input';
    password.placeholder = t('lock.currentPassword');
    password.addEventListener('change', () => {
      const value = password.value;
      password.value = '';
      if (value) disableLock(value);
    });
    node.appendChild(row('lock.disable', t('lock.disableHint'), password, 'app lock turn off remove'));
  }

  const note = document.createElement('p');
  note.className = 'section-hint';
  note.textContent = t('lock.resetNote', { file: S.lockFile || 'lock.json' });
  node.appendChild(note);
  return node;
}

async function refreshLock() {
  try {
    const result = await window.gbSettings.lockStatus();
    if (result && result.lock) S.lock = result.lock;
  } catch (err) {
    S.lock = {};
  }
}

async function enableLock(password) {
  const result = await window.gbSettings.lockEnable(password, (S.lock && S.lock.idleMinutes) || 5);
  if (result && result.ok) showStatus(t('lock.enabledToast'));
  else showStatus(t(result && result.error === 'too-short' ? 'lock.tooShort' : 'lock.failed'));
  await refreshLock();
  render();
}

async function setLockIdle(minutes) {
  await window.gbSettings.lockSetIdle(Number(minutes));
  await refreshLock();
  render();
}

async function disableLock(password) {
  const result = await window.gbSettings.lockDisable(password);
  if (result && result.ok) showStatus(t('lock.disabledToast'));
  else showStatus(t('lock.wrong'));
  await refreshLock();
  render();
}

function buildAssistant() {
  const node = section('assistant', 'assistant.sectionTitle', 'assistant.sectionHint');
  const current = S.settings.assistant || {};
  const status = S.assistant || {};

  const endpoint = document.createElement('input');
  endpoint.type = 'text';
  endpoint.className = 'text-input';
  endpoint.placeholder = 'https://api.openai.com/v1';
  endpoint.value = current.endpoint || '';
  endpoint.addEventListener('change', () => saveAssistant({ endpoint: endpoint.value.trim() }));
  node.appendChild(row('assistant.endpoint', t('assistant.endpointHint'), endpoint, 'assistant endpoint url api'));

  const model = document.createElement('input');
  model.type = 'text';
  model.className = 'text-input';
  model.placeholder = 'gpt-4o-mini';
  model.value = current.model || '';
  model.addEventListener('change', () => saveAssistant({ model: model.value.trim() }));
  node.appendChild(row('assistant.model', t('assistant.modelHint'), model, 'assistant model name'));

  const key = document.createElement('input');
  key.type = 'password';
  key.className = 'text-input';
  key.placeholder = status.hasKey ? t('assistant.keySaved') : t('assistant.keyPlaceholder');
  key.value = '';
  key.disabled = status.encryptionAvailable === false;
  key.addEventListener('change', () => {
    const value = key.value.trim();
    if (!value) return;
    key.value = '';
    saveAssistant({ key: value });
  });
  node.appendChild(
    row(
      'assistant.key',
      status.encryptionAvailable === false ? t('assistant.noEncryption') : t('assistant.keyHint'),
      key,
      'assistant api key token secret'
    )
  );

  const clear = button(t('assistant.clearKey'), () => saveAssistant({ key: '' }));
  node.appendChild(row('assistant.clearKeyLabel', t('assistant.clearKeyHint'), clear, 'assistant remove key forget'));

  const hidden = toggleButton(
    current.hidden === true ? t('settings.on') : t('settings.off'),
    current.hidden === true,
    () => saveAssistant({ hidden: current.hidden !== true })
  );
  node.appendChild(row('assistant.hidden', t('assistant.hiddenHint'), hidden, 'assistant hide title page'));

  return node;
}

async function saveAssistant(patch) {
  const result = await window.gbSettings.assistantConfig(patch);
  if (result && result.assistant) S.assistant = result.assistant;
  if (result && result.key && result.key.ok === false) {
    showStatus(t(result.key.error === 'no-encryption' ? 'assistant.noEncryption' : 'assistant.keyFailed'));
  } else {
    showStatus(t('assistant.saved'));
  }
  const loaded = await window.gbSettings.load();
  if (loaded && loaded.settings) S.settings = loaded.settings;
  render();
}

function buildPasswords() {
  const node = section('passwords', 'settings.section.passwords', 'settings.section.passwordsHint');
  const box = document.createElement('div');
  box.className = 'checks';
  node.appendChild(box);

  const refresh = async () => {
    box.textContent = '';
    let data = null;
    try {
      data = await window.gbSettings.vaultList();
    } catch (err) {
      data = null;
    }
    const vault = (data && data.vault) || {};

    if (!vault.available) {
      const note = document.createElement('div');
      note.className = 'section-hint';
      note.textContent = t('vault.unavailable', {
        reason: t('vault.reason.' + (vault.reason || 'os-unavailable')),
      });
      box.appendChild(note);
      return;
    }

    const entries = (data && data.entries) || [];
    if (!entries.length) {
      const empty = document.createElement('div');
      empty.className = 'section-hint';
      empty.textContent = t('vault.empty');
      box.appendChild(empty);
    }

    for (const entry of entries) {
      const item = document.createElement('div');
      item.className = 'vault-item';

      const who = document.createElement('div');
      who.className = 'vault-who';
      const site = document.createElement('div');
      site.className = 'vault-site';
      site.textContent = entry.origin;
      const user = document.createElement('div');
      user.className = 'vault-user';
      user.textContent = entry.username || '—';
      const secret = document.createElement('div');
      secret.className = 'vault-secret';
      secret.hidden = true;
      who.append(site, user, secret);

      const actions = document.createElement('div');
      actions.className = 'vault-actions';

      const toggle = button(t('vault.view'), async () => {
        if (!secret.hidden) {
          secret.hidden = true;
          secret.textContent = '';
          toggle.textContent = t('vault.view');
          return;
        }
        const revealed = await window.gbSettings.vaultReveal(entry.id);
        if (revealed && revealed.ok && revealed.entry) {
          secret.textContent = revealed.entry.password;
          secret.hidden = false;
          toggle.textContent = t('vault.hide');
        }
      });

      const edit = button(t('vault.edit'), async () => {
        const name = window.prompt(t('vault.username'), entry.username || '');
        if (name === null) return;
        const generated = await window.gbSettings.vaultGenerate(20);
        const pass = window.prompt(t('vault.password'), (generated && generated.password) || '');
        if (pass === null) return;
        await window.gbSettings.vaultUpdate(entry.id, { username: name, password: pass });
        await refresh();
      });

      const remove = button(t('vault.delete'), async () => {
        if (!window.confirm(t('vault.confirmDelete'))) return;
        await window.gbSettings.vaultRemove(entry.id);
        await refresh();
      });

      actions.append(toggle, edit, remove);
      item.append(who, actions);
      box.appendChild(item);
    }
  };

  refresh();
  return node;
}

function buildDownloads() {
  const node = section('downloads', 'settings.section.downloads', 'settings.section.downloadsHint');
  const dir = (S.downloadsStatus && S.downloadsStatus.downloadsDir) || '';

  node.appendChild(
    row('settings.downloadFolder', dir || t('settings.downloadFolderHint'), [
      button(t('settings.chooseFolder'), async () => {
        const result = await window.gbSettings.pickDownloadFolder();
        if (result && result.ok) {
          S.settings = result.settings;
          const status = await window.gbSettings.load();
          if (status && status.downloadsStatus) S.downloadsStatus = status.downloadsStatus;
          render();
        }
      }),
      button(t('settings.openFolder'), async () => {
        await window.gbSettings.openFolder(dir);
      }),
    ], 'folder path save downloads')
  );

  node.appendChild(
    row(
      'settings.askWhereToSave',
      t('settings.askWhereToSaveHint'),
      toggleButton(S.settings.downloads && S.settings.downloads.askWhereToSave ? t('settings.on') : t('settings.off'), !!(S.settings.downloads && S.settings.downloads.askWhereToSave), () =>
        save('downloads.askWhereToSave', !(S.settings.downloads && S.settings.downloads.askWhereToSave))
      ),
      'ask save dialog downloads'
    )
  );

  const list = document.createElement('div');
  list.className = 'list';
  if (!S.downloads.length) {
    const empty = document.createElement('div');
    empty.className = 'row-hint';
    empty.textContent = t('settings.downloadsEmpty');
    list.appendChild(empty);
  }
  for (const item of S.downloads.slice(0, 20)) {
    const rowNode = document.createElement('div');
    rowNode.className = 'list-item';
    const grow = document.createElement('div');
    grow.className = 'grow';
    const name = document.createElement('div');
    name.className = 'name';
    name.textContent = item.name || item.path;
    const meta = document.createElement('div');
    meta.className = 'row-hint mono';
    meta.textContent = item.path;
    grow.append(name, meta);
    const actions = document.createElement('div');
    actions.className = 'row-control';
    actions.append(
      button(t('settings.openFile'), () => window.gbSettings.openDownload(item.path)),
      button(t('settings.showInFolder'), () => window.gbSettings.showDownload(item.path)),
      button(t('settings.removeFromList'), async () => {
        const result = await window.gbSettings.removeDownload(item.path);
        if (result && result.downloads) {
          S.downloads = result.downloads;
          render();
        }
      }, 'danger')
    );
    rowNode.append(grow, actions);
    list.appendChild(rowNode);
  }
  const listRow = document.createElement('div');
  listRow.className = 'row';
  listRow.dataset.search = t('settings.downloadsList') + ' history files';
  const label = document.createElement('div');
  label.className = 'row-label';
  const heading = document.createElement('div');
  heading.textContent = t('settings.downloadsList');
  label.appendChild(heading);
  const control = document.createElement('div');
  control.className = 'row-control';
  control.style.flex = '1 1 100%';
  control.appendChild(list);
  listRow.append(label, control);
  node.appendChild(listRow);
  const parallel = document.createElement('input');
  parallel.type = 'number';
  parallel.min = '1';
  parallel.max = '5';
  parallel.className = 'text-input';
  parallel.value = String((S.settings.downloads && S.settings.downloads.concurrency) || 2);
  parallel.addEventListener('change', () => {
    const value = Math.max(1, Math.min(5, Number(parallel.value) || 2));
    parallel.value = String(value);
    save('downloads.concurrency', value);
  });
  node.appendChild(row('settings.downloadsParallel', t('settings.downloadsParallelHint'), parallel, 'downloads queue parallel'));

  return node;
}

function buildTools() {
  const node = section('tools', 'settings.section.tools', 'settings.section.toolsHint');
  const status = S.voice || {};

  const pickButton = button(t('voiceNote.pick'), async () => {
    const result = await window.gbSettings.voiceNotePick();
    if (result && result.ok) {
      S.voiceInput = result.path;
      S.voiceOutput = '';
      S.voicePercent = 0;
      render();
    }
  });

  const convertButton = button(
    t('voiceNote.convert'),
    async () => {
      if (!S.voiceInput) return;
      const result = await window.gbSettings.voiceNoteConvert(S.voiceInput);
      if (result && !result.ok) {
        showStatus((result.title ? result.title + ': ' : '') + (result.message || result.code || ''));
      }
      render();
    },
    'primary'
  );
  convertButton.disabled = !S.voiceInput || !status.ffmpeg;

  node.appendChild(
    row(
      'voiceNote.title',
      status.ffmpeg
        ? t('voiceNote.hint', { dir: status.dir || '' })
        : t('downloads.missingBody', { missing: 'ffmpeg.exe', dir: (S.downloadsStatus && S.downloadsStatus.binDir) || '' }),
      [pickButton, convertButton],
      'voice note audio opus ogg convert ffmpeg'
    )
  );

  if (S.voiceInput) {
    node.appendChild(row('voiceNote.input', S.voiceInput, [], 'input file'));
  }

  if (S.voiceJob != null || S.voiceOutput) {
    const bar = document.createElement('div');
    bar.className = 'bar';
    const fill = document.createElement('span');
    fill.style.width = Math.max(0, Math.min(100, S.voicePercent || 0)) + '%';
    bar.appendChild(fill);
    const openButton = S.voiceOutput ? button(t('settings.openFolder'), () => window.gbSettings.openFolder(status.dir || '')) : null;
    node.appendChild(row('voiceNote.progress', S.voiceOutput || '', [bar, openButton], 'progress output'));
  }

  const note = document.createElement('p');
  note.className = 'section-hint';
  note.textContent = t('voiceNote.limit');
  node.appendChild(note);

  // Virtual camera: the page itself lives in a tab, like the other internal
  // pages, and this is the way in from here.
  const cameraButton = button(t('settings.virtualCameraOpen'), () => window.gbSettings.openCamera());
  node.appendChild(
    row('settings.virtualCamera', t('settings.virtualCameraHint'), [cameraButton], 'virtual camera obs webcam video')
  );

  // Import from another browser, for someone switching over.
  const importButton = button(t('settings.importBrowserOpen'), () => window.gbSettings.openImport());
  node.appendChild(
    row('settings.importBrowser', t('settings.importBrowserHint'), [importButton], 'import chrome edge brave bookmarks history passwords')
  );
  return node;
}

function buildTor() {
  const node = section('tor', 'settings.section.tor', 'settings.section.torHint');
  const tor = S.tor || {};
  node.appendChild(
    row(
      'tor.enable',
      t('tor.enableHint'),
      toggleButton(tor.enabled ? t('tor.enabled') : t('tor.disabled'), !!tor.enabled, async () => {
        const result = await window.gbSettings.set('tor.enabled', !tor.enabled);
        if (result && result.settings) S.settings = result.settings;
        const fresh = await window.gbSettings.load();
        if (fresh && fresh.torStatus) S.tor = fresh.torStatus;
        render();
      }),
      'tor onion proxy privacy'
    )
  );
  node.appendChild(row('tor.proxy', (tor.host || '127.0.0.1') + ':' + (tor.port || 9050), [], 'proxy socks 9050'));
  node.appendChild(row('tor.status', tor.available ? t('tor.available') : t('tor.notAvailable'), [], 'status reachable'));

  const legal = document.createElement('p');
  legal.className = 'section-hint';
  legal.textContent = t('tor.legal');
  node.appendChild(legal);
  return node;
}

function buildLanguage() {
  const node = section('language', 'settings.section.language', 'settings.section.languageHint');
  node.appendChild(
    row(
      'settings.language',
      t('settings.languageHint'),
      segmented(
        [
          { value: 'ar', label: 'العربية' },
          { value: 'en', label: 'English' },
        ],
        S.lang,
        (value) => save('language', value)
      ),
      'language arabic english direction rtl ltr'
    )
  );
  return node;
}

function buildAbout() {
  const node = section('about', 'settings.section.about', 'settings.section.aboutHint');
  // The mark and the wordmark, at reading size, above the version row.
  const brand = document.createElement('div');
  brand.className = 'about-brand gb-lockup';
  brand.innerHTML =
    '<span data-gb-mark aria-hidden="true"></span><span class="about-wordmark">GB</span>';
  node.appendChild(brand);
  node.appendChild(row('settings.version', S.appName + ' ' + S.version, [], 'version about'));
  // The tab row says what it is doing and when, in the reader's own language,
  // instead of leaving a bare number in a box.
  const sleepMinutes = Number((S.settings.tabs && S.settings.tabs.sleepMinutes) || 0);
  const sleepInput = document.createElement('input');
  sleepInput.type = 'number';
  sleepInput.min = '0';
  sleepInput.max = '1440';
  sleepInput.value = String(sleepMinutes);
  sleepInput.style.width = '80px';
  const sleepRow = row('settings.sleepMinutes', sleepStateText(sleepMinutes), sleepInput, 'sleeping tabs memory discard');
  const sleepHint = sleepRow.querySelector('.row-hint');
  sleepInput.addEventListener('input', () => {
    if (sleepHint) sleepHint.textContent = sleepStateText(Number(sleepInput.value) || 0);
  });
  sleepInput.addEventListener('change', () => {
    const value = Math.max(0, Math.min(1440, Number(sleepInput.value) || 0));
    sleepInput.value = String(value);
    if (sleepHint) sleepHint.textContent = sleepStateText(value);
    save('tabs.sleepMinutes', value);
  });
  node.appendChild(sleepRow);
  // The two paper sounds, next to the tab setting they belong with. Off by
  // default, and the switch says what it does rather than just "sounds".
  const soundOn = !!(S.settings.sounds && S.settings.sounds.tabs);
  const soundInput = document.createElement('input');
  soundInput.type = 'checkbox';
  soundInput.checked = soundOn;
  soundInput.addEventListener('change', () => save('sounds.tabs', soundInput.checked));
  node.appendChild(row('settings.tabSounds', t('settings.tabSoundsHint'), soundInput, 'sounds tab open close paper click audio'));

  const perf = S.perf || {};
  const perfText = t('settings.perfValue', { mem: perf.memoryMB || 0, live: perf.live || 0, sleeping: perf.sleeping || 0, data: formatBytes(perf.downloaded || 0) });
  node.appendChild(row('settings.perf', perfText, [], 'performance memory tabs data session'));

  const licenses = document.createElement('ul');
  licenses.className = 'licenses';
  for (const item of S.licenses || []) {
    const li = document.createElement('li');
    li.textContent = item.name + ' - ' + item.license;
    licenses.appendChild(li);
  }
  const licenseRow = document.createElement('div');
  licenseRow.className = 'row';
  licenseRow.dataset.search = 'licenses components third party';
  const licenseLabel = document.createElement('div');
  licenseLabel.className = 'row-label';
  const heading = document.createElement('div');
  heading.textContent = t('settings.licenses');
  licenseLabel.appendChild(heading);
  const licenseControl = document.createElement('div');
  licenseControl.className = 'row-control';
  licenseControl.style.flex = '1 1 100%';
  licenseControl.appendChild(licenses);
  licenseRow.append(licenseLabel, licenseControl);
  node.appendChild(licenseRow);

  node.appendChild(
    row(
      'settings.reset',
      t('settings.resetHint'),
      button(t('settings.reset'), async () => {
        const result = await window.gbSettings.reset();
        if (result && result.settings) S.settings = result.settings;
        if (result && result.theme) applyTheme(result.theme);
        if (result) {
          S.site = result.site || S.site;
          S.downloads = result.downloads || S.downloads;
          S.tor = result.torStatus || S.tor;
          S.voice = result.voiceNote || S.voice;
          S.licenses = result.licenses || S.licenses;
          S.version = result.version || S.version;
        }
        render();
      }, 'danger'),
      'reset defaults restore'
    )
  );
  return node;
}

/* ---------- shell ---------- */

function showStatus(text) {
  let toast = el('status-toast');
  if (!toast) {
    toast = document.createElement('div');
    toast.id = 'status-toast';
    toast.style.cssText =
      'position:fixed;inset-inline:0;bottom:16px;margin:0 auto;width:max-content;max-width:80%;padding:10px 16px;' +
      'border:1px solid var(--border);border-radius:10px;background:var(--surface-2);color:var(--text);' +
      'box-shadow:var(--shadow);font-size:12.5px;z-index:99';
    document.body.appendChild(toast);
  }
  toast.textContent = text;
  toast.style.display = 'block';
  clearTimeout(showStatus.timer);
  showStatus.timer = setTimeout(() => {
    toast.style.display = 'none';
  }, 5000);
}

const SECTIONS = [
  ['appearance', 'sun', 'settings.section.appearance', () => buildAppearance()],
  ['shields', 'shieldOn', 'settings.section.shields', () => buildShields()],
  ['data', 'trash', 'settings.section.data', () => buildData()],
  ['translate', 'translate', 'translate.sectionTitle', () => buildTranslate()],
  ['reader', 'reader', 'reader.sectionTitle', () => buildReader()],
  ['assistant', 'sparkle', 'assistant.sectionTitle', () => buildAssistant()],
  ['lock', 'shieldOn', 'lock.sectionTitle', () => buildLock()],
  ['autoMin', 'minimize', 'autoMin.sectionTitle', () => buildAutoMinimize()],
  ['transparency', 'sun', 'transparency.sectionTitle', () => buildTransparency()],
  ['focus', 'shieldOn', 'focus.sectionTitle', () => buildFocus()],
  ['passwords', 'shieldOn', 'settings.section.passwords', () => buildPasswords()],
  ['downloads', 'downloads', 'settings.section.downloads', () => buildDownloads()],
  ['tools', 'play', 'settings.section.tools', () => buildTools()],
  ['tor', 'globe', 'settings.section.tor', () => buildTor()],
  ['language', 'globe', 'settings.section.language', () => buildLanguage()],
  ['about', 'check', 'settings.section.about', () => buildAbout()],
];

function applySearch() {
  const query = (S.query || '').trim().toLowerCase();
  for (const sectionNode of document.querySelectorAll('.section')) {
    let visible = 0;
    for (const rowNode of sectionNode.querySelectorAll('.row')) {
      const haystack = rowNode.dataset.search || '';
      const match = !query || haystack.indexOf(query) !== -1;
      rowNode.classList.toggle('hidden', !match);
      if (match) visible += 1;
    }
    sectionNode.classList.toggle('hidden', query ? visible === 0 : false);
  }
  for (const navItem of document.querySelectorAll('.nav-item')) {
    const target = document.getElementById('section-' + navItem.dataset.target);
    navItem.classList.toggle('hidden', !!target && target.classList.contains('hidden'));
  }
}

function render() {
  const nav = el('nav');
  const content = el('content');
  nav.textContent = '';
  content.textContent = '';

  for (const entry of SECTIONS) {
    const id = entry[0];
    const icon = entry[1];
    const titleKey = entry[2];
    const build = entry[3];
    const navItem = document.createElement('button');
    navItem.className = 'nav-item';
    navItem.dataset.target = id;
    navItem.innerHTML = window.GBIcons.markup(icon, { size: 17 }) + '<span></span>';
    navItem.querySelector('span').textContent = t(titleKey);
    navItem.addEventListener('click', () => {
      const target = el('section-' + id);
      if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    nav.appendChild(navItem);
    content.appendChild(build());
  }

  // The header keeps the mark; only the words next to it change with the language.
  const titleText = el('title').querySelector('.title-text');
  if (titleText) titleText.textContent = t('settings.title');
  else el('title').textContent = t('settings.title');
  el('search').placeholder = t('settings.search');
  window.GBIcons.render(document);
  if (window.GBBrand) window.GBBrand.render(document);
  applySearch();
}

function wire() {
  el('close').addEventListener('click', () => window.gbSettings.close());
  el('search').addEventListener('input', (event) => {
    S.query = event.target.value;
    applySearch();
  });

  window.gbSettings.onTheme((theme) => {
    applyTheme(theme);
    render();
  });

  window.gbSettings.onLanguage((payload) => {
    S.lang = payload.lang;
    S.dir = payload.dir;
    S.strings = payload.strings;
    document.documentElement.lang = S.lang;
    document.documentElement.dir = S.dir;
    render();
  });

  window.gbSettings.onVoiceNote((event) => {
    if (!event) return;
    if (event.type === 'started') {
      S.voiceJob = event.jobId;
      S.voicePercent = 0;
      S.voiceOutput = '';
      render();
      return;
    }
    if (event.type === 'progress') {
      S.voicePercent = event.percent || 0;
      const fill = document.querySelector('#section-tools .bar > span');
      if (fill) fill.style.width = Math.min(100, S.voicePercent) + '%';
      return;
    }
    if (event.type === 'done') {
      S.voiceJob = null;
      S.voicePercent = 100;
      S.voiceOutput = event.output || '';
      render();
      showStatus(t('voiceNote.done', { path: S.voiceOutput }));
      return;
    }
    if (event.type === 'failed') {
      S.voiceJob = null;
      render();
      showStatus(t('voiceNote.failed') + ': ' + (event.message || ''));
      return;
    }
    if (event.type === 'cancelled') {
      S.voiceJob = null;
      render();
    }
  });
}

async function boot() {
  let data = null;
  try {
    data = await window.gbSettings.load();
  } catch (err) {
    data = null;
  }
  if (!data || data.ok === false) {
    document.body.textContent = 'GB settings could not load.';
    return;
  }
  S.lang = data.lang;
  S.dir = data.dir;
  S.strings = data.strings;
  S.settings = data.settings || {};
  S.theme = data.theme;
  S.themes = data.themes || [];
  S.site = data.site;
  S.downloads = data.downloads || [];
  S.downloadsStatus = data.downloadsStatus || {};
  S.wallpapers = data.wallpapers || [];
  S.tor = data.torStatus || {};
  S.voice = data.voiceNote || {};
  S.version = data.version || '';
  S.appName = data.appName || 'GB';
  S.licenses = data.licenses || [];
  S.perf = data.perf || {};

  document.documentElement.lang = S.lang;
  document.documentElement.dir = S.dir;
  document.documentElement.classList.toggle('reduce-motion', !!S.settings.reduceMotion);
  document.documentElement.classList.add('booting');
  setTimeout(() => document.documentElement.classList.remove('booting'), 600);
  applyTheme(S.theme);
  try {
    const assistantStatus = await window.gbSettings.assistantStatus();
    if (assistantStatus && assistantStatus.assistant) S.assistant = assistantStatus.assistant;
  } catch (err) {
    S.assistant = {};
  }
  await refreshLock();
  await refreshTransparency();
  await refreshFocus();
  await refreshAutoMinimize();
  if (data.lockFile) S.lockFile = data.lockFile;
  wire();
  render();
}

boot().catch((err) => {
  document.body.textContent = 'GB settings failed: ' + String((err && err.message) || err);
});
