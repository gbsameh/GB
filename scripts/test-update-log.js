'use strict';

// Offline check of the update log reader: the strings below are exactly what
// electron-updater 6.6.2 writes (see DifferentialDownloader.js and
// AppUpdater.js), so the parsing is exercised without a network or a release.

const assert = require('assert');
const { parse } = require('../src/main/update-log');

const blockmaps = parse(
  'Download block maps (old: "https://github.com/gbsameh/GB/releases/download/v1.5.0/GB-Setup-1.5.0.exe.blockmap", ' +
    'new: https://github.com/gbsameh/GB/releases/download/v1.6.0/GB-Setup-1.6.0.exe.blockmap)'
);
assert.strictEqual(blockmaps.kind, 'blockmaps');
assert.ok(blockmaps.oldUrl.endsWith('v1.5.0/GB-Setup-1.5.0.exe.blockmap'), blockmaps.oldUrl);
assert.ok(blockmaps.newUrl.endsWith('v1.6.0/GB-Setup-1.6.0.exe.blockmap'), blockmaps.newUrl);

const plan = parse('Full: 123,102.36 KB, To download: 3,200.12 KB (3%)');
assert.strictEqual(plan.kind, 'plan');
assert.strictEqual(plan.fullBytes, Math.round(123102.36 * 1024));
assert.strictEqual(plan.downloadBytes, Math.round(3200.12 * 1024));
assert.strictEqual(plan.percent, 3);

const differential = parse('Differential download: https://github.com/gbsameh/GB/releases/download/v1.6.0/GB-Setup-1.6.0.exe');
assert.strictEqual(differential.kind, 'differential');

const fallback = parse(
  'Cannot download differentially, fallback to full download: Error: ENOENT: no such file or directory, open ' +
    "'/home/u/.cache/gb-browser-updater/installer.exe'\n    at DifferentialDownloader.doDownloadFile"
);
assert.strictEqual(fallback.kind, 'fallback');
assert.ok(fallback.reason.startsWith('Error: ENOENT'), fallback.reason);

assert.strictEqual(parse('Checking for update'), null);
assert.strictEqual(parse(''), null);

console.log('update-log: all assertions passed');
