'use strict';

// Test harness: a tiny electron stand-in and plain assertions.
// No display, no network, no Electron binary: these checks run in plain node.

const Module = require('module');
const fs = require('fs');
const os = require('os');
const path = require('path');

function tempDir(label) {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'gb-test-' + label + '-'));
}

function electronStub(userData) {
  const noop = () => {};
  class BrowserWindow {
    constructor(options) {
      this.options = options || {};
      this.webContents = { id: 1, send: noop, on: noop, isDestroyed: () => false };
      this.isDestroyed = () => false;
      this.loadFile = noop;
      this.loadURL = noop;
      this.once = noop;
      this.on = noop;
      this.show = noop;
      this.hide = noop;
      this.focus = noop;
      this.restore = noop;
      this.destroy = noop;
      this.close = noop;
      this.setAlwaysOnTop = noop;
      this.setPosition = noop;
      this.setSize = noop;
      this.isMinimized = () => false;
    }
    static getAllWindows() {
      return [];
    }
    static fromWebContents() {
      return null;
    }
    static getFocusedWindow() {
      return null;
    }
  }
  return {
    app: {
      getPath: () => userData,
      getName: () => 'GB',
      getVersion: () => '0.0.0-test',
      getAppPath: () => path.join(__dirname, '..', '..'),
      isPackaged: false,
      setName: noop,
      setAppUserModelId: noop,
      setPath: noop,
      on: noop,
      once: noop,
      quit: noop,
      whenReady: () => Promise.resolve(),
      requestSingleInstanceLock: () => true,
      commandLine: { appendSwitch: noop, appendArgument: noop },
      dock: { hide: noop },
    },
    ipcMain: { handle: noop, on: noop, removeHandler: noop },
    Notification: Object.assign(
      function Notification(options) {
        Notification.created.push(options || {});
        this.on = noop;
        this.show = noop;
        this.close = noop;
      },
      { created: [], isSupported: () => true }
    ),
    BrowserWindow,
    Menu: { buildFromTemplate: () => ({}), setApplicationMenu: noop, getApplicationMenu: () => null, popup: noop },
    MenuItem: function MenuItem() {},
    dialog: { showOpenDialog: () => Promise.resolve({ canceled: true, filePaths: [] }), showSaveDialog: () => Promise.resolve({ canceled: true }) },
    shell: { openExternal: () => Promise.resolve(), openPath: () => Promise.resolve(''), showItemInFolder: noop },
    session: {
      defaultSession: {
        webRequest: { onBeforeRequest: noop },
        setPermissionRequestHandler: noop,
        setPermissionCheckHandler: noop,
        cookies: { get: () => Promise.resolve([]) },
        // A tiny extension registry, so the extension checks can load, list and
        // remove without a browser.
        _extensions: new Map(),
        loadExtension(dir) {
          const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
          const extension = { id: 'ext-' + Math.random().toString(36).slice(2, 10), path: dir, name: manifest.name, manifest };
          this._extensions.set(dir, extension);
          return extension;
        },
        getAllExtensions() {
          return Array.from(this._extensions.values());
        },
        removeExtension(id) {
          for (const [dir, extension] of this._extensions) {
            if (extension.id === id) this._extensions.delete(dir);
          }
        },
      },
    },
    clipboard: { writeText: noop, readText: () => '', writeImage: noop },
    nativeTheme: { shouldUseDarkColors: true, on: noop, themeSource: 'dark' },
    screen: { getPrimaryDisplay: () => ({ workAreaSize: { width: 1440, height: 900 } }), getCursorScreenPoint: () => ({ x: 0, y: 0 }), getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 1440, height: 900 } }) },
    globalShortcut: { register: noop, unregisterAll: noop },
    Tray: function Tray() { this.setToolTip = noop; this.setContextMenu = noop; this.on = noop; },
    nativeImage: { createFromPath: () => ({ isEmpty: () => true }) },
  };
}

function installElectronStub(userData) {
  const stub = electronStub(userData);
  const original = Module._load;
  Module._load = function load(request) {
    if (request === 'electron') return stub;
    return original.apply(this, arguments);
  };
  return function restore() {
    Module._load = original;
  };
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function assertEqual(actual, expected, message) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error((message || 'values differ') + ': expected ' + e + ', got ' + a);
}

module.exports = { tempDir, installElectronStub, assert, assertEqual };
