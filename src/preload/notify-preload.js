'use strict';

// The smallest possible bridge for GB's own notification window: it can say
// "I was clicked" and "close me", and nothing else.

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('gbNotify', {
  click: (id) => ipcRenderer.send('notify:window-click', { id: String(id || '') }),
  close: (id) => ipcRenderer.send('notify:window-close', { id: String(id || '') }),
});
