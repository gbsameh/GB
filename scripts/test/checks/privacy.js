'use strict';

// Nothing remembered: the defaults, the gate in the store, and the rule that
// turning history off clears what is already written.

const path = require('path');

exports.run = function run(harness) {
  const dir = harness.tempDir('privacy');
  const restore = harness.installElectronStub(dir);
  try {
    const privacy = require(path.join(__dirname, '..', '..', '..', 'src', 'main', 'privacy.js'));
    const store = require(path.join(__dirname, '..', '..', '..', 'src', 'main', 'store.js'));
    const results = [];
    const check = (name, ok, error) => results.push({ name, ok, error: error || '' });

    const defaults = privacy.state();
    check('history is off by default', defaults.keepHistory === false, JSON.stringify(defaults));
    check('the download list is not kept by default', defaults.keepDownloads === false, JSON.stringify(defaults));
    check('caches stay, for speed', defaults.keepCaches === true, JSON.stringify(defaults));

    check('a visit is not recorded while history is off', store.historyAdd({ url: 'https://example.com/a', title: 'A' }).ok === false, 'recorded');
    check('the history list stays empty', store.historyList({}).length === 0, store.historyList({}).length + ' entries');

    privacy.set({ keepHistory: true });
    store.historyAdd({ url: 'https://example.com/a', title: 'A' });
    check('a visit is recorded once history is on', store.historyList({}).length === 1, store.historyList({}).length + ' entries');

    privacy.set({ keepHistory: false });
    check('turning history off clears what was there', store.historyList({}).length === 0, store.historyList({}).length + ' entries');

    const items = privacy.kept();
    const byId = Object.fromEntries(items.map((item) => [item.id, item]));
    check('the panel lists every place a trace can live', items.length >= 7, String(items.length));
    check('cookies are kept and say why', byId.cookies.kept === true && !!byId.cookies.why, JSON.stringify(byId.cookies));
    check('search text is never kept', byId.search.kept === false, 'search listed as kept');
    check('forms are never kept', byId.forms.kept === false, 'forms listed as kept');
    return results;
  } finally {
    restore();
  }
};
