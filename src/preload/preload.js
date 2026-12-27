'use strict';

// The only bridge between the chrome UI and the main process.
// No Node, no remote module, one narrow object.

const { contextBridge, ipcRenderer } = require('electron');

const invoke = (channel, payload) => ipcRenderer.invoke(channel, payload);

const subscribe = (channel) => (callback) => {
  if (typeof callback !== 'function') return () => {};
  const listener = (_event, data) => callback(data);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
};

contextBridge.exposeInMainWorld('gb', {
  bootstrap: () => invoke('app:bootstrap'),
  refresh: () => invoke('app:state'),
  setLanguage: (lang) => invoke('app:set-language', { lang }),
  setTheme: (id) => invoke('app:set-theme', { id }),
  setMode: (mode) => invoke('app:set-mode', { mode }),
  setChromeHeight: (height) => invoke('chrome:set-height', { height }),

  window: {
    control: (action) => invoke('win:control', { action }),
    newPrivate: () => invoke('win:new-private'),
  },

  tabs: {
    create: (url) => invoke('tabs:create', { url }),
    close: (id) => invoke('tabs:close', { id }),
    activate: (id) => invoke('tabs:activate', { id }),
    navigate: (input) => invoke('tabs:navigate', { input }),
    nav: (action) => invoke('tabs:nav', { action }),
    retry: () => invoke('tabs:retry'),
    mute: (id, muted) => invoke('tabs:mute', { id, muted: !!muted }),
    move: (id, index) => invoke('tabs:move', { id, index }),
  },

  sidebar: {
    state: () => invoke('sidebar:state'),
    set: (patch) => invoke('sidebar:set', patch || {}),
  },

  images: {
    pick: () => invoke('images:pick'),
    saveAll: () => invoke('images:save-all'),
    cancel: () => invoke('images:cancel'),
  },

  shield: {
    menu: () => invoke('shield:menu'),
  },

  onShareOpenFile: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const listener = () => callback();
    ipcRenderer.on('share:open-file', listener);
    return () => ipcRenderer.removeListener('share:open-file', listener);
  },

  onShareSavePdf: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const listener = () => callback();
    ipcRenderer.on('share:save-pdf', listener);
    return () => ipcRenderer.removeListener('share:save-pdf', listener);
  },

  workspaces: {
    open: () => invoke('workspaces:open-page'),
    saveCurrent: (name) => invoke('workspaces:save', { name }),
  },

  share: {
    menu: () => invoke('share:menu'),
    link: () => invoke('share:link'),
    openExternal: () => invoke('share:open-external'),
    copy: () => invoke('share:copy'),
    print: () => invoke('page:print'),
    savePdf: () => invoke('page:save-pdf'),
    openFile: () => invoke('share:open-file'),
  },

  assistant: {
    toggle: () => invoke('assistant:toggle'),
    status: () => invoke('assistant:status'),
  },

  reader: {
    toggle: () => invoke('reader:toggle'),
  },

  split: {
    menu: () => invoke('split:menu'),
    toggle: () => invoke('split:toggle'),
    close: () => invoke('split:close'),
  },

  translate: {
    menu: () => invoke('translate:menu'),
  },

  vault: {
    status: () => invoke('vault:status'),
    list: () => invoke('vault:list'),
    reveal: (id) => invoke('vault:reveal', { id }),
    update: (id, patch) => invoke('vault:update', Object.assign({ id }, patch || {})),
    remove: (id) => invoke('vault:remove', { id }),
    generate: (length) => invoke('vault:generate', { length }),
    savePending: () => invoke('vault:save-pending'),
    dismiss: () => invoke('vault:dismiss'),
  },

  bookmarks: {
    menu: () => invoke('bookmarks:menu'),
    state: () => invoke('store:bookmarks'),
  },

  tools: {
    state: () => invoke('tools:state'),
    retry: (which) => invoke('tools:retry', { which }),
  },

  updates: {
    state: () => invoke('update:state'),
    restart: () => invoke('update:restart'),
    openPage: () => invoke('update:open-page'),
  },

  find: {
    start: (text, forward) => invoke('find:start', { text, forward }),
    next: (text, forward) => invoke('find:next', { text, forward }),
    stop: () => invoke('find:stop'),
  },

  saver: {
    allowSite: () => invoke('saver:allow-site'),
    toggle: (enabled) => invoke('saver:toggle', { enabled }),
  },

  openSettings: () => invoke('settings:open'),

  adblock: {
    state: () => invoke('adblock:state'),
    toggleSite: () => invoke('adblock:toggle-site'),
    toggleGlobal: (enabled) => invoke('adblock:toggle-global', { enabled }),
  },

  downloads: {
    status: () => invoke('downloads:status'),
    start: (quality, url) => invoke('downloads:start', { quality, url }),
    cancel: (jobId) => invoke('downloads:cancel', { jobId }),
    openFolder: () => invoke('downloads:open-folder'),
    manager: () => invoke('downloads:manager'),
    shelf: () => invoke('downloads:shelf'),
    openFile: (path) => invoke('downloads:open-file', { path }),
  },

  privacy: {
    state: () => invoke('privacy:state'),
    set: (payload) => invoke('privacy:set', payload || {}),
    clear: () => invoke('privacy:clear'),
  },

  shot: {
    start: (mode) => invoke('shot:start', { mode: mode || 'visible' }),
    copy: (dataUrl) => invoke('shot:copy', { dataUrl }),
    save: (dataUrl, name) => invoke('shot:save', { dataUrl, name }),
    close: () => invoke('shot:close'),
  },

  palette: {
    state: () => invoke('palette:state'),
    setShortcut: (shortcut) => invoke('palette:set-shortcut', { shortcut }),
    space: (open) => invoke('palette:space', { open: open === true }),
    onToggle: subscribe('palette:toggle'),
  },

  sounds: {
    bytes: (name) => invoke('sounds:bytes', { name }),
  },

  extensions: {
    list: () => invoke('ext:list'),
    add: () => invoke('ext:add'),
    toggle: (path, enabled) => invoke('ext:toggle', { path, enabled: enabled === true }),
    remove: (path) => invoke('ext:remove', { path }),
    popup: (path) => invoke('ext:popup', { path }),
  },

  apps: {
    list: () => invoke('apps:list'),
    install: (payload) => invoke('apps:install', payload || {}),
    update: (id, patch) => invoke('apps:update', { id, patch: patch || {} }),
    remove: (id) => invoke('apps:remove', { id }),
    open: (id) => invoke('apps:open', { id }),
    shortcut: (id, where) => invoke('apps:shortcut', { id, where }),
  },

  notify: {
    state: () => invoke('notify:state'),
    set: (payload) => invoke('notify:set', payload || {}),
    test: () => invoke('notify:test'),
    answer: (id, allow) => invoke('notify:answer', { id, allow: allow === true }),
    site: (origin, decision) => invoke('notify:site', { origin, decision }),
    onAsk: subscribe('notify:ask'),
  },

  footprint: {
    state: () => invoke('footprint:state'),
    trim: () => invoke('footprint:trim'),
  },

  quality: {
    state: () => invoke('quality:state'),
    set: (payload) => invoke('quality:set', payload || {}),
  },

  audio: {
    state: (tabId) => invoke('audio:state', { tabId }),
    list: () => invoke('audio:list'),
    setTab: (payload) => invoke('audio:set-tab', payload || {}),
    toggleMute: (tabId) => invoke('audio:toggle-mute', { tabId }),
    setMaster: (volume) => invoke('audio:set-master', { volume }),
    setNormalize: (enabled) => invoke('audio:set-normalize', { enabled }),
    forgetSite: (host) => invoke('audio:forget-site', { host }),
  },

  video: {
    float: () => invoke('video:float'),
    nativePip: () => invoke('video:native-pip'),
  },

  tor: {
    status: (force) => invoke('tor:status', { force: !!force }),
    setEnabled: (enabled) => invoke('tor:set-enabled', { enabled: !!enabled }),
    open: () => invoke('tor:open'),
  },

  on: {
    tabsState: subscribe('tabs:state'),
    notice: subscribe('app:notice'),
    downloads: subscribe('downloads:event'),
    theme: subscribe('app:theme'),
    language: subscribe('app:language'),
    windowState: subscribe('window:state'),
    focusAddress: subscribe('ui:focus-address'),
    updateState: subscribe('update:state'),
    toolsState: subscribe('tools:state'),
    vaultOffer: subscribe('vault:offer'),
    translateNotice: subscribe('translate:notice'),
    findOpen: subscribe('find:open'),
    audioOpen: subscribe('audio:open'),
    audioChanged: subscribe('audio:changed'),
    findResult: subscribe('find:result'),
  },
});
