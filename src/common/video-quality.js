'use strict';

// The video quality rules that both sides need: the main process decides and
// stores, the tab preload applies. Kept free of electron so either side can
// require it without pulling the other in.

// Display presets. Each one is a plain CSS filter list applied to the video
// element, plus, for "sharp", GB's own sharpening filter injected into the page.
const PRESETS = {
  off: { id: 'off', filter: '' },
  natural: { id: 'natural', filter: 'contrast(1.04) saturate(1.05)' },
  vivid: { id: 'vivid', filter: 'contrast(1.1) saturate(1.25) brightness(1.02)' },
  cinema: { id: 'cinema', filter: 'contrast(1.14) saturate(0.95) brightness(0.98)' },
  sharp: { id: 'sharp', filter: 'url(#gb-sharpen) contrast(1.05) saturate(1.06)' },
};

const PRESET_IDS = Object.keys(PRESETS);

module.exports = { PRESETS, PRESET_IDS };
