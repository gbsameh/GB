'use strict';

// Keyboard ownership: the browser takes only the keys it must, and leaves
// editing keys to the field or page that has focus.

const path = require('path');

exports.run = function run(harness) {
  const { actionFor } = require(path.join(__dirname, '..', '..', '..', 'src', 'main', 'shortcuts.js'));
  const key = (k, mods) => actionFor(Object.assign({ type: 'keyDown', key: k }, mods || {}));
  const cases = [
    ['Ctrl+N opens a new window', key('n', { control: true }), 'new-window'],
    ['Ctrl+Shift+N opens a private window', key('N', { control: true, shift: true }), 'new-private'],
    ['Ctrl+T opens a tab', key('t', { control: true }), 'new-tab'],
    ['Ctrl+Shift+T reopens the closed tab', key('T', { control: true, shift: true }), 'reopen-tab'],
    ['Ctrl+W closes the tab', key('w', { control: true }), 'close-tab'],
    ['Ctrl+L focuses the address bar', key('l', { control: true }), 'focus-address'],
    ['Ctrl+F finds in the page', key('f', { control: true }), 'find'],
    ['Ctrl+Shift+P saves a PDF', key('P', { control: true, shift: true }), 'save-pdf'],
    ['F5 reloads', key('F5'), 'reload'],
    ['Escape stops loading', key('Escape'), 'stop'],
    ['Alt+Left goes back', key('ArrowLeft', { alt: true }), 'back'],
    ['Ctrl+C is left to the page', key('c', { control: true }), null],
    ['Ctrl+V is left to the page', key('v', { control: true }), null],
    ['Ctrl+A is left to the page', key('a', { control: true }), null],
    ['a plain key is left to the page', key('k'), null],
    ['key up is ignored', actionFor({ type: 'keyUp', key: 'n', control: true }), null],
  ];
  return cases.map(([name, actual, expected]) => ({
    name,
    ok: actual === expected,
    error: 'expected ' + expected + ', got ' + actual,
  }));
};
