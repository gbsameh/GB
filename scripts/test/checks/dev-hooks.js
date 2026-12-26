'use strict';

// The development hooks must not exist in a build he installs. This checks the
// decision that gates them: GB_SHOT turns them on only in an unpackaged build,
// and a packaged build stays off whatever the environment says.

const path = require('path');

exports.run = function run(harness) {
  const dir = harness.tempDir('dev-hooks');
  const restore = harness.installElectronStub(dir);
  try {
    const debug = require(path.join(__dirname, '..', '..', '..', 'src', 'main', 'debug.js'));
    const results = [];
    const check = (name, ok, error) => results.push({ name, ok, error: error || '' });

    check('unpackaged with GB_SHOT is on', debug.devEnabled({ GB_SHOT: '1' }, false) === true);
    check('packaged with GB_SHOT is off', debug.devEnabled({ GB_SHOT: '1' }, true) === false);
    check('packaged with a path is off', debug.devEnabled({ GB_SHOT: '/tmp/shot' }, true) === false);
    check('unpackaged without GB_SHOT is off', debug.devEnabled({}, false) === false);
    check('empty GB_SHOT is off', debug.devEnabled({ GB_SHOT: '' }, false) === false);
    check('missing environment is off', debug.devEnabled(null, false) === false);

    // The same decision through the module's own path, with the electron stub
    // reporting each state.
    const electron = require('electron');
    const saved = { GB_SHOT: process.env.GB_SHOT };
    const savedPackaged = electron.app.isPackaged;
    process.env.GB_SHOT = '1';
    electron.app.isPackaged = false;
    check('enabled() follows the stub, unpackaged', debug.enabled() === true);
    electron.app.isPackaged = true;
    check('enabled() follows the stub, packaged', debug.enabled() === false);
    electron.app.isPackaged = savedPackaged;
    if (saved.GB_SHOT === undefined) delete process.env.GB_SHOT;
    else process.env.GB_SHOT = saved.GB_SHOT;

    return results;
  } finally {
    restore();
  }
};
