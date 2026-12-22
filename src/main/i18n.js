'use strict';

// Main-process access to the same translation files the UI uses.
// One JSON file per language, in src/locales/.

const fs = require('fs');
const path = require('path');
const settings = require('./settings');

const LOCALES_DIR = path.join(__dirname, '..', 'locales');
const SUPPORTED = ['ar', 'en'];
const cache = new Map();

function loadLocale(language) {
  const lang = SUPPORTED.includes(language) ? language : 'ar';
  if (cache.has(lang)) return cache.get(lang);
  let strings = {};
  try {
    strings = JSON.parse(fs.readFileSync(path.join(LOCALES_DIR, lang + '.json'), 'utf8'));
  } catch (err) {
    console.error('[i18n] could not read locale', lang, err && err.message);
  }
  cache.set(lang, strings);
  return strings;
}

function current() {
  const stored = settings.get('language');
  return SUPPORTED.includes(stored) ? stored : 'ar';
}

function lookup(strings, key) {
  return key.split('.').reduce((acc, part) => (acc == null ? acc : acc[part]), strings);
}

// t('downloads.missingTitle') with {placeholders} replaced.
function t(key, vars) {
  const lang = current();
  let value = lookup(loadLocale(lang), key);
  if (typeof value !== 'string') value = lookup(loadLocale('en'), key);
  if (typeof value !== 'string') return key;
  if (vars) {
    for (const [name, replacement] of Object.entries(vars)) {
      value = value.split('{' + name + '}').join(String(replacement));
    }
  }
  return value;
}

function stringsFor(language) {
  return loadLocale(language);
}

module.exports = { t, current, stringsFor, SUPPORTED, loadLocale };
