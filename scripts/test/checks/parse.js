'use strict';

// Every JavaScript file in the repo parses. This is the same check the release
// script runs, so a syntax error can never reach a zip.

const { execFileSync } = require('child_process');
const path = require('path');

exports.run = function run() {
  const script = path.join(__dirname, '..', '..', 'check-syntax.js');
  const out = execFileSync(process.execPath, [script], { encoding: 'utf8' });
  const ok = /\b(\d+)\/(\d+) files parse/.test(out);
  return [{ name: 'syntax', ok: ok, error: ok ? '' : out.trim() }];
};
