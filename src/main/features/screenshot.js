'use strict';

// Screenshots with annotation. The capture and the annotator window live in
// ../screenshot.js; this module owns the channels the rest of the app calls.

const screenshot = require('../screenshot');

const CHANNELS = ['shot:start', 'shot:copy', 'shot:save', 'shot:close'];

function register(ctx) {
  const { entryOf, handle } = ctx;

  handle('shot:start', (event, payload) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false, error: 'no-window' };
    // Two shapes for now: the visible page, or a chosen part of it. The whole
    // page was attempted and pulled: every capture taken after the window was
    // grown came back blank on the test display, and an untested path that can
    // hand back a white sheet is worse than not offering it.
    const mode = payload && payload.mode === 'area' ? 'area' : 'visible';
    return screenshot.start(entry, mode);
  });

  handle('shot:copy', (event, payload) => screenshot.copy(payload && payload.dataUrl));

  handle('shot:save', (event, payload) => screenshot.save(payload && payload.dataUrl, payload && payload.name));

  handle('shot:close', () => {
    screenshot.close();
    return { ok: true };
  });
}

module.exports = { id: 'screenshot', channels: CHANNELS, register };
