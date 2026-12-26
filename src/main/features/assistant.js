'use strict';

// Local assistant panel: read the page, ask, apply a change.

const assistant = require('../assistant');
const config = require('../config');
const settings = require('../settings');
const settingsWindow = require('../settings-window');
const translate = require('../translate');

// The channels this feature owns. The registry refuses to start if the code
// below registers anything else, or if another feature claims one of these.
const CHANNELS = [
  'assistant:status',
  'assistant:toggle',
  'assistant:close',
  'assistant:open-settings',
  'assistant:config',
  'assistant:summarize',
  'assistant:ask',
  'assistant:selection',
  'assistant:translate',
];

function register(ctx) {
  const { entryOf, handle, readActivePage, readActiveSelection } = ctx;

  handle('assistant:status', () => ({ ok: true, assistant: assistant.status() }));

  handle('assistant:toggle', (event) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false };
    return entry.tabs.togglePanel();
  });

  handle('assistant:close', (event) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false };
    return entry.tabs.closePanel();
  });

  handle('assistant:open-settings', (event) => {
    const entry = entryOf(event);
    if (entry) settingsWindow.open(entry);
    return { ok: !!entry };
  });

  handle('assistant:config', (event, payload) => {
    const stored = settings.get('assistant') || {};
    const next = Object.assign({}, stored);
    if (payload && typeof payload.endpoint === 'string') next.endpoint = payload.endpoint.trim();
    if (payload && typeof payload.model === 'string') next.model = payload.model.trim();
    if (payload && typeof payload.hidden === 'boolean') next.hidden = payload.hidden;
    settings.set('assistant', next);
    let keyResult = null;
    if (payload && typeof payload.key === 'string') keyResult = assistant.setKey(payload.key);
    return { ok: true, assistant: assistant.status(), key: keyResult };
  });

  handle('assistant:summarize', async (event) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false, error: 'no-window' };
    const page = await readActivePage(entry);
    return assistant.summarize(page);
  });

  handle('assistant:ask', async (event, payload) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false, error: 'no-window' };
    const page = await readActivePage(entry);
    return assistant.ask(page, payload && payload.question);
  });

  handle('assistant:selection', async (event) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false, error: 'no-window' };
    const text = await readActiveSelection(entry);
    return { ok: !!text, text };
  });

  handle('assistant:translate', async (event) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false, error: 'no-window' };
    const text = await readActiveSelection(entry);
    if (!text) return { ok: false, error: 'no-text' };
    return assistant.translateText(text);
  });
}

module.exports = { id: "assistant", channels: CHANNELS, register };
