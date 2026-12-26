'use strict';

// Experimental extensions: a folder in, a working list out, and the two rules
// that must hold - turning one off really unloads it, and removing one never
// deletes the folder it came from.

const fs = require('fs');
const path = require('path');

function makeExtension(root, name) {
  const dir = path.join(root, name.replace(/[^a-z0-9]+/gi, '-').toLowerCase());
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, 'manifest.json'),
    JSON.stringify({
      manifest_version: 2,
      name,
      version: '1.2',
      browser_action: { default_popup: 'popup.html' },
      content_scripts: [{ matches: ['<all_urls>'], js: ['content.js'] }],
    })
  );
  fs.writeFileSync(path.join(dir, 'popup.html'), '<!doctype html><title>popup</title>');
  fs.writeFileSync(path.join(dir, 'content.js'), '// content');
  return dir;
}

exports.run = function run(harness) {
  const dir = harness.tempDir('extensions');
  const restore = harness.installElectronStub(dir);
  try {
    const extensions = require(path.join(__dirname, '..', '..', '..', 'src', 'main', 'extensions.js'));
    const results = [];
    const check = (name, ok, error) => results.push({ name, ok, error: error || '' });

    check('nothing is loaded at first', extensions.list().length === 0, JSON.stringify(extensions.list()));

    const folder = makeExtension(dir, 'GB Test Extension');
    const added = extensions.add(folder);
    check('a folder with a manifest loads', added.ok === true, JSON.stringify(added));
    const first = extensions.list()[0];
    check('it appears in the list', extensions.list().length === 1, String(extensions.list().length));
    check('the name comes from the manifest', first.name === 'GB Test Extension', first.name);
    check('the version is read', first.version === '1.2', first.version);
    check('the popup is found', first.popup === 'popup.html', first.popup);
    check('the content scripts are counted', first.contentScripts === 1, String(first.contentScripts));
    check('it starts on', first.enabled === true && first.loaded === true, JSON.stringify(first));

    check('the same folder twice is one entry', extensions.add(folder).duplicate === true && extensions.list().length === 1, String(extensions.list().length));

    extensions.setEnabled(folder, false);
    const off = extensions.list()[0];
    check('turning it off unloads it', off.enabled === false && off.loaded === false, JSON.stringify(off));
    extensions.setEnabled(folder, true);
    check('turning it back on loads it', extensions.list()[0].loaded === true, JSON.stringify(extensions.list()[0]));

    check('the popup address is an extension page', extensions.popupUrl(folder).indexOf('chrome-extension://') === 0, extensions.popupUrl(folder));

    const removed = extensions.remove(folder);
    check('removing works', removed.ok === true && extensions.list().length === 0, JSON.stringify(removed));
    check('removing leaves the folder alone', fs.existsSync(path.join(folder, 'manifest.json')) === true, 'the folder was deleted');

    const noManifest = path.join(dir, 'empty-folder');
    fs.mkdirSync(noManifest, { recursive: true });
    check('a folder without a manifest is refused', extensions.add(noManifest).ok === false, 'accepted');

    // A remembered extension whose folder has gone must say so, not throw.
    fs.writeFileSync(path.join(dir, 'extensions.json'), JSON.stringify({ version: 1, items: [{ path: path.join(dir, 'gone'), enabled: true }] }));
    const stale = extensions.list()[0];
    check('a missing folder is reported', stale.missing === true, JSON.stringify(stale));
    check('loading at startup survives a missing folder', (extensions.loadAtStartup(), true), 'threw');

    fs.writeFileSync(path.join(dir, 'extensions.json'), 'broken');
    check('a damaged list reads as empty', extensions.list().length === 0, 'invented entries');

    return results;
  } finally {
    restore();
  }
};
