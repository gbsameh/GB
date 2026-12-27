'use strict';

// Extension errors, kept where the user can find them.
//
// An extension that fails inside itself used to fail silently: its throw went
// to a console nobody opens, and the load-time warnings ("Permission
// 'downloads' is unknown") went only to a terminal. Both are recorded here,
// per extension, and the extensions panel shows the last one with a way to see
// more. Nothing leaves the machine and nothing is uploaded.

const MAX_PER_EXTENSION = 20;

const entries = new Map();
// Two entries can land in the same millisecond, so order is kept by a counter
// rather than by the clock.
let seq = 0;

function keyFor(id, path) {
  if (id) return 'id:' + id;
  if (path) return 'path:' + path;
  return '';
}

function record(key, level, text) {
  const clean = String(text == null ? '' : text).replace(/\s+$/, '').slice(0, 400);
  if (!key || !clean) return null;
  const item = { at: new Date().toISOString(), level: String(level || 'error'), text: clean, seq: (seq += 1) };
  const list = entries.get(key) || [];
  list.push(item);
  while (list.length > MAX_PER_EXTENSION) list.shift();
  entries.set(key, list);
  return item;
}

// Load-time warnings are keyed by the folder and runtime errors by the id, so
// both keys are read and merged: an extension that failed to load and then ran
// anyway should show both.
function merged(id, path) {
  const keys = [keyFor(id, ''), keyFor('', path)].filter(Boolean);
  if (!keys.length) return [];
  if (keys.length === 1) return (entries.get(keys[0]) || []).slice();
  const all = [];
  for (const key of keys) for (const item of entries.get(key) || []) all.push(item);
  all.sort((a, b) => (a.seq || 0) - (b.seq || 0));
  return all;
}

function forExtension(id, path, limit) {
  const size = Number(limit) || 10;
  return merged(id, path).slice(-size);
}

function countFor(id, path) {
  return merged(id, path).length;
}

function lastFor(id, path) {
  const list = merged(id, path);
  return list.length ? list[list.length - 1] : null;
}

function clear(id, path) {
  for (const key of [keyFor(id, ''), keyFor('', path)]) if (key) entries.delete(key);
}

function clearAll() {
  entries.clear();
}

// "Warnings loading extension at /path/to/ext:\n  Permission 'downloads' is
// unknown.\n" -> the path and the lines that matter.
function parseLoadWarning(message) {
  const text = String(message || '');
  const head = /extension at (.+?):\s*$/m.exec(text);
  const path = head ? head[1].trim() : '';
  const lines = text
    .split('\n')
    .slice(1)
    .map((line) => line.trim())
    .filter(Boolean);
  return { path, lines };
}

// The extension id inside a chrome-extension://<id>/... URL.
function idFromUrl(url) {
  const match = /^chrome-extension:\/\/([a-p]{32})/i.exec(String(url || ''));
  return match ? match[1] : '';
}

function install() {
  const { app } = require('electron');

  // Load-time warnings from Chromium's extension loader. The path is in the
  // message, so it can be attributed to the extension it belongs to.
  process.on('warning', (warning) => {
    if (!warning || warning.name !== 'ExtensionLoadWarning') return;
    const parsed = parseLoadWarning(warning.message);
    if (!parsed.path) return;
    for (const line of parsed.lines) record(keyFor('', parsed.path), 'load', line);
  });

  // Runtime output from extension pages. Service workers have no webContents,
  // so this covers what Electron exposes: popups, options pages and anything
  // else the extension opens as a page.
  app.on('web-contents-created', (_event, contents) => {
    const note = (level, message) => {
      const id = idFromUrl(contents.getURL());
      if (!id) return;
      record(keyFor(id, ''), level, message);
    };
    try {
      contents.on('console-message', (...args) => {
        const first = args[1];
        if (first && typeof first === 'object') note(first.level || 'console', first.message || '');
        else note('console', args[2] || '');
      });
      contents.on('render-process-gone', (_e, details) => note('crash', 'the extension page stopped: ' + ((details && details.reason) || 'unknown')));
      contents.on('preload-error', (_e, _path, error) => note('error', 'preload failed: ' + ((error && error.message) || '')));
    } catch (err) {
      /* an older Electron without one of these events */
    }
  });
}

module.exports = { record, forExtension, countFor, lastFor, clear, clearAll, parseLoadWarning, idFromUrl, install, keyFor };
