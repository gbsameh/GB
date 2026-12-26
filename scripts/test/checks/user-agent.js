'use strict';

// One identity for the whole app. Every window reports Chromium, never Electron
// and never GB: sites that reject an unknown browser show a "use Chrome" wall
// instead of the page, and WhatsApp Web does exactly that.

const fs = require('fs');
const path = require('path');

exports.run = function run(harness) {
  const dir = harness.tempDir('user-agent');
  const restore = harness.installElectronStub(dir);
  try {
    const electron = require('electron');
    const userAgent = require(path.join(__dirname, '..', '..', '..', 'src', 'main', 'user-agent.js'));
    const results = [];
    const check = (name, ok, error) => results.push({ name, ok, error: error || '' });

    const electronLike =
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) GB/2.5.1 Chrome/156.0.0.0 Electron/45.8.2 Safari/537.36';
    const cleaned = userAgent.plain(electronLike);
    check('Electron is not named', cleaned.indexOf('Electron') === -1, cleaned);
    check('GB is not named', cleaned.indexOf('GB/') === -1, cleaned);
    check('Chromium is still named', cleaned.indexOf('Chrome/156') > 0, cleaned);
    check('the platform is kept', cleaned.indexOf('Windows NT 10.0') > 0, cleaned);
    check('no double space is left behind', cleaned.indexOf('  ') === -1, JSON.stringify(cleaned));

    electron.app.userAgentFallback = electronLike;
    const applied = userAgent.apply();
    check('the app-wide fallback is set', electron.app.userAgentFallback === applied && applied.indexOf('Electron') === -1, electron.app.userAgentFallback);

    // The one place that used to carry its own copy must not keep one.
    const appsSource = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'src', 'main', 'apps.js'), 'utf8');
    check('no second copy of the rule in apps.js', appsSource.indexOf('Electron/') === -1, 'apps.js still strips a user agent itself');
    check('app windows do not override the identity', appsSource.indexOf('setUserAgent') === -1, 'apps.js sets its own user agent');

    return results;
  } finally {
    restore();
  }
};
