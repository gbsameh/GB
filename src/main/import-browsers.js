'use strict';

// Importing from another browser: bookmarks, history, and passwords.
//
// Rules this file keeps:
//   - another browser's files are only ever read. The databases are copied to a
//     temporary folder first and the copy is opened, so a browser holding a lock
//     on its History file cannot make the import fail and nothing of ours is
//     written anywhere near the other browser's profile;
//   - nothing is imported until the user presses the button: discovery only
//     counts what is there;
//   - passwords are not faked. Chrome-family passwords are sealed with a key
//     that itself is sealed by Windows DPAPI, which needs a native call this app
//     does not have, so the page offers the CSV export route instead and says so
//     plainly.
//
// Chrome, Edge and Brave share the same profile layout: User Data/<Profile>/
// with Bookmarks (JSON), History (SQLite) and Login Data (SQLite).

const fs = require('fs');
const os = require('os');
const path = require('path');

const store = require('./store');

const CHROME_EPOCH_OFFSET_MS = 11644473600000; // 1601-01-01 to 1970-01-01
const MAX_HISTORY = 5000;
const MAX_BOOKMARKS = 20000;
const MAX_CSV_BYTES = 20 * 1024 * 1024;

function candidateRoots() {
  const local = process.env['LOCALAPPDATA'] || '';
  const home = os.homedir();
  const list = [];
  if (process.platform === 'win32') {
    if (local) {
      list.push({ id: 'chrome', name: 'Google Chrome', root: path.join(local, 'Google', 'Chrome', 'User Data') });
      list.push({ id: 'edge', name: 'Microsoft Edge', root: path.join(local, 'Microsoft', 'Edge', 'User Data') });
      list.push({ id: 'brave', name: 'Brave', root: path.join(local, 'BraveSoftware', 'Brave-Browser', 'User Data') });
      list.push({ id: 'chromium', name: 'Chromium', root: path.join(local, 'Chromium', 'User Data') });
    }
  } else if (process.platform === 'darwin') {
    const support = path.join(home, 'Library', 'Application Support');
    list.push({ id: 'chrome', name: 'Google Chrome', root: path.join(support, 'Google', 'Chrome') });
    list.push({ id: 'edge', name: 'Microsoft Edge', root: path.join(support, 'Microsoft Edge') });
    list.push({ id: 'brave', name: 'Brave', root: path.join(support, 'BraveSoftware', 'Brave-Browser') });
  } else {
    const config = process.env.XDG_CONFIG_HOME || path.join(home, '.config');
    list.push({ id: 'chrome', name: 'Google Chrome', root: path.join(config, 'google-chrome') });
    list.push({ id: 'edge', name: 'Microsoft Edge', root: path.join(config, 'microsoft-edge') });
    list.push({ id: 'brave', name: 'Brave', root: path.join(config, 'BraveSoftware', 'Brave-Browser') });
    list.push({ id: 'chromium', name: 'Chromium', root: path.join(config, 'chromium') });
  }
  return list;
}

function exists(target) {
  try {
    return fs.existsSync(target);
  } catch (err) {
    return false;
  }
}

function profileDirs(root) {
  let entries = [];
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch (err) {
    return [];
  }
  return entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .filter((name) => name === 'Default' || /^Profile \d+$/.test(name))
    .sort((a, b) => (a === 'Default' ? -1 : b === 'Default' ? 1 : a.localeCompare(b)));
}

function profileName(profileDir, dirName) {
  try {
    const prefs = JSON.parse(fs.readFileSync(path.join(profileDir, 'Preferences'), 'utf8'));
    const name = prefs && prefs.profile && prefs.profile.name;
    if (typeof name === 'string' && name.trim()) return name.trim().slice(0, 80);
  } catch (err) {
    /* no Preferences, or not JSON: the folder name is the name */
  }
  return dirName === 'Default' ? 'Default' : dirName;
}

// Chrome's bookmark file is one JSON tree per root. GB has one level of
// folders, so a folder at the top of the tree becomes a GB folder and anything
// deeper is folded into it.
function parseBookmarkFile(file) {
  const result = { folders: [], urls: [] };
  let data;
  try {
    data = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    return result;
  }
  const roots = (data && data.roots) || {};
  const walk = (node, folderName) => {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'url' && typeof node.url === 'string') {
      result.urls.push({ url: node.url, title: String(node.name || '').slice(0, 300), folder: folderName });
      return;
    }
    const children = Array.isArray(node.children) ? node.children : [];
    const name = String(node.name || folderName || '').slice(0, 80);
    for (const child of children) walk(child, name);
  };
  for (const key of ['bookmark_bar', 'other', 'synced']) {
    const root = roots[key];
    if (!root) continue;
    const rootName = key === 'bookmark_bar' ? 'Bookmarks bar' : key === 'other' ? 'Other bookmarks' : 'Mobile bookmarks';
    const children = Array.isArray(root.children) ? root.children : [];
    for (const child of children) {
      if (child && child.type === 'folder') {
        const folderLabel = String(child.name || rootName).slice(0, 80);
        if (!result.folders.includes(folderLabel)) result.folders.push(folderLabel);
        walk(child, folderLabel);
      } else if (child && child.type === 'url') {
        walk(child, rootName);
      }
    }
  }
  return result;
}

// A copy in a temporary folder, so the browser's own lock cannot stop the read
// and its files are never opened in place.
function copyForReading(file, tempDir) {
  const target = path.join(tempDir, path.basename(file) + '-' + Date.now().toString(36) + path.extname(file));
  fs.copyFileSync(file, target);
  for (const suffix of ['-wal', '-shm']) {
    if (exists(file + suffix)) {
      try {
        fs.copyFileSync(file + suffix, target + suffix);
      } catch (err) {
        /* the journal is optional */
      }
    }
  }
  return target;
}

function withDatabase(file, tempDir, fn) {
  let sqlite;
  try {
    sqlite = require('node:sqlite');
  } catch (err) {
    return { ok: false, error: 'no-sqlite' };
  }
  const copy = copyForReading(file, tempDir);
  let db = null;
  try {
    db = new sqlite.DatabaseSync(copy, { readOnly: true });
    return fn(db);
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  } finally {
    try {
      if (db) db.close();
    } catch (err) {
      /* already closed */
    }
    try {
      fs.rmSync(copy, { force: true });
      fs.rmSync(copy + '-wal', { force: true });
      fs.rmSync(copy + '-shm', { force: true });
    } catch (err) {
      /* the temp folder is cleaned as a whole */
    }
  }
}

function chromeTimeToMs(value) {
  const micros = Number(value) || 0;
  if (!micros) return 0;
  const ms = Math.round(micros / 1000) - CHROME_EPOCH_OFFSET_MS;
  return ms > 0 ? ms : 0;
}

function readHistory(file, tempDir, limit) {
  const answer = withDatabase(file, tempDir, (db) => {
    const statement = db.prepare(
      // Chrome's timestamps are 64-bit microseconds and do not fit a JavaScript
      // number, so they come back as text and are converted here.
      "SELECT url, title, CAST(visit_count AS TEXT) AS visits, CAST(last_visit_time AS TEXT) AS at " +
        "FROM urls WHERE url LIKE 'http%' ORDER BY last_visit_time DESC LIMIT ?"
    );
    return statement.all(Math.min(MAX_HISTORY, limit || MAX_HISTORY));
  });
  if (!answer || answer.ok === false) return { ok: false, error: (answer && answer.error) || 'read-failed', items: [], count: 0 };
  const items = (answer || [])
    .map((row) => ({
      url: String(row.url || ''),
      title: String(row.title || '').slice(0, 300),
      at: chromeTimeToMs(row.at),
      visits: Number(row.visits) || 1,
    }))
    .filter((item) => /^https?:/i.test(item.url));
  return { ok: true, items, count: items.length };
}

function countLogins(file, tempDir) {
  const answer = withDatabase(file, tempDir, (db) => {
    const row = db.prepare('SELECT COUNT(*) AS total FROM logins').get();
    return row ? Number(row.total) || 0 : 0;
  });
  if (typeof answer === 'number') return answer;
  return 0;
}

// Counts only: this is what the page shows before anything is imported.
function discover() {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gb-import-'));
  const browsers = [];
  try {
    for (const candidate of candidateRoots()) {
      if (!exists(candidate.root)) continue;
      const profiles = [];
      for (const dirName of profileDirs(candidate.root)) {
        const dir = path.join(candidate.root, dirName);
        const bookmarkFile = path.join(dir, 'Bookmarks');
        const historyFile = path.join(dir, 'History');
        const loginFile = path.join(dir, 'Login Data');
        const bookmarks = exists(bookmarkFile) ? parseBookmarkFile(bookmarkFile) : { folders: [], urls: [] };
        const history = exists(historyFile) ? readHistory(historyFile, tempDir, 1) : { ok: false, count: 0, items: [] };
        // readHistory with limit 1 still counts nothing useful; count separately
        let historyCount = 0;
        if (exists(historyFile)) {
          const counted = withDatabase(historyFile, tempDir, (db) => {
            const row = db.prepare("SELECT COUNT(*) AS total FROM urls WHERE url LIKE 'http%'").get();
            return row ? Number(row.total) || 0 : 0;
          });
          historyCount = typeof counted === 'number' ? counted : 0;
        }
        const passwordCount = exists(loginFile) ? countLogins(loginFile, tempDir) : 0;
        if (!bookmarks.urls.length && !historyCount && !passwordCount) continue;
        profiles.push({
          id: candidate.id + ':' + dirName,
          dirName,
          name: profileName(dir, dirName),
          path: dir,
          bookmarks: bookmarks.urls.length,
          bookmarkFolders: bookmarks.folders.length,
          history: historyCount,
          passwords: passwordCount,
        });
      }
      if (profiles.length) {
        browsers.push({ id: candidate.id, name: candidate.name, root: candidate.root, profiles });
      }
    }
  } finally {
    try {
      fs.rmSync(tempDir, { recursive: true, force: true });
    } catch (err) {
      /* best effort */
    }
  }
  return { ok: true, browsers, passwordImport: 'csv' };
}

function findProfile(profileId) {
  const [browserId, dirName] = String(profileId || '').split(':');
  const candidate = candidateRoots().find((item) => item.id === browserId);
  if (!candidate || !dirName) return null;
  const dir = path.join(candidate.root, dirName);
  if (!exists(dir)) return null;
  return { browser: candidate, dir, dirName };
}

// The real import. `options` is { profileId, bookmarks, history }.
function runImport(options) {
  const target = findProfile(options && options.profileId);
  if (!target) return { ok: false, error: 'profile-missing' };
  const result = {
    ok: true,
    bookmarks: { added: 0, skipped: 0, folders: 0 },
    history: { added: 0, skipped: 0 },
  };

  if (options.bookmarks) {
    const parsed = parseBookmarkFile(path.join(target.dir, 'Bookmarks'));
    const folderIds = new Map();
    for (const name of parsed.folders) {
      const created = store.addFolder(name);
      if (created.ok) {
        folderIds.set(name, created.folder.id);
        result.bookmarks.folders += 1;
      }
    }
    let count = 0;
    for (const item of parsed.urls.slice(0, MAX_BOOKMARKS)) {
      if (!/^https?:|^file:/i.test(item.url)) continue;
      const existing = store.findBookmark(item.url);
      if (existing) {
        result.bookmarks.skipped += 1;
        continue;
      }
      const folderId = folderIds.get(item.folder);
      const added = store.addBookmark({ url: item.url, title: item.title || item.url, folderId });
      if (added.ok) result.bookmarks.added += 1;
      else result.bookmarks.skipped += 1;
      count += 1;
    }
  }

  if (options.history) {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gb-import-'));
    try {
      const history = readHistory(path.join(target.dir, 'History'), tempDir, MAX_HISTORY);
      if (!history.ok) {
        result.history.error = history.error || 'read-failed';
      } else {
        const added = store.historyAddMany(history.items);
        result.history.added = added.added;
        result.history.skipped = history.items.length - added.added;
      }
    } finally {
      try {
        fs.rmSync(tempDir, { recursive: true, force: true });
      } catch (err) {
        /* best effort */
      }
    }
  }

  return result;
}

/* ---------- passwords, by CSV ----------
 * Chrome and Edge can export their own passwords to a CSV from their settings
 * page. That file is the only route this app can honour: the browsers' own
 * databases are sealed with a key this app cannot open without a native step.
 */

function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          quoted = false;
        }
      } else {
        field += ch;
      }
      continue;
    }
    if (ch === '"') {
      quoted = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch !== '\r') {
      field += ch;
    }
  }
  if (field.length || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

function importPasswordsCsv(filePath, vault) {
  let stat;
  try {
    stat = fs.statSync(filePath);
  } catch (err) {
    return { ok: false, error: 'missing' };
  }
  if (stat.size > MAX_CSV_BYTES) return { ok: false, error: 'too-big' };
  let text = '';
  try {
    text = fs.readFileSync(filePath, 'utf8');
  } catch (err) {
    return { ok: false, error: 'read-failed' };
  }
  const rows = parseCsv(text.replace(/^\uFEFF/, ''));
  if (!rows.length) return { ok: false, error: 'empty' };
  const header = rows[0].map((cell) => cell.trim().toLowerCase());
  const urlIndex = header.indexOf('url');
  const userIndex = header.indexOf('username');
  const passIndex = header.indexOf('password');
  const nameIndex = header.indexOf('name');
  if (urlIndex < 0 || userIndex < 0 || passIndex < 0) return { ok: false, error: 'bad-format' };

  const result = { ok: true, added: 0, updated: 0, skipped: 0, failed: 0, rows: 0 };
  for (const row of rows.slice(1)) {
    if (!row.length || row.every((cell) => !cell.trim())) continue;
    result.rows += 1;
    const url = String(row[urlIndex] || '').trim();
    const username = String(row[userIndex] || '').trim();
    const password = String(row[passIndex] || '');
    if (!url || !password) {
      result.skipped += 1;
      continue;
    }
    const saved = vault.save({ url, username, password, title: nameIndex >= 0 ? row[nameIndex] : '' });
    if (saved.ok) {
      if (saved.updated) result.updated += 1;
      else result.added += 1;
    } else if (saved.error === 'unavailable') {
      return { ok: false, error: 'vault-unavailable', reason: saved.reason || '' };
    } else {
      result.failed += 1;
    }
  }
  return result;
}

module.exports = { discover, runImport, importPasswordsCsv, parseCsv, candidateRoots, MAX_HISTORY };
