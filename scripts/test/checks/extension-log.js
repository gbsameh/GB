'use strict';

// Extension errors have to be kept somewhere the user can reach, and attributed
// to the right extension. This checks the buffer and the two parsers.

const path = require('path');

exports.run = function run() {
  const log = require(path.join(__dirname, '..', '..', '..', 'src', 'main', 'extension-log.js'));
  const results = [];
  const check = (name, ok, error) => results.push({ name, ok: !!ok, error: error || '' });

  log.clearAll();

  const warning = "Warnings loading extension at /home/u/ext-dl:\n  Permission 'downloads' is unknown.\n";
  const parsed = log.parseLoadWarning(warning);
  check('the load warning names the folder', parsed.path === '/home/u/ext-dl', JSON.stringify(parsed.path));
  check('it keeps the permission line', parsed.lines.length === 1 && parsed.lines[0] === "Permission 'downloads' is unknown.", JSON.stringify(parsed.lines));

  const id = 'abcdefghijklmnopabcdefghijklmnop';
  check('an extension id comes out of its URL', log.idFromUrl('chrome-extension://' + id + '/popup.html') === id, log.idFromUrl('chrome-extension://' + id + '/popup.html'));
  check('a normal page has no extension id', log.idFromUrl('https://example.com/') === '', log.idFromUrl('https://example.com/'));

  log.record(log.keyFor('', '/home/u/ext-dl'), 'load', "Permission 'downloads' is unknown.");
  check('a warning is stored against the folder', log.countFor('', '/home/u/ext-dl') === 1, String(log.countFor('', '/home/u/ext-dl')));
  check('the last entry reads back', (log.lastFor('', '/home/u/ext-dl') || {}).text === "Permission 'downloads' is unknown.", JSON.stringify(log.lastFor('', '/home/u/ext-dl')));

  log.record(log.keyFor(id, ''), 'console', 'TypeError: chrome.downloads is undefined');
  check('a runtime error is stored against the id', log.countFor(id, '') === 1, String(log.countFor(id, '')));
  check('the two extensions stay apart', log.countFor('', '/home/u/ext-dl') === 1, String(log.countFor('', '/home/u/ext-dl')));

  for (let i = 0; i < 30; i += 1) log.record(log.keyFor(id, ''), 'console', 'line ' + i);
  check('the buffer is capped', log.countFor(id, '') === 20, String(log.countFor(id, '')));
  const recent = log.forExtension(id, '', 3);
  check('the newest entries are kept', recent.length === 3 && recent[2].text === 'line 29', JSON.stringify(recent.map((e) => e.text)));
  check('an empty key records nothing', log.record('', 'console', 'x') === null);
  check('a blank line records nothing', log.record(log.keyFor(id, ''), 'console', '   ') === null);

  log.clear(id, '');
  check('clearing one extension leaves the other', log.countFor(id, '') === 0 && log.countFor('', '/home/u/ext-dl') === 1, JSON.stringify([log.countFor(id, ''), log.countFor('', '/home/u/ext-dl')]));
  // Both keys are read together: a load warning against the folder and a
  // runtime error against the id belong to the same extension.
  log.clearAll();
  log.record(log.keyFor('', '/x/ext'), 'load', "Permission 'downloads' is unknown.");
  log.record(log.keyFor(id, ''), 'console', 'boom');
  check('both keys are counted', log.countFor(id, '/x/ext') === 2, String(log.countFor(id, '/x/ext')));
  check('the newest of both is the last one', (log.lastFor(id, '/x/ext') || {}).text === 'boom', JSON.stringify(log.lastFor(id, '/x/ext')));
  log.clearAll();
  return results;
};
