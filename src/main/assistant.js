'use strict';

// The sidebar assistant.
//
// There is no model inside the app, so the user brings their own: an
// OpenAI-compatible endpoint, a model name and a key. The key is encrypted with
// the OS keychain (Electron safeStorage), the same rule as the password store:
// if the OS cannot encrypt, GB refuses to store the key rather than writing it
// in the clear.
//
// Nothing is sent anywhere until the user presses a button in the panel.

const { app, safeStorage } = require('electron');
const fs = require('fs');
const https = require('https');
const http = require('http');
const path = require('path');

const settings = require('./settings');
const translate = require('./translate');

const TIMEOUT_MS = 60000;
const MAX_PAGE_CHARS = 12000;

let cachedKey = null;
let keyLoaded = false;

function config() {
  const stored = settings.get('assistant') || {};
  return {
    endpoint: String(stored.endpoint || 'https://api.openai.com/v1').replace(/\/+$/, ''),
    model: String(stored.model || 'gpt-4o-mini'),
    hidden: stored.hidden === true,
  };
}

function keyFile() {
  try {
    return path.join(app.getPath('userData'), 'assistant.key');
  } catch (err) {
    return path.join(app.getPath('home'), '.gb-assistant.key');
  }
}

function encryptionAvailable() {
  try {
    if (!safeStorage || !safeStorage.isEncryptionAvailable()) return false;
    if (process.platform === 'linux' && typeof safeStorage.getSelectedStorageBackend === 'function') {
      if (String(safeStorage.getSelectedStorageBackend() || '') === 'basic_text') return false;
    }
    return true;
  } catch (err) {
    return false;
  }
}

function loadKey() {
  if (keyLoaded) return cachedKey;
  keyLoaded = true;
  cachedKey = '';
  try {
    const buffer = fs.readFileSync(keyFile());
    if (!encryptionAvailable()) return cachedKey;
    cachedKey = safeStorage.decryptString(buffer) || '';
  } catch (err) {
    cachedKey = '';
  }
  return cachedKey;
}

function setKey(value) {
  const text = String(value || '').trim();
  if (!text) {
    try {
      fs.unlinkSync(keyFile());
    } catch (err) {
      /* already gone */
    }
    cachedKey = '';
    keyLoaded = true;
    return { ok: true, cleared: true };
  }
  if (!encryptionAvailable()) return { ok: false, error: 'no-encryption', reason: 'os-unavailable' };
  try {
    fs.writeFileSync(keyFile(), safeStorage.encryptString(text));
    cachedKey = text;
    keyLoaded = true;
    return { ok: true };
  } catch (err) {
    return { ok: false, error: 'write-failed' };
  }
}

function status() {
  const cfg = config();
  const key = loadKey();
  return {
    endpoint: cfg.endpoint,
    model: cfg.model,
    hidden: cfg.hidden,
    hasKey: !!key,
    encryptionAvailable: encryptionAvailable(),
    configured: !!key && !!cfg.endpoint && !!cfg.model,
  };
}

function requestJson(url, body, key) {
  return new Promise((resolve, reject) => {
    let parsed;
    try {
      parsed = new URL(url);
    } catch (err) {
      reject(new Error('bad endpoint'));
      return;
    }
    const client = parsed.protocol === 'http:' ? http : https;
    const payload = JSON.stringify(body);
    const req = client.request(
      parsed,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'content-length': Buffer.byteLength(payload),
          authorization: 'Bearer ' + key,
        },
      },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          if (res.statusCode && res.statusCode >= 400) {
            let message = 'HTTP ' + res.statusCode;
            try {
              const parsedError = JSON.parse(text);
              message = (parsedError.error && parsedError.error.message) || message;
            } catch (err) {
              /* keep the status code */
            }
            reject(new Error(message));
            return;
          }
          try {
            resolve(JSON.parse(text));
          } catch (err) {
            reject(new Error('bad response'));
          }
        });
      }
    );
    req.on('error', reject);
    req.setTimeout(TIMEOUT_MS, () => req.destroy(new Error('timeout')));
    req.write(payload);
    req.end();
  });
}

async function chat(messages) {
  const cfg = config();
  const key = loadKey();
  if (!key) return { ok: false, error: 'no-key' };
  try {
    const data = await requestJson(
      cfg.endpoint + '/chat/completions',
      { model: cfg.model, messages, temperature: 0.3, max_tokens: 700 },
      key
    );
    const choice = data && data.choices && data.choices[0];
    const text = choice && choice.message && choice.message.content;
    if (!text) return { ok: false, error: 'empty' };
    return { ok: true, text: String(text).trim() };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
}

function clip(text) {
  const value = String(text || '');
  return value.length > MAX_PAGE_CHARS ? value.slice(0, MAX_PAGE_CHARS) : value;
}

async function summarize(page) {
  const text = clip(page && page.text);
  if (!text.trim()) return { ok: false, error: 'no-text' };
  return chat([
    {
      role: 'system',
      content:
        'You summarise web pages for a browser sidebar. Answer in the language of the page unless the user asks otherwise. ' +
        'Give 5 short bullet points, then one sentence saying who the page is for. No preamble.',
    },
    { role: 'user', content: 'Page: ' + (page && page.url ? page.url : '') + '\n\n' + text },
  ]);
}

async function ask(page, question) {
  const text = clip(page && page.text);
  const prompt = String(question || '').trim();
  if (!prompt) return { ok: false, error: 'no-question' };
  return chat([
    {
      role: 'system',
      content:
        'You answer questions about the web page the user is reading. Use only that page. If the answer is not in the page, say so plainly in one sentence.',
    },
    { role: 'user', content: 'Page: ' + (page && page.url ? page.url : '') + '\n\n' + text + '\n\nQuestion: ' + prompt },
  ]);
}

// Reuses the translation provider that is already configured.
async function translateText(text) {
  const value = String(text || '').trim();
  if (!value) return { ok: false, error: 'no-text' };
  const target = translate.targetLang();
  const result = await translate.translateAll([value], target);
  const first = result.translations && result.translations[0];
  if (!first) return { ok: false, error: 'unavailable' };
  return { ok: true, text: first, target };
}

// Debug-only: GB_ASSIST_TEST puts the key in memory so the request path can be
// exercised on a machine with no keychain. Nothing is written to disk.
function setKeyInMemory(value) {
  cachedKey = String(value || '');
  keyLoaded = true;
  return { ok: !!cachedKey, memoryOnly: true };
}

module.exports = {
  status,
  config,
  summarize,
  ask,
  translateText,
  setKey,
  loadKey,
  encryptionAvailable,
  setKeyInMemory,
};
