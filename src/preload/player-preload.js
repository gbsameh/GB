'use strict';

// Bridge for the floating video window: theme tokens and a close button.

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('gbPlayer', {
  theme: () => ipcRenderer.invoke('player:theme'),
  close: () => ipcRenderer.invoke('player:close'),
  onTheme: (callback) => {
    if (typeof callback !== 'function') return;
    ipcRenderer.on('gb:theme', (_event, payload) => callback(payload));
  },
});
