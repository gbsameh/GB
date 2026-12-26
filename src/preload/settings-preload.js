'use strict';

// Bridge for the settings window.

const { contextBridge, ipcRenderer } = require('electron');

const invoke = (channel, payload) => ipcRenderer.invoke(channel, payload);

const subscribe = (channel) => (callback) => {
  if (typeof callback !== 'function') return () => {};
  const listener = (_event, data) => callback(data);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
};

contextBridge.exposeInMainWorld('gbSettings', {
  load: () => invoke('settings:load'),
  set: (key, value) => invoke('settings:set', { key, value }),
  setSite: (origin, key, value) => invoke('settings:set-site', { origin, key, value }),
  clearSite: (origin) => invoke('settings:clear-site', { origin }),
  pickWallpaper: () => invoke('settings:pick-wallpaper'),
  clearWallpaper: () => invoke('settings:clear-wallpaper'),
  pickDownloadFolder: () => invoke('settings:pick-download-folder'),
  clearData: (options) => invoke('settings:clear-data', options),
  downloadList: () => invoke('settings:download-list'),
  openDownload: (path) => invoke('settings:download-open', { path }),
  showDownload: (path) => invoke('settings:download-show', { path }),
  removeDownload: (path) => invoke('settings:download-remove', { path }),
  reset: () => invoke('settings:reset'),
  close: () => invoke('settings:close'),
  openFolder: (path) => invoke('settings:open-folder', { path }),
  openCamera: () => invoke('camera:open-page'),
  openImport: () => invoke('import:open-page'),
  voiceNotePick: () => invoke('voicenote:pick'),
  voiceNoteConvert: (input) => invoke('voicenote:convert', { input }),
  voiceNoteCancel: (jobId) => invoke('voicenote:cancel', { jobId }),
  voiceNoteStatus: () => invoke('voicenote:status'),
  focusStatus: () => invoke('focus:status'),
  focusEnable: (enabled) => invoke('focus:enable', { enabled }),
  focusSites: (text) => invoke('focus:sites', { text }),
  focusAddWindow: (spec) => invoke('focus:add-window', { spec }),
  focusRemoveWindow: (spec) => invoke('focus:remove-window', { spec }),
  autoMinimizeStatus: () => invoke('autoMinimize:status'),
  autoMinimizeSet: (payload) => invoke('autoMinimize:set', payload),
  transparencyStatus: () => invoke('transparency:status'),
  lockStatus: () => invoke('lock:status'),
  lockEnable: (password, idleMinutes) => invoke('lock:enable', { password, idleMinutes }),
  lockDisable: (password) => invoke('lock:disable', { password }),
  lockSetIdle: (minutes) => invoke('lock:set-idle', { minutes }),
  lockNow: () => invoke('lock:now'),
  assistantStatus: () => invoke('assistant:status'),
  assistantConfig: (payload) => invoke('assistant:config', payload),
  vaultList: () => invoke('vault:list'),
  vaultReveal: (id) => invoke('vault:reveal', { id }),
  vaultUpdate: (id, patch) => invoke('vault:update', Object.assign({ id }, patch || {})),
  vaultRemove: (id) => invoke('vault:remove', { id }),
  vaultGenerate: (length) => invoke('vault:generate', { length }),

  onTheme: subscribe('settings:theme'),
  onLanguage: subscribe('settings:language'),
  onVoiceNote: subscribe('voicenote:event'),
});
