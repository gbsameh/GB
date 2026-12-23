'use strict';

// Bridge for the assistant panel. Only these calls exist, and every one of them
// is a deliberate action the user pressed.

const { contextBridge, ipcRenderer } = require('electron');

const invoke = (channel, payload) => ipcRenderer.invoke(channel, payload);

contextBridge.exposeInMainWorld('gbAssistant', {
  boot: () => invoke('store:boot'),
  status: () => invoke('assistant:status'),
  summarize: () => invoke('assistant:summarize'),
  ask: (question) => invoke('assistant:ask', { question }),
  translateSelection: () => invoke('assistant:translate'),
  selection: () => invoke('assistant:selection'),
  close: () => invoke('assistant:close'),
  openSettings: () => invoke('assistant:open-settings'),
});
