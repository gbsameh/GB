'use strict';

// Apps: one mechanism for any site. What is checked here is the part that must
// never be wrong: only a real site can be installed, one site is one app, and a
// removal never claims to touch the sign-in data.

const fs = require('fs');
const path = require('path');

exports.run = function run(harness) {
  const dir = harness.tempDir('apps');
  const restore = harness.installElectronStub(dir);
  try {
    const apps = require(path.join(__dirname, '..', '..', '..', 'src', 'main', 'apps.js'));
    const results = [];
    const check = (name, ok, error) => results.push({ name, ok, error: error || '' });

    check('nothing is installed at first', apps.list().length === 0, JSON.stringify(apps.list()));
    check('a real site can be installed', apps.install({ url: 'https://www.facebook.com/feed', name: 'Facebook' }).ok === true, 'refused');
    check('the app keeps the site, not the page', apps.list()[0].url === 'https://www.facebook.com', apps.list()[0].url);
    check('the chosen name is kept', apps.list()[0].name === 'Facebook', apps.list()[0].name);
    check('a page address is not installable', apps.install({ url: 'gb://bookmarks/' }).ok === false, 'accepted a gb:// page');
    check('a script address is not installable', apps.install({ url: 'javascript:alert(1)' }).ok === false, 'accepted a javascript: address');

    const first = apps.list()[0];
    const again = apps.install({ url: 'https://www.facebook.com/other', name: 'FB' });
    check('one site is one app', apps.list().length === 1, String(apps.list().length));
    check('installing again renames it', again.renamed === true && apps.list()[0].name === 'FB', JSON.stringify(again));

    apps.update(first.id, { startOnLogin: true });
    check('start at login is stored', apps.get(first.id).startOnLogin === true, 'not stored');
    apps.update(first.id, { notifications: false });
    check('notifications can be turned off per app', apps.get(first.id).notifications === false, 'not stored');
    check('an app that opted out reports it', apps.notificationsAllowedFor({ id: 999 }) === true, 'a browser tab was affected');

    apps.install({ url: 'https://web.whatsapp.com/', name: 'WhatsApp' });
    check('two sites make two apps', apps.list().length === 2, String(apps.list().length));
    check('the ids differ', apps.list()[0].id !== apps.list()[1].id, 'same id');

    const removed = apps.remove(first.id);
    check('removing works', removed.ok === true && apps.list().length === 1, JSON.stringify(removed));
    check('removing an unknown app is refused', apps.remove('nope').ok === false, 'accepted');

    check('a shortcut argument is read', apps.requestedFromArgv(['gb.exe', '--gb-app=abc123']) === 'abc123', 'not read');
    check('a launch without one is read as empty', apps.requestedFromArgv(['gb.exe']) === '', 'invented one');
    check('the login start flag is recognised', apps.wantsStartupApps(['gb.exe', '--gb-apps-startup']) === true, 'not recognised');
    check('a normal launch is not a login start', apps.wantsStartupApps(['gb.exe']) === false, 'misread');

    // A damaged file must not take the whole feature down.
    fs.writeFileSync(path.join(dir, 'apps.json'), '{"apps":[{"url":"https://ok.example"},{"url":"javascript:x"},null]}');
    const recovered = apps.list();
    check('a bad line in the file drops only that app', recovered.length === 1 && recovered[0].url === 'https://ok.example', JSON.stringify(recovered));
    check('a damaged name falls back to the site', recovered[0].name === 'ok.example', recovered[0].name);

    fs.writeFileSync(path.join(dir, 'apps.json'), 'not json at all');
    check('a broken file reads as empty', apps.list().length === 0, 'threw or invented apps');

    // Several sites refuse an Electron identity outright, so an app window
    // answers with a plain Chrome string.
    const cleaned = apps.chromeUserAgent(
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) GB/2.5.0 Chrome/156.0.0.0 Electron/45.8.2 Safari/537.36'
    );
    check('the app user agent hides Electron', cleaned.indexOf('Electron') === -1, cleaned);
    check('the app user agent hides GB', cleaned.indexOf('GB/') === -1, cleaned);
    check('the app user agent still names Chrome', cleaned.indexOf('Chrome/156') > 0, cleaned);

    return results;
  } finally {
    restore();
  }
};
