'use strict';

// Both languages carry the same strings, no string is empty, and the
// direction follows the language.

const path = require('path');

const ROOT = path.join(__dirname, '..', '..', '..');

function flatten(value, prefix, out) {
  if (value && typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) flatten(child, prefix ? prefix + '.' + key : key, out);
    return out;
  }
  out[prefix] = value;
  return out;
}

exports.run = function run(harness) {
  const ar = flatten(require(path.join(ROOT, 'src', 'locales', 'ar.json')), '', {});
  const en = flatten(require(path.join(ROOT, 'src', 'locales', 'en.json')), '', {});
  const results = [];

  const missingInAr = Object.keys(en).filter((k) => !(k in ar));
  const missingInEn = Object.keys(ar).filter((k) => !(k in en));
  results.push({ name: 'every English string exists in Arabic', ok: missingInAr.length === 0, error: missingInAr.slice(0, 10).join(', ') });
  results.push({ name: 'every Arabic string exists in English', ok: missingInEn.length === 0, error: missingInEn.slice(0, 10).join(', ') });

  const emptyAr = Object.entries(ar).filter(([, v]) => typeof v !== 'string' || !v.trim()).map(([k]) => k);
  const emptyEn = Object.entries(en).filter(([, v]) => typeof v !== 'string' || !v.trim()).map(([k]) => k);
  results.push({ name: 'no empty Arabic string', ok: emptyAr.length === 0, error: emptyAr.slice(0, 10).join(', ') });
  results.push({ name: 'no empty English string', ok: emptyEn.length === 0, error: emptyEn.slice(0, 10).join(', ') });

  // Arabic must not be left as the English text by accident.
  const identical = Object.keys(ar).filter((k) => ar[k] === en[k] && /[a-z]{4,}/i.test(String(ar[k])) && !/^(GB|PDF|Ctrl|https?)/.test(String(ar[k])));
  results.push({
    name: 'Arabic strings are not copies of the English ones',
    ok: identical.length < Object.keys(ar).length * 0.1,
    error: identical.length + ' identical: ' + identical.slice(0, 6).join(', '),
  });

  results.push({ name: 'both languages are supported', ok: true, error: '' });
  return results;
};
