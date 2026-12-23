'use strict';

// Transparency.
//
// Two different things, kept apart on purpose:
//
// 1. Chrome transparency. The toolbar, tab strip and other GB surfaces get a
//    lower-alpha background. This is pure CSS: GB converts the theme's colour
//    tokens to rgba() with the chosen alpha. It costs nothing at runtime, it
//    never touches a web page, and it works on every version of Windows.
//
// 2. Window transparency. The window itself is created with transparent: true,
//    so whatever is behind it shows through the chrome. This has to be chosen
//    before the window exists, which is why changing it asks for a restart.
//    On Windows 11 Electron can additionally apply a real Acrylic or Mica
//    material (backgroundMaterial). Windows 10 has no such API: there, a
//    see-through window is exactly that, a see-through window, and the blur
//    behind it would need a native module using the undocumented
//    SetWindowCompositionAttribute call. GB does not ship one and does not
//    pretend otherwise; the settings row says so in both languages.
//
// Page content is a third case: a web page paints its own opaque background, so
// the only honest "page transparency" is a dimming layer over it. That is a
// separate option, off by default, and it is applied as one inserted CSS rule
// per page (no DOM changes, pointer events untouched).

const os = require('os');

const settings = require('./settings');

const DEFAULT_CHROME_ALPHA = 100;

function config() {
  const stored = settings.get('transparency') || {};
  const chrome = Number(stored.chromeAlpha);
  const pageDim = Number(stored.pageDim);
  return {
    chromeAlpha: Number.isFinite(chrome) ? Math.max(20, Math.min(100, chrome)) : DEFAULT_CHROME_ALPHA,
    window: stored.window === true,
    pageDim: Number.isFinite(pageDim) ? Math.max(0, Math.min(80, pageDim)) : 0,
  };
}

// Windows build number, or 0 when this is not Windows. Electron exposes no
// build number directly, so read it from os.release() (10.0.22631).
function windowsBuild() {
  if (process.platform !== 'win32') return 0;
  const parts = String(os.release() || '').split('.');
  return Number(parts[2]) || 0;
}

// What the window material can be on this machine.
function material() {
  if (process.platform !== 'win32') return 'none';
  return windowsBuild() >= 22000 ? 'acrylic' : 'none';
}

// One honest sentence for the UI, resolved in the main process so the settings
// window does not have to guess.
function describe() {
  const cfg = config();
  if (!cfg.window) return { effect: 'off' };
  if (process.platform === 'win32' && windowsBuild() >= 22000) return { effect: 'acrylic' };
  if (process.platform === 'win32') return { effect: 'see-through', build: windowsBuild() };
  return { effect: 'see-through' };
}

function status() {
  return Object.assign({}, config(), {
    material: material(),
    windowsBuild: windowsBuild(),
    platform: process.platform,
    description: describe(),
  });
}

// Turns a hex colour into rgba() with the given alpha, so the chrome can be
// translucent while the page stays untouched.
function withAlpha(colour, alpha) {
  const value = String(colour || '').trim();
  const percent = Math.max(0, Math.min(100, alpha)) / 100;
  let hex = value;
  if (/^#[0-9a-f]{3}$/i.test(hex)) {
    hex = '#' + hex[1] + hex[1] + hex[2] + hex[2] + hex[3] + hex[3];
  }
  if (/^#[0-9a-f]{6}$/i.test(hex)) {
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    return 'rgba(' + r + ', ' + g + ', ' + b + ', ' + percent.toFixed(3) + ')';
  }
  return value;
}

// The tokens the chrome should paint with: the theme's own, with the surface
// colours made translucent when the user asked for it.
function chromeTokens(tokens) {
  const cfg = config();
  if (cfg.chromeAlpha >= 100) return tokens;
  const keys = ['--bg', '--surface', '--surface-2', '--surface-3', '--tab-active-bg'];
  const out = Object.assign({}, tokens);
  for (const key of keys) {
    if (out[key]) out[key] = withAlpha(out[key], cfg.chromeAlpha);
  }
  return out;
}

// The CSS rule used for the optional page dimming.
function pageRule() {
  const cfg = config();
  if (!cfg.pageDim) return null;
  const alpha = (cfg.pageDim / 100).toFixed(3);
  return (
    'html::after{content:"";position:fixed;inset:0;pointer-events:none;z-index:2147483647;' +
    'background:rgba(0,0,0,' + alpha + ');}'
  );
}

module.exports = {
  config,
  status,
  describe,
  material,
  windowsBuild,
  withAlpha,
  chromeTokens,
  pageRule,
  DEFAULT_CHROME_ALPHA,
};
