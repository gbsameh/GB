'use strict';

// chrome.downloads for extension pages: the parts that do not need a network.
// The real file-on-disk test lives outside the suite (it needs a running app);
// this covers the mapping, the filters and the failures that must be loud.

const fs = require('fs');
const path = require('path');

exports.run = async function run(harness) {
  const dir = harness.tempDir('ext-downloads');
  const restore = harness.installElectronStub(dir);
  try {
    const api = require(path.join(__dirname, '..', '..', '..', 'src', 'main', 'extension-downloads.js'));
    const results = [];
    const check = (name, ok, error) => results.push({ name, ok: !!ok, error: error || '' });
    api.reset();

    const id = await api.call('download', [{ url: 'data:text/plain;base64,aGVsbG8=', filename: 'note.txt' }], {});
    check('a data URL download gets an id', Number.isInteger(id) && id > 0, String(id));
    const found = api.search({ id });
    check('it is reported complete', found.length === 1 && found[0].state === 'complete', JSON.stringify(found));
    check('its size is known', found[0] && found[0].totalBytes === 5, JSON.stringify(found[0] && found[0].totalBytes));
    check('the file is on disk', fs.existsSync(found[0].filename), found[0] && found[0].filename);
    check('the bytes are the bytes', fs.readFileSync(found[0].filename, 'utf8') === 'hello', 'content');

    const second = await api.call('download', [{ url: 'data:text/plain;base64,aGVsbG8=', filename: 'note.txt' }], {});
    const both = api.search({ filename: 'note' });
    check('a second download of the same name does not overwrite the first', both.length === 2 && both[0].filename !== both[1].filename, JSON.stringify(both.map((b) => b.filename)));
    check('the first is still there', fs.existsSync(found[0].filename), found[0].filename);

    check('search by state filters', api.search({ state: 'complete' }).length === 2, String(api.search({ state: 'complete' }).length));
    check('search by a state nobody has is empty', api.search({ state: 'interrupted' }).length === 0, 'not empty');
    check('search respects limit', api.search({ limit: 1 }).length === 1, String(api.search({ limit: 1 }).length));

    let threw = '';
    try {
      await api.call('download', [{ url: 'ftp://example.com/x' }], {});
    } catch (err) {
      threw = err.message;
    }
    check('an unsupported scheme fails loudly', threw.includes('http, https, data and blob'), threw);

    threw = '';
    try {
      await api.call('download', [{ url: 'https://example.com/x', headers: { 'X-Test': '1' } }], {});
    } catch (err) {
      threw = err.message;
    }
    check('request headers fail loudly instead of being ignored', threw.includes('headers are not supported'), threw);

    threw = '';
    try {
      await api.call('onDeterminingFilename', [], {});
    } catch (err) {
      threw = err.message;
    }
    check('an unimplemented method says so', threw.includes('not implemented'), threw);

    await api.call('removeFile', [id], {});
    check('removeFile deletes the file', !fs.existsSync(found[0].filename), found[0].filename);
    check('removeFile marks it missing', api.search({ id })[0].exists === false, 'still exists');

    await api.call('erase', [{ id: second }], {});
    check('erase forgets the item', api.search({ id: second }).length === 0, 'still there');
    api.reset();
    return results;
  } finally {
    restore();
  }
};
