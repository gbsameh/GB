'use strict';

// The lock screen: one job, check the password with the main process.

const { contextBridge, ipcRenderer } = require('electron');

const invoke = (channel, payload) => ipcRenderer.invoke(channel, payload);

contextBridge.exposeInMainWorld('gbLock', {
  boot: () => invoke('lock:boot'),
  unlock: (password) => invoke('lock:unlock', { password }),
});
