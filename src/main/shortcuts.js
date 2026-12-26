'use strict';

// Keyboard shortcuts, handled in the main process so they work the same
// whether focus is inside the chrome UI or inside a page.
//
// Only keys the browser itself must own are listed here. Copy, paste, cut,
// select all and undo are deliberately absent: they are left to the focused
// field or page, which is what makes them work in the address bar and in a
// page alike. Swallowing them here would break the field's own editing.

function actionFor(input) {
  if (!input || input.type !== 'keyDown') return null;
  const key = String(input.key || '').toLowerCase();
  const ctrl = !!input.control || !!input.meta;
  const shift = !!input.shift;

  if (ctrl && !shift && key === 'n') return 'new-window';
  if (ctrl && !shift && key === 't') return 'new-tab';
  if (ctrl && shift && key === 't') return 'reopen-tab';
  if (ctrl && !shift && key === 'w') return 'close-tab';
  if (ctrl && shift && key === 'n') return 'new-private';
  if (ctrl && !shift && key === 'l') return 'focus-address';
  if (ctrl && !shift && key === 'f') return 'find';
  if (ctrl && !shift && key === 'm') return 'mute-tab';
  if (ctrl && shift && key === 'm') return 'audio-mixer';
  if (ctrl && !shift && key === 'r') return 'reload';
  if (ctrl && shift && key === 'r') return 'reload-hard';
  if (key === 'f5') return 'reload';
  if (key === 'escape') return 'stop';
  if (input.alt && key === 'arrowleft') return 'back';
  if (input.alt && key === 'arrowright') return 'forward';
  if (ctrl && key === 'tab') return shift ? 'prev-tab' : 'next-tab';
  if (ctrl && shift && key === '\\\\') return 'split-toggle';
  if (ctrl && shift && key === 'l') return 'lock-now';
  if (ctrl && (key === '=' || key === '+')) return 'zoom-in';
  if (ctrl && key === '-') return 'zoom-out';
  if (ctrl && key === '0') return 'zoom-reset';
  if (ctrl && !shift && key === 'o') return 'open-file';
  if (ctrl && !shift && key === 'p') return 'print';
  if (ctrl && shift && key === 'p') return 'save-pdf';
  if (ctrl && shift && key === 's') return 'screenshot';
  if (ctrl && shift && key === 'i') return 'devtools';
  if (key === 'f12') return 'devtools';
  return null;
}

module.exports = { actionFor };
