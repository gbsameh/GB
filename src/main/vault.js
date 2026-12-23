'use strict';

// Saved logins, encrypted with the OS keychain through Electron safeStorage.
//
// The rule that matters: if the operating system cannot encrypt, GB refuses to
// store anything. There is no plaintext fallback, no "encrypted" file that is
// really base64, and no password in a log line.

const { app, safeStorage } = require('electron');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const MAX_ENTRIES = 500;

let cache = null;
let filePath = '';

function backend() {
  try {
    return typeof safeStorage.getSelectedStorageBackend === 'function'
      ? String(safeStorage.getSelectedStorageBackend() || '')
      : '';
  } catch (err) {
    return '';
  }
}

// Electron 45 deprecates the synchronous check; the async one is primed once
// at startup and cached here so the rest of the module can stay synchronous.
let primed = null;

async function prime() {
  try {
    if (safeStorage && typeof safeStorage.isAsyncEncryptionAvailable === 'function') {
      primed = await safeStorage.isAsyncEncryptionAvailable();
      if (process.platform === 'linux' && backend() === 'basic_text') primed = false;
    }
  } catch (err) {
    primed = null;
  }
  return primed;
}

function available() {
  try {
    if (primed === false) return false;
    if (primed === true) return true;
    if (!safeStorage || !safeStorage.isEncryptionAvailable()) return false;
    // On Linux, Electron falls back to a "basic_text" backend that is not
    // encryption at all. Treating that as safe would be a plaintext store with
    // a friendly name, so it counts as unavailable.
    if (process.platform === 'linux' && backend() === 'basic_text') return false;
    return true;
  } catch (err) {
    return false;
  }
}

// Why it is unavailable, in a form the UI can translate.
function reason() {
  if (available()) return '';
  if (process.platform === 'linux') return 'linux-keyring';
  return 'os-unavailable';
}

function vaultFile() {
  if (filePath) return filePath;
  try {
    filePath = path.join(app.getPath('userData'), 'vault.bin');
  } catch (err) {
    filePath = path.join(app.getPath('home'), '.gb-vault.bin');
  }
  return filePath;
}

function emptyVault() {
  return { version: 1, entries: [], nextId: 1 };
}

function read() {
  if (cache) return cache;
  if (!available()) {
    cache = emptyVault();
    return cache;
  }
  try {
    const buffer = fs.readFileSync(vaultFile());
    const text = safeStorage.decryptString(buffer);
    const parsed = JSON.parse(text);
    if (!parsed || !Array.isArray(parsed.entries)) throw new Error('shape');
    cache = {
      version: 1,
      entries: parsed.entries.filter((item) => item && typeof item.origin === 'string'),
      nextId: Number(parsed.nextId) > 0 ? Math.floor(parsed.nextId) : parsed.entries.length + 1,
    };
  } catch (err) {
    if (err && err.code !== 'ENOENT') {
      // Unreadable or written by another OS account: keep it, start empty.
      try {
        fs.renameSync(vaultFile(), vaultFile() + '.unreadable-' + Date.now());
      } catch (renameErr) {
        /* leave it where it is */
      }
    }
    cache = emptyVault();
  }
  return cache;
}

function write() {
  if (!available()) return { ok: false, error: 'unavailable', reason: reason() };
  const data = read();
  try {
    const encrypted = safeStorage.encryptString(JSON.stringify(data));
    const temp = vaultFile() + '.tmp';
    fs.mkdirSync(path.dirname(vaultFile()), { recursive: true });
    fs.writeFileSync(temp, encrypted);
    fs.renameSync(temp, vaultFile());
    return { ok: true };
  } catch (err) {
    return { ok: false, error: 'write-failed' };
  }
}

function originOf(url) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return '';
    return parsed.origin;
  } catch (err) {
    return '';
  }
}

function status() {
  const data = available() ? read() : emptyVault();
  return {
    available: available(),
    reason: reason(),
    count: data.entries.length,
    file: vaultFile(),
  };
}

function list() {
  if (!available()) return [];
  return read().entries.map((item) => ({
    id: item.id,
    origin: item.origin,
    username: item.username,
    updatedAt: item.updatedAt || 0,
  }));
}

// The password itself only leaves this module for the settings view and for a
// same-origin autofill.
function reveal(entryId) {
  if (!available()) return null;
  const entry = read().entries.find((item) => item.id === entryId);
  if (!entry) return null;
  return { id: entry.id, origin: entry.origin, username: entry.username, password: entry.password };
}

function match(origin) {
  if (!available() || !origin) return null;
  return read().entries.find((item) => item.origin === origin) || null;
}

function save(input) {
  if (!available()) return { ok: false, error: 'unavailable', reason: reason() };
  const origin = originOf(input && input.url ? input.url : input && input.origin);
  const username = String((input && input.username) || '').slice(0, 320);
  const password = String((input && input.password) || '');
  if (!origin || !password) return { ok: false, error: 'incomplete' };

  const data = read();
  const existing = data.entries.find((item) => item.origin === origin && item.username === username);
  if (existing) {
    existing.password = password;
    existing.updatedAt = Date.now();
  } else {
    if (data.entries.length >= MAX_ENTRIES) return { ok: false, error: 'full' };
    data.entries.push({
      id: 'p' + Date.now().toString(36) + '-' + data.nextId++,
      origin,
      username,
      password,
      updatedAt: Date.now(),
    });
  }
  const result = write();
  return result.ok ? { ok: true, origin, username } : result;
}

function remove(entryId) {
  if (!available()) return { ok: false, error: 'unavailable' };
  const data = read();
  const before = data.entries.length;
  data.entries = data.entries.filter((item) => item.id !== entryId);
  if (data.entries.length === before) return { ok: false, error: 'missing' };
  return write();
}

function update(entryId, patch) {
  if (!available()) return { ok: false, error: 'unavailable', reason: reason() };
  const data = read();
  const entry = data.entries.find((item) => item.id === entryId);
  if (!entry) return { ok: false, error: 'missing' };
  if (patch && typeof patch.username === 'string') entry.username = patch.username.slice(0, 320);
  if (patch && typeof patch.password === 'string' && patch.password) entry.password = patch.password;
  entry.updatedAt = Date.now();
  return write();
}

function generate(length) {
  const size = Math.max(12, Math.min(64, Number(length) || 20));
  const alphabet = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789!@#$%^&*-_=+?';
  const bytes = crypto.randomBytes(size * 2);
  let out = '';
  for (let i = 0; out.length < size && i < bytes.length; i += 1) {
    const value = bytes[i];
    if (value >= 256 - (256 % alphabet.length)) continue;
    out += alphabet[value % alphabet.length];
  }
  // Guarantee one of each class so a site's policy accepts it.
  return out.slice(0, size - 3) + 'aA7' + (out.match(/[!@#$%^&*\-_=+?]/) ? '' : '!');
}

module.exports = {
  prime,
  available,
  reason,
  status,
  list,
  reveal,
  match,
  save,
  remove,
  update,
  generate,
  originOf,
};
