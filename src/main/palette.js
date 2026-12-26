'use strict';

// The command palette's keyboard side: one shortcut, matched here because a key
// pressed inside a page never reaches the chrome window that draws the palette.
//
// The shortcut is a setting, so a keyboard that already uses the default can be
// given another one. Matching is done on Electron's own key description rather
// than on a global shortcut, which would steal the combination from every other
// program on the machine.

const { app } = require('electron');
const browserWindows = require('./browser-window');
const shortcuts = require('./shortcuts');
const settings = require('./settings');

// Ctrl+Shift+K: free in GB's own shortcut table, and not a Chromium default.
const DEFAULT = 'CommandOrControl+Shift+K';
const MODIFIERS = ['commandorcontrol', 'cmdorctrl', 'control', 'ctrl', 'command', 'cmd', 'super', 'meta', 'alt', 'option', 'shift'];
const KEY_RE = /^[a-z0-9]$|^(f[1-9]|f1[0-2])$|^(space|tab|backspace|delete|insert|enter|return|up|down|left|right|home|end|pageup|pagedown|escape|esc|plus|minus|,|\.|\/|;|'|\[|\]|\\|`|-|=)$/;

// "Ctrl+Shift+P" and "CommandOrControl+Shift+P" both parse; anything without a
// modifier and one key does not.
function parse(accelerator) {
  const text = String(accelerator || '').trim();
  if (!text) return null;
  const parts = text.split('+').map((part) => part.trim().toLowerCase()).filter(Boolean);
  if (parts.length < 2) return null;
  const key = parts.pop();
  if (!KEY_RE.test(key)) return null;
  const out = { control: false, shift: false, alt: false, meta: false, key: key };
  for (const part of parts) {
    if (!MODIFIERS.includes(part)) return null;
    if (part === 'control' || part === 'ctrl' || part === 'commandorcontrol' || part === 'cmdorctrl') out.control = true;
    if (part === 'command' || part === 'cmd' || part === 'super' || part === 'meta') out.meta = true;
    if (part === 'alt' || part === 'option') out.alt = true;
    if (part === 'shift') out.shift = true;
  }
  if (!out.control && !out.meta && !out.alt) return null;
  return out;
}

// What the panel shows him: short, and in the order a keyboard prints it.
function label(accelerator) {
  const parsed = parse(accelerator);
  if (!parsed) return '';
  const bits = [];
  if (parsed.control) bits.push('Ctrl');
  if (parsed.meta) bits.push('Meta');
  if (parsed.alt) bits.push('Alt');
  if (parsed.shift) bits.push('Shift');
  bits.push(parsed.key.length === 1 ? parsed.key.toUpperCase() : parsed.key[0].toUpperCase() + parsed.key.slice(1));
  return bits.join('+');
}

function current() {
  const stored = settings.get('palette.shortcut');
  return parse(stored) ? stored : DEFAULT;
}

// A shortcut another GB action already owns would fire both, so it is refused
// here rather than half-working. This is why the default is not Ctrl+Shift+P:
// that one already saves the page as a PDF.
function taken(text) {
  const parsed = parse(text);
  if (!parsed) return null;
  return shortcuts.actionFor({ type: 'keyDown', key: parsed.key, control: parsed.control, meta: parsed.meta, shift: parsed.shift, alt: parsed.alt });
}

function set(value) {
  const text = String(value || '').trim();
  if (!parse(text)) return { ok: false, error: 'bad-shortcut' };
  if (taken(text)) return { ok: false, error: 'clash' };
  settings.set('palette.shortcut', text);
  return { ok: true, shortcut: text, label: label(text) };
}

function matches(input, accelerator) {
  const parsed = parse(accelerator);
  if (!parsed || !input) return false;
  const key = String(input.key || '').toLowerCase();
  if (key !== parsed.key) return false;
  // Electron reports CommandOrControl as "control" on Windows and Linux and as
  // "meta" on a Mac; both are accepted for the same shortcut.
  const control = !!(input.control || input.meta);
  if (parsed.control && !control) return false;
  if (!parsed.control && parsed.meta && !input.meta) return false;
  if (!!input.shift !== parsed.shift) return false;
  if (!!input.alt !== parsed.alt) return false;
  if (!parsed.control && !parsed.meta && control) return false;
  return true;
}

// One listener for every web contents GB ever creates: the chrome window, every
// tab, app windows and popups. Only a window that has a chrome gets the message.
function install() {
  app.on('web-contents-created', (_event, contents) => {
    contents.on('before-input-event', (event, input) => {
      if (!input || input.type !== 'keyDown') return;
      if (!matches(input, current())) return;
      const sent = browserWindows.sendToWindowOfWebContents(contents.id, 'palette:toggle', {});
      if (sent === false) return;
      event.preventDefault();
    });
  });
}

module.exports = { DEFAULT, parse, label, current, set, matches, install, taken };
