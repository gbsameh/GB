'use strict';

// Keeping the filter lists fresh.
//
// Two lists, two named sources:
//   https://easylist.to/easylist/easylist.txt       (ads)
//   https://easylist.to/easylist/easyprivacy.txt    (trackers)
//
// The app ships a copy of both, and a downloaded copy is only used when it
// arrives, parses as a filter list, and is bigger than a sane minimum. A failed
// download leaves the shipped copy in place, so shields never end up empty.
//
// This is the only new network traffic the app makes, and the README says so in
// both languages next to the other named sources.

const fs = require('fs');
const path = require('path');
const https = require('https');
const { app } = require('electron');

const SHIPPED_DIR = path.join(__dirname, '..', '..', 'assets', 'filters');
const LISTS = {
  ads: { file: 'easylist.txt', url: 'https://easylist.to/easylist/easylist.txt', label: 'EasyList' },
  trackers: { file: 'easyprivacy.txt', url: 'https://easylist.to/easylist/easyprivacy.txt', label: 'EasyPrivacy' },
};
const REFRESH_AFTER_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_BYTES = 12 * 1024 * 1024;
const MIN_BYTES = 50 * 1024;
const TIMEOUT_MS = 30000;

function storeDir() {
  const dir = path.join(app.getPath('userData'), 'filters');
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch (err) {
    /* the folder exists, or we cannot write: the shipped copy still works */
  }
  return dir;
}

function metaFile() {
  return path.join(storeDir(), 'meta.json');
}

function readMeta() {
  try {
    return JSON.parse(fs.readFileSync(metaFile(), 'utf8')) || {};
  } catch (err) {
    return {};
  }
}

function writeMeta(meta) {
  try {
    fs.writeFileSync(metaFile(), JSON.stringify(meta, null, 2));
  } catch (err) {
    /* not fatal */
  }
}

function usable(text) {
  if (typeof text !== 'string' || text.length < MIN_BYTES) return false;
  if (text.indexOf('[Adblock') === -1 && text.indexOf('! Title:') === -1) return false;
  return /\n\|\|/.test(text) || /\n##/.test(text);
}

// Where the engine should read this list from: a downloaded copy when it is
// valid, the shipped one otherwise.
function sourceFor(key) {
  const list = LISTS[key];
  if (!list) return null;
  const downloaded = path.join(storeDir(), list.file);
  try {
    const stat = fs.statSync(downloaded);
    if (stat.isFile() && stat.size >= MIN_BYTES) return { file: downloaded, kind: 'downloaded' };
  } catch (err) {
    /* fall through to the shipped copy */
  }
  return { file: path.join(SHIPPED_DIR, list.file), kind: 'shipped' };
}

function fetchText(url) {
  return new Promise((resolve, reject) => {
    const request = https.get(url, { headers: { 'user-agent': 'GB-browser filter update' } }, (response) => {
      if (response.statusCode && (response.statusCode < 200 || response.statusCode >= 300)) {
        response.resume();
        reject(new Error('HTTP ' + response.statusCode));
        return;
      }
      const chunks = [];
      let size = 0;
      response.on('data', (chunk) => {
        size += chunk.length;
        if (size > MAX_BYTES) {
          request.destroy(new Error('too large'));
          return;
        }
        chunks.push(chunk);
      });
      response.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
      response.on('error', reject);
    });
    request.on('error', reject);
    request.setTimeout(TIMEOUT_MS, () => request.destroy(new Error('timeout')));
  });
}

async function updateOne(key) {
  const list = LISTS[key];
  const text = await fetchText(list.url);
  if (!usable(text)) throw new Error('not a filter list');
  const target = path.join(storeDir(), list.file);
  const temporary = target + '.part';
  fs.writeFileSync(temporary, text);
  fs.renameSync(temporary, target);
  return { bytes: Buffer.byteLength(text) };
}

// Downloads both lists. Each one succeeds or fails on its own.
async function update() {
  const meta = readMeta();
  const result = { ok: true, lists: {} };
  for (const key of Object.keys(LISTS)) {
    try {
      const saved = await updateOne(key);
      meta[key] = { updatedAt: new Date().toISOString(), bytes: saved.bytes, source: LISTS[key].url };
      result.lists[key] = { ok: true, bytes: saved.bytes };
    } catch (err) {
      result.lists[key] = { ok: false, error: String((err && err.message) || err) };
      result.ok = false;
    }
  }
  writeMeta(meta);
  return result;
}

function status() {
  const meta = readMeta();
  const out = { lists: {}, checked: null };
  for (const key of Object.keys(LISTS)) {
    const source = sourceFor(key);
    let bytes = 0;
    try {
      bytes = fs.statSync(source.file).size;
    } catch (err) {
      bytes = 0;
    }
    out.lists[key] = {
      label: LISTS[key].label,
      kind: source.kind,
      bytes: bytes,
      updatedAt: (meta[key] && meta[key].updatedAt) || null,
      url: LISTS[key].url,
    };
  }
  const times = Object.values(meta)
    .map((entry) => (entry && entry.updatedAt ? Date.parse(entry.updatedAt) : 0))
    .filter((value) => value > 0);
  out.checked = times.length ? new Date(Math.max(...times)).toISOString() : null;
  return out;
}

function isStale() {
  const meta = readMeta();
  for (const key of Object.keys(LISTS)) {
    const entry = meta[key];
    if (!entry || !entry.updatedAt) return true;
    if (Date.now() - Date.parse(entry.updatedAt) > REFRESH_AFTER_MS) return true;
  }
  return false;
}

module.exports = { update, status, isStale, sourceFor, LISTS, storeDir };
