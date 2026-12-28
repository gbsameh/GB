'use strict';

// One command for the whole suite: npm test.
//
// Every check runs in this process, headless and offline. The Electron-bound
// features are checked through their declared channels (the registry refuses a
// mismatch at startup); the pure logic modules are checked by behaviour.

const path = require('path');
const harness = require('./harness');

const CHECKS = [
  'parse',
  'channels',
  'shortcuts',
  'urls',
  'i18n',
  'settings',
  'store',
  'focus',
  'audio',
  'quality',
  'footprint',
  'privacy',
  'notifications',
  'apps',
  'user-agent',
  'extensions',
  'palette',
  'mark',
  'loading',
  'screenshot',
  'shared-payload',
  'dev-hooks',
  'extension-log',
  'extension-downloads',
];

async function main() {
  const only = process.argv.slice(2).filter((a) => !a.startsWith('-'));
  let failures = 0;
  let passes = 0;
  const started = Date.now();

  for (const name of CHECKS) {
    if (only.length && !only.includes(name)) continue;
    // Every check gets fresh copies of the app's modules: settings and the store
    // keep state, and one check must not colour the next.
    const srcDir = path.join(__dirname, '..', '..', 'src') + path.sep;
    for (const key of Object.keys(require.cache)) {
      if (key.startsWith(srcDir)) delete require.cache[key];
    }
    const check = require(path.join(__dirname, 'checks', name));
    let results;
    try {
      results = await check.run(harness);
    } catch (err) {
      console.log('FAIL ' + name + ' - ' + (err && err.message ? err.message : err));
      failures += 1;
      continue;
    }
    for (const item of results) {
      if (item.ok) {
        passes += 1;
      } else {
        failures += 1;
        console.log('FAIL ' + name + ': ' + item.name + ' - ' + item.error);
      }
    }
    if (!only.length) console.log((results.every((r) => r.ok) ? 'ok   ' : 'FAIL ') + name + ' (' + results.length + ' checks)');
  }

  const ms = Date.now() - started;
  console.log('');
  console.log(passes + ' passed, ' + failures + ' failed in ' + ms + ' ms');
  if (failures) process.exitCode = 1;
}

main();
