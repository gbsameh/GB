'use strict';

// Focus mode: blocked sites are redirected to a GB page instead of loading.

const focus = require('../focus');

// The channels this feature owns. The registry refuses to start if the code
// below registers anything else, or if another feature claims one of these.
const CHANNELS = [
  'focus:status',
  'focus:enable',
  'focus:sites',
  'focus:add-window',
  'focus:remove-window',
];

function register(ctx) {
  const { handle, recheckFocus } = ctx;

  handle('focus:status', () => ({ ok: true, focus: focus.status() }));

  handle('focus:enable', (event, payload) => {
    const state = focus.setEnabled(payload && payload.enabled === true);
    if (state.enabled) recheckFocus();
    return { ok: true, focus: state };
  });

  handle('focus:sites', (event, payload) => ({ ok: true, focus: focus.setSites(payload && payload.text) }));

  handle('focus:add-window', (event, payload) => {
    const result = focus.addWindow(payload && payload.spec);
    recheckFocus();
    return result;
  });

  handle('focus:remove-window', (event, payload) => {
    const result = focus.removeWindow(payload && payload.spec);
    recheckFocus();
    return result;
  });
}

module.exports = { id: "focus", channels: CHANNELS, register };
