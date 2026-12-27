'use strict';

// The chrome.downloads an extension page gets. Electron starts extension pages
// with a partial chrome object and no downloads namespace, so this preload
// exposes a bridge to the main process and then installs a real
// chrome.downloads in the page itself.
//
// The page's own scripts run in the same document, so the install happens
// before they do: a popup that calls chrome.downloads.download() on load finds
// it there.

const { ipcRenderer, contextBridge, webFrame } = require('electron');

contextBridge.exposeInMainWorld('__gbDownloads', {
  call: (method, args) => ipcRenderer.invoke('ext-downloads:call', { method, args: args || [] }),
  listen: (handler) => {
    ipcRenderer.on('ext-downloads:event', (_event, payload) => {
      try {
        handler(payload);
      } catch (err) {
        console.error('[gb-downloads] a listener failed:', err && err.message);
      }
    });
  },
});

const INSTALL = `(() => {
  if (!window.chrome) window.chrome = {};
  const bridge = window.__gbDownloads;
  if (!bridge || chrome.downloads) return;

  const makeEvent = () => {
    const listeners = new Set();
    return {
      addListener: (fn) => { if (typeof fn === 'function') listeners.add(fn); },
      removeListener: (fn) => listeners.delete(fn),
      hasListener: (fn) => listeners.has(fn),
      _fire: (payload) => {
        for (const fn of Array.from(listeners)) {
          try { fn(payload); } catch (err) { console.error('[gb-downloads] listener failed', err); }
        }
      },
    };
  };

  const onCreated = makeEvent();
  const onChanged = makeEvent();
  const onErased = makeEvent();
  // Kept so an extension can register without throwing; it never fires, because
  // GB decides the file name itself.
  const onDeterminingFilename = makeEvent();

  bridge.listen((payload) => {
    if (!payload) return;
    if (payload.event === 'created') onCreated._fire(payload.item);
    else if (payload.event === 'changed') onChanged._fire(payload.delta);
    else if (payload.event === 'erased') onErased._fire(payload.id);
  });

  const run = (method, args, callback, done) => {
    const promise = bridge.call(method, args).then(
      (result) => {
        if (result && result.ok) {
          if (callback) callback(result.value);
          return result.value;
        }
        const message = (result && result.error) || 'the download call failed';
        if (window.chrome.runtime) chrome.runtime.lastError = { message };
        if (callback) callback(undefined);
        throw new Error(message);
      },
      (err) => {
        if (callback) callback(undefined);
        throw err;
      },
    );
    return done ? undefined : promise;
  };

  chrome.downloads = {
    download: (options, callback) => run('download', [options], callback),
    search: (query, callback) => run('search', [query || {}], callback),
    cancel: (id, callback) => run('cancel', [id], callback),
    pause: (id, callback) => run('pause', [id], callback),
    resume: (id, callback) => run('resume', [id], callback),
    erase: (query, callback) => run('erase', [query || {}], callback),
    removeFile: (id, callback) => run('removeFile', [id], callback),
    show: (id, callback) => run('show', [id], callback),
    showDefaultFolder: () => { chrome.downloads.show(0); },
    open: (id, callback) => run('open', [id], callback),
    getFileIcon: (id, options, callback) => run('getFileIcon', [id, options || {}], callback),
    onCreated,
    onChanged,
    onErased,
    onDeterminingFilename,
  };
})();`;

function install() {
  try {
    const result = webFrame.executeJavaScript(INSTALL);
    if (result && typeof result.catch === 'function') {
      result.catch((err) => console.error('[gb-downloads] could not install chrome.downloads:', err && err.message));
    }
  } catch (err) {
    console.error('[gb-downloads] could not install chrome.downloads:', err && err.message);
  }
}

install();
