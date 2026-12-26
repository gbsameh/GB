'use strict';

// Password vault: status, unlock, save a captured login, autofill answers.

const browserWindows = require('../browser-window');
const tor = require('../tor');
const vault = require('../vault');

// The channels this feature owns. The registry refuses to start if the code
// below registers anything else, or if another feature claims one of these.
const CHANNELS = [
  'vault:status',
  'vault:fill',
  'vault:submit',
  'vault:save-pending',
  'vault:dismiss',
  'vault:list',
  'vault:reveal',
  'vault:update',
  'vault:remove',
  'vault:generate',
];

// A login the page asked us to remember, waiting for the user's yes or no.
// It belongs to this feature; no other module reads it.
let pendingLogin = null;

function register(ctx) {
  const { entryOf, handle } = ctx;

  handle('vault:status', () => ({ ok: true, vault: vault.status() }));

  handle('vault:fill', (event, payload) => {
    const entry = entryOf(event);
    if (!entry || entry.incognito || entry.tor) return { ok: false, error: 'private-window' };
    const origin = vault.originOf(payload && payload.url ? payload.url : payload && payload.origin);
    const credential = vault.match(origin);
    if (!credential) return { ok: false, error: 'none' };
    return { ok: true, credential: { username: credential.username, password: credential.password } };
  });

  handle('vault:submit', (event, payload) => {
    const entry = entryOf(event);
    if (!entry || entry.incognito || entry.tor) return { ok: false, error: 'private-window' };
    const origin = vault.originOf(payload && payload.url ? payload.url : payload && payload.origin);
    if (!origin || !payload || !payload.password) return { ok: false, error: 'incomplete' };
    pendingLogin = {
      origin,
      url: String((payload && payload.url) || origin),
      username: String((payload && payload.username) || ''),
      password: String(payload.password),
      signup: !!(payload && payload.signup),
      at: Date.now(),
    };
    for (const item of browserWindows.windows.values()) {
      if (item.win.isDestroyed()) continue;
      browserWindows.send(item, 'vault:offer', {
        origin,
        username: pendingLogin.username,
        available: vault.available(),
        reason: vault.reason(),
      });
    }
    return { ok: true };
  });

  handle('vault:save-pending', () => {
    if (!pendingLogin) return { ok: false, error: 'nothing-pending' };
    const result = vault.save(pendingLogin);
    pendingLogin = null;
    return result;
  });

  handle('vault:dismiss', () => {
    pendingLogin = null;
    return { ok: true };
  });

  handle('vault:list', () => ({ ok: true, vault: vault.status(), entries: vault.list() }));

  handle('vault:reveal', (event, payload) => {
    const revealed = vault.reveal(payload && payload.id);
    return revealed ? { ok: true, entry: revealed } : { ok: false };
  });

  handle('vault:update', (event, payload) =>
    vault.update(payload && payload.id, { username: payload && payload.username, password: payload && payload.password })
  );

  handle('vault:remove', (event, payload) => vault.remove(payload && payload.id));

  handle('vault:generate', (event, payload) => ({ ok: true, password: vault.generate(payload && payload.length) }));
}

module.exports = { id: "vault", channels: CHANNELS, register };
