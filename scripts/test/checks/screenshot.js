'use strict';

// Screenshots with annotation: the parts that can be checked without a screen.
// The drawing itself is checked on a real window; what is checked here is that
// the feature is declared, named and worded in both languages, and that the
// file it offers to save is sensible.

const fs = require('fs');
const path = require('path');

exports.run = function run(harness) {
  const dir = harness.tempDir('screenshot');
  const restore = harness.installElectronStub(dir);
  try {
    const root = path.join(__dirname, '..', '..', '..');
    const feature = require(path.join(root, 'src', 'main', 'features', 'screenshot.js'));
    const shot = require(path.join(root, 'src', 'main', 'screenshot.js'));
    const ar = JSON.parse(fs.readFileSync(path.join(root, 'src', 'locales', 'ar.json'), 'utf8'));
    const en = JSON.parse(fs.readFileSync(path.join(root, 'src', 'locales', 'en.json'), 'utf8'));
    const results = [];
    const check = (name, ok, error) => results.push({ name, ok, error: error || '' });

    check('the feature names itself', feature.id === 'screenshot', feature.id);
    check(
      'it declares the channels it registers',
      Array.isArray(feature.channels) && feature.channels.includes('shot:start') && feature.channels.includes('shot:save'),
      JSON.stringify(feature.channels),
    );
    check('every declared channel is shot-prefixed', feature.channels.every((c) => c.startsWith('shot:')), JSON.stringify(feature.channels));

    const name = shot.defaultName();
    check('the default file name is a png', /^GB-shot-\d{4}-\d{2}-\d{2}-\d{6}\.png$/.test(name), name);
    check('the default folder is a path', typeof shot.defaultDir() === 'string' && shot.defaultDir().length > 0, shot.defaultDir());

    const keys = Object.keys(ar.shot || {});
    check('Arabic words every control', keys.length >= 15, String(keys.length));
    check(
      'the two languages carry the same keys',
      JSON.stringify(keys.sort()) === JSON.stringify(Object.keys(en.shot || {}).sort()),
      `${keys.length} vs ${Object.keys(en.shot || {}).length}`,
    );
    check('the Arabic is Arabic', /[\u0600-\u06FF]/.test(ar.shot.pen || ''), ar.shot.pen);
    check('the palette can reach it', !!(ar.palette && ar.palette.actShot) && !!(en.palette && en.palette.actShot), 'missing');
    check('the copy and save answers are worded', !!ar.shot.copied && !!en.shot.copied, 'missing');

    const css = fs.readFileSync(path.join(root, 'src', 'annotator', 'annotator.css'), 'utf8');
    check('the annotator uses logical sides, so it mirrors', /inset-inline-start|margin-inline/.test(css), 'none found');
    const js = fs.readFileSync(path.join(root, 'src', 'annotator', 'annotator.js'), 'utf8');
    check('text direction is set per text run', /ctx\.direction\s*=/.test(js), 'not set');
    check('Arabic is recognised for the text tool', /\\u0600/.test(js), 'no Arabic range');

    return results;
  } finally {
    restore();
  }
};
