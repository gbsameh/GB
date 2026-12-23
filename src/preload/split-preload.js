'use strict';

// Bridge for the split-view divider. It can only report a ratio and ask to end
// the split; it has no access to anything else.

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('gbSplit', {
  setRatio: (ratio) => ipcRenderer.invoke('split:ratio', { ratio }),
  end: () => ipcRenderer.invoke('split:close'),
  onLayout: (callback) => {
    if (typeof callback !== 'function') return;
    ipcRenderer.on('split:ratio', (event, info) => callback(info));
  },
});
