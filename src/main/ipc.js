'use strict';

// The one place where main-process IPC is wired.
//
// Each feature module under src/main/features/ owns its channels: it declares
// them in CHANNELS and registers them in register(ctx). This file builds the
// shared context, claims the channels, and fails loudly at startup if a feature
// registers something it did not declare, declares something it does not
// register, or two features claim the same channel. See ARCHITECTURE.md.

const { ipcMain } = require('electron');
const features = require('./features');
const shared = require('./features/shared');

const owners = new Map(); // channel -> feature id

function wrap(channel, fn) {
  return async (event, payload) => {
    try {
      return await fn(event, payload || {});
    } catch (err) {
      console.error('[ipc] ' + channel + ' failed:', err && err.stack ? err.stack : err);
      return { ok: false, error: String((err && err.message) || err) };
    }
  };
}

function contextFor(feature) {
  const own = new Set();
  function claim(channel) {
    if (typeof channel !== 'string' || channel.indexOf(':') < 1) {
      throw new Error('[ipc] ' + feature.id + ' registered an invalid channel name: ' + channel);
    }
    if (owners.has(channel)) {
      throw new Error('[ipc] channel ' + channel + ' is registered twice: ' + owners.get(channel) + ' and ' + feature.id);
    }
    owners.set(channel, feature.id);
    own.add(channel);
  }
  return Object.assign({}, shared, {
    id: feature.id,
    handle(channel, fn) {
      claim(channel);
      ipcMain.handle(channel, wrap(channel, fn));
    },
    on(channel, fn) {
      claim(channel);
      ipcMain.on(channel, fn);
    },
    registered: () => own,
  });
}

function register() {
  for (const feature of features) {
    const ctx = contextFor(feature);
    feature.register(ctx);
    const declared = new Set(feature.channels);
    for (const channel of ctx.registered()) {
      if (!declared.has(channel)) {
        throw new Error('[ipc] ' + feature.id + ' registers ' + channel + ' without declaring it in CHANNELS');
      }
    }
    for (const channel of declared) {
      if (!ctx.registered().has(channel)) {
        throw new Error('[ipc] ' + feature.id + ' declares ' + channel + ' but never registers it');
      }
    }
  }
}

module.exports = {
  register,
  features: () => features.map((f) => f.id),
  channels: () => Array.from(owners.keys()),
  ownerOf: (channel) => owners.get(channel) || null,
};
