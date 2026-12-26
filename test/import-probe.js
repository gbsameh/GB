'use strict';

// Runs inside Electron (main process) to exercise the browser import against a
// fake Chrome profile built on the spot:
//
//   xvfb-run -a ./node_modules/electron/dist/electron test/import-probe.js --no-sandbox

const { app } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'gb-import-probe-'));
const XDG = path.join(ROOT, 'config');
const PROFILE = path.join(XDG, 'google-chrome', 'Default');

function buildProfile() {
  fs.mkdirSync(PROFILE, { recursive: true });
  fs.writeFileSync(
    path.join(PROFILE, 'Preferences'),
    JSON.stringify({ profile: { name: 'Sameh (work)' } })
  );
  fs.writeFileSync(
    path.join(PROFILE, 'Bookmarks'),
    JSON.stringify({
      version: 1,
      roots: {
        bookmark_bar: {
          name: 'Bookmarks bar',
          children: [
            { type: 'url', name: 'Example', url: 'https://example.com/' },
            {
              type: 'folder',
              name: 'Dev',
              children: [
                { type: 'url', name: 'MDN', url: 'https://developer.mozilla.org/' },
                {
                  type: 'folder',
                  name: 'Nested',
                  children: [{ type: 'url', name: 'GitHub', url: 'https://github.com/' }],
                },
              ],
            },
          ],
        },
        other: {
          name: 'Other bookmarks',
          children: [{ type: 'url', name: 'News', url: 'https://news.ycombinator.com/' }],
        },
      },
    })
  );

  const sqlite = require('node:sqlite');
  const db = new sqlite.DatabaseSync(path.join(PROFILE, 'History'));
  db.exec('CREATE TABLE urls (id INTEGER PRIMARY KEY, url TEXT, title TEXT, visit_count INTEGER, last_visit_time INTEGER)');
  const insert = db.prepare('INSERT INTO urls (url, title, visit_count, last_visit_time) VALUES (?, ?, ?, ?)');
  // Chrome's clock: microseconds since 1601-01-01.
  const nowMicros = (Date.now() + 11644473600000) * 1000;
  insert.run('https://example.com/', 'Example Domain', 4, nowMicros);
  insert.run('https://developer.mozilla.org/en-US/', 'MDN', 2, nowMicros - 5000000);
  insert.run('https://github.com/gbsameh/GB', 'GB', 1, nowMicros - 9000000);
  insert.run('chrome://settings/', 'Settings', 1, nowMicros - 1000); // must be skipped
  db.close();

  const logins = new sqlite.DatabaseSync(path.join(PROFILE, 'Login Data'));
  logins.exec('CREATE TABLE logins (origin_url TEXT, username_value TEXT, password_value BLOB)');
  logins.prepare('INSERT INTO logins VALUES (?, ?, ?)').run('https://example.com', 'sameh', Buffer.from('v10-not-readable'));
  logins.close();
}

function log(...args) {
  console.log(...args);
}

app.whenReady().then(async () => {
  try {
    buildProfile();
    process.env.XDG_CONFIG_HOME = XDG;
    app.setPath('userData', path.join(ROOT, 'userData'));
    app.setPath('sessionData', path.join(ROOT, 'userData'));

    const store = require('../src/main/store');
    const importer = require('../src/main/import-browsers');

    const found = importer.discover();
    log('DISCOVER', JSON.stringify(found.browsers.map((b) => ({
      id: b.id,
      profiles: b.profiles.map((p) => ({ id: p.id, name: p.name, bookmarks: p.bookmarks, history: p.history, passwords: p.passwords })),
    }))));

    const profile = found.browsers[0] && found.browsers[0].profiles[0];
    if (!profile) throw new Error('no profile discovered');

    // a bookmark that is already in GB must be skipped, not duplicated
    store.addBookmark({ url: 'https://news.ycombinator.com/', title: 'Already here' });

    const result = importer.runImport({ profileId: profile.id, bookmarks: true, history: true });
    log('IMPORT', JSON.stringify(result));
    log('FOLDERS', JSON.stringify(store.folders().map((f) => f.name)));
    log('BOOKMARKS', JSON.stringify(store.bookmarks().map((b) => b.url)));
    log('HISTORY_COUNT', store.historyList({ limit: 50 }).length);

    // second run: everything is already there
    const again = importer.runImport({ profileId: profile.id, bookmarks: true, history: true });
    log('SECOND_RUN', JSON.stringify(again));

    // CSV route
    const csv = path.join(ROOT, 'passwords.csv');
    fs.writeFileSync(
      csv,
      'name,url,username,password\nExample,https://example.com/,sameh,"pa,ss""word"\nMDN,https://developer.mozilla.org/,dev,secret2\n'
    );
    const vault = require('../src/main/vault');
    const csvResult = importer.importPasswordsCsv(csv, vault);
    log('CSV', JSON.stringify(csvResult));
    log('PARSE', JSON.stringify(importer.parseCsv('a,b\n1,"x,y"\n')));
    log('PROBE_OK');
  } catch (err) {
    log('PROBE_FAILED', err && err.stack ? err.stack : err);
  }
  app.exit(0);
});
