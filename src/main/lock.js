'use strict';

// App lock: a screen lock in front of the browser, off until the user turns it
// on and sets a password themselves.
//
// What it is: a salted, slow hash of the password (scrypt) and a lock screen
// that covers every GB window. What it is not: profile encryption. The browsing
// profile on disk is not encrypted by this, and the UI says so in both
// languages. Losing the password is recoverable by deleting the lock file, and
// the same screen says that too.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { app } = require('electron');

const KEY_LEN = 64;
const SCRYPT = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const DEFAULT_IDLE_MINUTES = 5;
const MAX_DELAY_MS = 5 * 60 * 1000;

let failures = 0;
let locked = false;
let lastUnlockAt = 0;

function file() {
  return path.join(app.getPath('userData'), 'lock.json');
}

function read() {
  try {
    const data = JSON.parse(fs.readFileSync(file(), 'utf8'));
    if (!data || typeof data.hash !== 'string' || typeof data.salt !== 'string') return null;
    return data;
  } catch (err) {
    return null;
  }
}

function write(data) {
  fs.writeFileSync(file(), JSON.stringify(data, null, 2), { mode: 0o600 });
}

function hash(password, salt) {
  return crypto.scryptSync(String(password), Buffer.from(salt, 'base64'), KEY_LEN, SCRYPT).toString('base64');
}

function status() {
  const data = read();
  return {
    enabled: !!(data && data.enabled !== false),
    hasPassword: !!(data && data.hash),
    idleMinutes: data && Number.isFinite(data.idleMinutes) ? data.idleMinutes : DEFAULT_IDLE_MINUTES,
    locked: locked,
    failures: failures,
    delayMs: delayFor(failures),
  };
}

// A growing delay after repeated wrong passwords: 0, 0, 2s, 5s, 15s, 30s, 60s,
// then 60s more each time, capped at five minutes. It resets on success.
function delayFor(count) {
  if (count < 3) return 0;
  const steps = [0, 0, 2000, 5000, 15000, 30000, 60000];
  if (count < steps.length) return steps[count];
  return Math.min(MAX_DELAY_MS, 60000 * (count - steps.length + 2));
}

function setPassword(password, idleMinutes) {
  const value = String(password || '');
  if (value.length < 6) return { ok: false, error: 'too-short' };
  const salt = crypto.randomBytes(16).toString('base64');
  const minutes = Number(idleMinutes);
  write({
    version: 1,
    enabled: true,
    salt: salt,
    hash: hash(value, salt),
    kdf: 'scrypt',
    params: SCRYPT,
    idleMinutes: Number.isFinite(minutes) && minutes >= 0 ? minutes : DEFAULT_IDLE_MINUTES,
    updatedAt: new Date().toISOString(),
  });
  failures = 0;
  return { ok: true, status: status() };
}

function setIdle(minutes) {
  const data = read();
  if (!data) return { ok: false, error: 'not-enabled' };
  const value = Number(minutes);
  if (!Number.isFinite(value) || value < 0) return { ok: false, error: 'bad-value' };
  data.idleMinutes = value;
  write(data);
  return { ok: true, status: status() };
}

function disable(password) {
  const data = read();
  if (!data) return { ok: true, status: status() };
  const check = verify(password);
  if (!check.ok) return { ok: false, error: 'wrong-password', retryInMs: check.retryInMs };
  try {
    fs.unlinkSync(file());
  } catch (err) {
    /* already gone */
  }
  locked = false;
  failures = 0;
  return { ok: true, status: status() };
}

function verify(password) {
  const data = read();
  if (!data) return { ok: true };
  const wait = delayFor(failures);
  const since = Date.now() - lastUnlockAt;
  if (wait && since < wait) return { ok: false, error: 'too-many', retryInMs: wait - since };
  let candidate = '';
  try {
    candidate = hash(password, data.salt);
  } catch (err) {
    candidate = '';
  }
  const expected = Buffer.from(data.hash, 'base64');
  const actual = Buffer.from(candidate, 'base64');
  const same = expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
  if (!same) {
    failures += 1;
    return { ok: false, error: 'wrong-password', retryInMs: delayFor(failures) };
  }
  failures = 0;
  locked = false;
  lastUnlockAt = Date.now();
  return { ok: true, status: status() };
}

function lock() {
  const data = read();
  if (!data) return { ok: false, error: 'not-enabled' };
  locked = true;
  return { ok: true, status: status() };
}

function isEnabled() {
  const data = read();
  return !!(data && data.enabled !== false && data.hash);
}

module.exports = {
  status,
  setPassword,
  setIdle,
  disable,
  verify,
  lock,
  isEnabled,
  file,
  DEFAULT_IDLE_MINUTES,
};
