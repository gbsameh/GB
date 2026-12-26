'use strict';

// App lock: status, set and check the passcode, lock the app.

const browserWindows = require('../browser-window');
const lock = require('../lock');

// The channels this feature owns. The registry refuses to start if the code
// below registers anything else, or if another feature claims one of these.
const CHANNELS = [
  'lock:boot',
  'lock:unlock',
  'lock:status',
  'lock:enable',
  'lock:set-idle',
  'lock:disable',
  'lock:now',
];

function register(ctx) {
  const { handle, lockStatus } = ctx;

  handle('lock:boot', () => {
    const lockWindow = require('../lock-window');
    return Object.assign({ ok: true }, lockWindow.bootPayload());
  });

  handle('lock:unlock', (event, payload) => {
    const lock = require('../lock');
    const lockWindow = require('../lock-window');
    const result = lock.verify(payload && payload.password);
    if (result.ok) {
      lockWindow.unlockSucceeded();
      return { ok: true };
    }
    return { ok: false, error: result.error || 'wrong-password', retryInMs: result.retryInMs || 0 };
  });

  handle('lock:status', () => ({ ok: true, lock: lockStatus() }));

  handle('lock:enable', (event, payload) => {
    const result = lock.setPassword(payload && payload.password, payload && payload.idleMinutes);
    if (!result.ok) return result;
    const lockWindow = require('../lock-window');
    lockWindow.startIdleWatch();
    browserWindows.broadcast('lock:state', lockStatus());
    return result;
  });

  handle('lock:set-idle', (event, payload) => {
    const result = lock.setIdle(payload && payload.minutes);
    const lockWindow = require('../lock-window');
    lockWindow.startIdleWatch();
    browserWindows.broadcast('lock:state', lockStatus());
    return result;
  });

  handle('lock:disable', (event, payload) => {
    const result = lock.disable(payload && payload.password);
    if (result.ok) {
      const lockWindow = require('../lock-window');
      lockWindow.stopIdleWatch();
      browserWindows.broadcast('lock:state', lockStatus());
    }
    return result;
  });

  handle('lock:now', () => {
    const lockWindow = require('../lock-window');
    const result = lockWindow.lockNow();
    return result;
  });
}

module.exports = { id: "lock", channels: CHANNELS, register };
