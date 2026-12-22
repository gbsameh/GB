'use strict';

// Bridge for the image picker window.

const { contextBridge, ipcRenderer } = require('electron');

const invoke = (channel, payload) => ipcRenderer.invoke(channel, payload);

const subscribe = (channel) => (callback) => {
  if (typeof callback !== 'function') return () => {};
  const listener = (_event, data) => callback(data);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
};

contextBridge.exposeInMainWorld('gbPicker', {
  load: () => invoke('picker:load'),
  save: (urls) => invoke('picker:save', { urls }),
  openImage: (url) => invoke('picker:open-image', { url }),
  remember: (options) => invoke('picker:remember', options),
  close: () => invoke('picker:close'),
  onRefresh: subscribe('picker:refresh'),
  onTheme: subscribe('picker:theme'),
  onLanguage: subscribe('picker:language'),
});
