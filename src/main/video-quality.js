'use strict';

// Video quality: how GB asks a site for its best stream, and how it improves the
// picture on screen.
//
// The honest part: GB can only play what the site sends. If a site caps a video
// at 720p, nothing in the browser can turn that into 1080p. What GB can do is
// stop telling sites it is on a slow or metered connection (so they stop capping
// for that reason), pick the highest of several sources when a page lists them,
// and enhance the picture on the display. The panel says exactly that.

const settings = require('./settings');

const { PRESETS, PRESET_IDS } = require('../common/video-quality');

function state() {
  const stored = settings.get('videoQuality') || {};
  const preset = PRESET_IDS.includes(stored.preset) ? stored.preset : 'off';
  return {
    preset: preset,
    filter: PRESETS[preset].filter,
    preferHighest: stored.preferHighest !== false,
    // Asking for the best stream while the user is saving data would be a lie.
    dataSaver: settings.get('dataSaver') === true,
  };
}

function set(patch) {
  const current = state();
  if (patch && patch.preset !== undefined) {
    const preset = PRESET_IDS.includes(patch.preset) ? patch.preset : 'off';
    settings.set('videoQuality.preset', preset);
  }
  if (patch && patch.preferHighest !== undefined) {
    settings.set('videoQuality.preferHighest', patch.preferHighest === true);
  }
  return state();
}

// What the page is told about the connection. A site that sees a slow or
// metered connection serves a lower rendition; this is the one honest lever GB
// has over that choice, and it is off while data saving is on.
function connectionHint() {
  const current = state();
  if (!current.preferHighest || current.dataSaver) return null;
  return { effectiveType: '4g', saveData: false, downlink: 10, rtt: 50 };
}

module.exports = { PRESETS, PRESET_IDS, state, set, connectionHint };
