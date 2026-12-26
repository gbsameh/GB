'use strict';

// The annotator window's whole surface: one image in, three actions out.

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('shot', {
  onImage: (callback) => {
    ipcRenderer.on('shot:image', (_event, payload) => callback(payload));
  },
  copy: (dataUrl) => ipcRenderer.invoke('shot:copy', { dataUrl }),
  save: (dataUrl, name) => ipcRenderer.invoke('shot:save', { dataUrl, name }),
  close: () => ipcRenderer.invoke('shot:close'),
});
