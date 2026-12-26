'use strict';

// The settings module: defaults come from the schema, a bad value falls back
// instead of corrupting the file, and what is written is read back.

const path = require('path');

exports.run = function run(harness) {
  const dir = harness.tempDir('settings');
  const restore = harness.installElectronStub(dir);
  try {
    const settings = require(path.join(__dirname, '..', '..', '..', 'src', 'main', 'settings.js'));
    const results = [];
    const check = (name, ok, error) => results.push({ name, ok, error: error || '' });

    const defaults = settings.all();
    check('language defaults to Arabic', defaults.language === 'ar', 'got ' + defaults.language);
    check('theme mode defaults to dark', defaults.mode === 'dark', 'got ' + defaults.mode);
    check('optional features start off', defaults.focus.enabled === false && defaults.dataSaver === false && defaults.clearHistoryOnExit === false, JSON.stringify({ focus: defaults.focus.enabled, saver: defaults.dataSaver }));

    settings.set('language', 'en');
    check('a valid value is stored', settings.get('language') === 'en', 'got ' + settings.get('language'));

    settings.set('language', 'klingon');
    check('an invalid enum falls back to the default', settings.get('language') === 'ar', 'got ' + settings.get('language'));

    settings.set('tabs.layout', 'both');
    check('a nested value is stored', settings.get('tabs.layout') === 'both', 'got ' + settings.get('tabs.layout'));

    settings.set('tabs.layout', 'nonsense');
    check('a nested value is validated too', settings.get('tabs.layout') === 'strip', 'got ' + settings.get('tabs.layout'));

    settings.set('shieldsAllow', ['example.com', 42, 'x'.repeat(3000)]);
    const allow = settings.get('shieldsAllow');
    check('a list drops values that are not strings', allow.length === 1 && allow[0] === 'example.com', JSON.stringify(allow));

    settings.set('focus', { enabled: true, sites: ['youtube.com'], windows: [] });
    check('an object setting keeps its own fields', settings.get('focus').enabled === true && settings.get('focus').sites[0] === 'youtube.com', JSON.stringify(settings.get('focus')));

    settings.reset();
    check('reset returns to the defaults', settings.get('language') === 'ar' && settings.get('focus').enabled === false, JSON.stringify({ language: settings.get('language'), focus: settings.get('focus').enabled }));

    const schemaKeys = Object.keys(settings.SCHEMA);
    check('the schema covers every stored key', Object.keys(defaults).length === schemaKeys.length, Object.keys(defaults).length + ' stored vs ' + schemaKeys.length + ' in schema');
    return results;
  } finally {
    restore();
  }
};
