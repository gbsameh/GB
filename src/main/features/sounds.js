'use strict';

// The two paper sounds, handed to the chrome renderer as bytes.
//
// They cannot be loaded as media from the page: the chrome page is a file://
// document and Chromium rejects media loads from that origin ("Media load
// rejected by URL safety check"), data: URLs included. The bytes go over IPC
// instead and the renderer decodes them with Web Audio, which has no such
// check.

const fs = require('fs');
const path = require('path');

const CHANNELS = ['sounds:bytes'];

const FILES = {
  'tab-open': 'tab-open.wav',
  'tab-close': 'tab-close.wav',
};

function register(ctx) {
  const { handle } = ctx;

  handle('sounds:bytes', (event, payload) => {
    const name = String((payload && payload.name) || '');
    const file = FILES[name];
    if (!file) return { ok: false, error: 'unknown-sound' };
    try {
      const full = path.join(__dirname, '..', '..', 'renderer', 'sounds', file);
      return { ok: true, data: fs.readFileSync(full) };
    } catch (err) {
      return { ok: false, error: String((err && err.message) || err) };
    }
  });
}

module.exports = { id: 'sounds', channels: CHANNELS, register };
