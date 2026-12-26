'use strict';

// What GB tells a site it is.
//
// Electron adds its own name and GB's to the user agent string, and several
// sites refuse anything they do not recognise - WhatsApp Web answers an
// Electron identity with a "works with Google Chrome" wall instead of the page.
// The engine underneath is Chromium, so GB reports Chromium: one string, set
// once as the app-wide fallback, which every window, tab, app window and
// service worker then uses.

const { app } = require('electron');

function plain(base) {
  const source = String(base || app.userAgentFallback || '');
  return source
    .replace(/\sElectron\/[\d.]+/g, '')
    .replace(/\sGB\/[\d.]+/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function apply() {
  const value = plain();
  if (!value) return '';
  app.userAgentFallback = value;
  return value;
}

module.exports = { plain, apply };
