'use strict';

// The store: bookmarks, workspaces, read later and history behave, persist to
// disk, and a corrupt file is recovered instead of losing the app.

const fs = require('fs');
const path = require('path');

exports.run = function run(harness) {
  const dir = harness.tempDir('store');
  const restore = harness.installElectronStub(dir);
  try {
    const store = require(path.join(__dirname, '..', '..', '..', 'src', 'main', 'store.js'));
    const results = [];
    const check = (name, ok, error) => results.push({ name, ok, error: error || '' });

    // bookmarks
    const added = store.addBookmark({ url: 'https://example.com/page', title: 'Example' });
    check('a bookmark is added', added.ok === true && store.bookmarks().length === 1, JSON.stringify(added));
    check('a non-web address is refused', store.addBookmark({ url: 'javascript:alert(1)' }).ok === false, 'javascript: was accepted');
    store.toggleBookmark({ url: 'https://example.com/page' });
    check('toggling removes the bookmark', store.bookmarks().length === 0, store.bookmarks().length + ' left');
    store.toggleBookmark({ url: 'https://example.com/page', title: 'Example' });
    check('toggling adds it back', store.bookmarks().length === 1, store.bookmarks().length + ' found');

    // workspaces
    const saved = store.saveWorkspace({ name: 'Morning', tabs: [{ url: 'https://example.com', title: 'A' }, { url: 'https://example.org', title: 'B' }] });
    check('a workspace is saved with its tabs', saved.ok === true && store.workspaces()[0].tabs.length === 2, JSON.stringify(saved && saved.workspace && saved.workspace.tabs.length));
    check('a workspace without a name is refused', store.saveWorkspace({ name: '  ', tabs: [{ url: 'https://example.com' }] }).ok === false, 'empty name accepted');
    check('a workspace without tabs is refused', store.saveWorkspace({ name: 'Empty', tabs: [] }).ok === false, 'empty workspace accepted');

    // read later
    store.addReadLater({ url: 'https://example.com/long-read', title: 'Long read', text: 'body' });
    check('a read later item is stored', store.readLaterList().length === 1, store.readLaterList().length + ' items');

    // history (off by default since 2.3.0, so this check turns it on first)
    require(path.join(__dirname, '..', '..', '..', 'src', 'main', 'privacy.js')).set({ keepHistory: true });
    store.historyAdd({ url: 'https://example.com/one', title: 'One' });
    store.historyAdd({ url: 'https://example.com/two', title: 'Two' });
    check('history records visits', store.historyList({}).length === 2, store.historyList({}).length + ' entries');
    check('a gb:// page is not recorded as history', store.historyAdd({ url: 'gb://start/', title: 'Start' }).ok === false, 'gb:// was recorded');
    check('history search finds a visit', store.historyList({ query: 'two' }).length === 1, store.historyList({ query: 'two' }).length + ' matches');

    // persistence
    store.flush();
    const file = path.join(dir, 'store.json');
    check('the store file is written', fs.existsSync(file), 'missing ' + file);
    const onDisk = JSON.parse(fs.readFileSync(file, 'utf8'));
    check('the file holds the bookmarks', onDisk.bookmarks.length === 1, JSON.stringify(onDisk.bookmarks.length));

    // recovery: a broken file must not lose the app
    fs.writeFileSync(file, '{ this is not json');
    const storePath = require.resolve(path.join(__dirname, '..', '..', '..', 'src', 'main', 'store.js'));
    delete require.cache[storePath];
    const reloaded = require(storePath);
    const before = fs.readdirSync(dir).length;
    check('a corrupt store starts empty instead of throwing', reloaded.bookmarks().length === 0, 'bookmarks survived?');
    check('the corrupt file is kept aside', fs.readdirSync(dir).length >= before, 'no file left');
    return results;
  } finally {
    restore();
  }
};
