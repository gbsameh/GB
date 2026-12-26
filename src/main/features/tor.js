'use strict';

// Tor routing: status, enable, disable, circuit state.

const browserWindows = require('../browser-window');
const i18n = require('../i18n');
const settings = require('../settings');
const tor = require('../tor');

// The channels this feature owns. The registry refuses to start if the code
// below registers anything else, or if another feature claims one of these.
const CHANNELS = [
  'tor:status',
  'tor:set-enabled',
  'tor:open',
];

function register(ctx) {
  const { handle } = ctx;

  handle('tor:status', async (event, payload) => {
    const enabled = settings.get('tor.enabled') === true;
    const available = enabled ? await tor.isAvailable(!!payload.force) : false;
    return { ok: true, enabled, available, host: tor.TOR_HOST, port: tor.TOR_PORT };
  });

  handle('tor:set-enabled', async (event, payload) => {
    const enabled = !!payload.enabled;
    settings.set('tor.enabled', enabled);
    const available = enabled ? await tor.isAvailable(true) : false;
    return { ok: true, enabled, available };
  });

  handle('tor:open', async () => {
    if (settings.get('tor.enabled') !== true) {
      return {
        ok: false,
        code: 'TOR_DISABLED',
        title: i18n.t('tor.unavailableTitle'),
        message: i18n.t('tor.disabledBody'),
      };
    }
    const available = await tor.isAvailable(true);
    if (!available) {
      return {
        ok: false,
        code: 'TOR_UNAVAILABLE',
        title: i18n.t('tor.unavailableTitle'),
        message: i18n.t('tor.unavailableBody'),
      };
    }
    await browserWindows.createBrowserWindow({ tor: true });
    return { ok: true };
  });
}

module.exports = { id: "tor", channels: CHANNELS, register };
