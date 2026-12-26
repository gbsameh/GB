'use strict';

// The shared payload builders, called the way the app calls them. This is the
// check that would have caught 1.9.0: the settings screen asked for its payload
// and got a ReferenceError instead, and nothing in the suite ever called the
// builder to notice.

const path = require('path');

exports.run = function run(harness) {
  const dir = harness.tempDir('shared');
  const restore = harness.installElectronStub(dir);
  try {
    const shared = require(path.join(__dirname, '..', '..', '..', 'src', 'main', 'features', 'shared.js'));
    const results = [];
    const check = (name, ok, error) => results.push({ name, ok, error: error || '' });

    let payload = null;
    let failure = '';
    try {
      payload = shared.settingsPayload();
    } catch (err) {
      failure = String((err && err.message) || err);
    }
    check('the settings payload builds without throwing', !failure, failure);
    check('it is an object', !!payload && typeof payload === 'object', typeof payload);
    if (payload) {
      check('it carries the settings', !!payload.settings && typeof payload.settings === 'object', 'missing');
      check('it carries the license list', Array.isArray(payload.licenses) && payload.licenses.length > 0, JSON.stringify(payload.licenses));
      check('every license has a name and a license', (payload.licenses || []).every((item) => item && item.name && item.license), 'bad entry');
      check('it carries the strings for the chosen language', !!payload.strings && typeof payload.strings === 'object', 'missing');
    }

    // The other name that went missing in the same split: choosing a download
    // source has to answer, not throw.
    let chose = null;
    let choseError = '';
    try {
      chose = shared.chooseSource({
        tabs: {
          active: () => ({ url: 'https://example.com/watch', host: 'example.com', webContents: { id: 1 } }),
        },
      });
    } catch (err) {
      choseError = String((err && err.message) || err);
    }
    check('choosing a download source does not throw', !choseError, choseError);
    check('it answers with a url and a source', !!chose && typeof chose.url === 'string' && typeof chose.source === 'string', JSON.stringify(chose));

    return results;
  } finally {
    restore();
  }
};
