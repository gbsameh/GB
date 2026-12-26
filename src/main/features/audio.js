'use strict';

// The audio mixer: a level and a mute switch per tab, one master level, a level
// remembered per site, and an optional normalization toggle. The numbers live in
// audio.js; the panel and the shortcuts are here.

const audio = require('../audio');

const CHANNELS = [
  'audio:state',
  'audio:list',
  'audio:set-tab',
  'audio:toggle-mute',
  'audio:set-master',
  'audio:set-normalize',
  'audio:forget-site',
];

function register(ctx) {
  const { handle, entryOf } = ctx;

  audio.install();

  function contentsFor(entry, tabId) {
    if (!entry) return null;
    const id = tabId === undefined || tabId === null ? entry.tabs.activeId : Number(tabId);
    return entry.tabs.contentsOf(id);
  }

  function stateFor(contents) {
    if (!contents) return null;
    return audio.snapshot(contents);
  }

  handle('audio:state', (event, payload) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false, error: 'no-window' };
    const contents = contentsFor(entry, payload && payload.tabId);
    return { ok: true, audio: stateFor(contents), master: audio.master(), normalize: audio.normalize() };
  });

  handle('audio:list', (event) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false, error: 'no-window' };
    const tabs = entry.tabs.state().tabs.map((tab) => {
      const contents = entry.tabs.contentsOf(tab.id);
      const snapshot = contents ? audio.snapshot(contents) : null;
      return {
        id: tab.id,
        title: tab.title,
        host: tab.host,
        favicon: tab.favicon,
        active: tab.id === entry.tabs.activeId,
        sleeping: !!tab.sleeping,
        audible: snapshot ? snapshot.audible : false,
        volume: snapshot ? snapshot.volume : 1,
        muted: snapshot ? snapshot.muted : false,
      };
    });
    return { ok: true, tabs: tabs, master: audio.master(), normalize: audio.normalize() };
  });

  handle('audio:set-tab', (event, payload) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false, error: 'no-window' };
    const contents = contentsFor(entry, payload && payload.tabId);
    if (!contents) return { ok: false, error: 'no-tab' };
    let snapshot = audio.snapshot(contents);
    if (payload && payload.volume !== undefined) snapshot = audio.snapshot(contents) && audio.setVolume(contents, payload.volume);
    if (payload && payload.muted !== undefined) {
      audio.setMuted(contents, payload.muted === true);
      snapshot = audio.snapshot(contents);
    }
    return { ok: true, audio: snapshot };
  });

  handle('audio:toggle-mute', (event, payload) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false, error: 'no-window' };
    const contents = contentsFor(entry, payload && payload.tabId);
    if (!contents) return { ok: false, error: 'no-tab' };
    audio.toggleMuted(contents);
    return { ok: true, audio: audio.snapshot(contents) };
  });

  handle('audio:set-master', (event, payload) => {
    const master = audio.setMaster(payload && payload.volume);
    return { ok: true, master: master };
  });

  handle('audio:set-normalize', (event, payload) => {
    const enabled = audio.setNormalize(payload && payload.enabled === true);
    return { ok: true, normalize: enabled };
  });

  handle('audio:forget-site', (event, payload) => {
    audio.forget(String((payload && payload.host) || ''));
    return { ok: true };
  });
}

module.exports = { id: 'audio', channels: CHANNELS, register };
