'use strict';

// Page translation through a pluggable provider.
//
// There is no translation engine inside Electron, so the page text leaves the
// machine. Two kinds of provider are supported:
//   lingva - a free, public Lingva-style instance: GET /api/v1/{from}/{to}/{text}
//   libre  - a LibreTranslate-compatible server: POST /translate {q, source, target, api_key}
//
// Free public instances are rate-limited and sometimes down. When nothing
// answers we say so plainly instead of leaving half a page translated.

const https = require('https');
const http = require('http');

const settings = require('./settings');

const CACHE_LIMIT = 4000;
const PARALLEL = 3;
const TIMEOUT_MS = 12000;

const cache = new Map();

const DEFAULTS = {
  lingva: 'https://lingva.ml',
  libre: 'https://libretranslate.com',
};

function config() {
  const stored = settings.get('translate') || {};
  const provider = stored.provider === 'libre' ? 'libre' : 'lingva';
  return {
    enabled: stored.enabled !== false,
    provider,
    endpoint: String(process.env.GB_TRANSLATE_ENDPOINT || stored.endpoint || DEFAULTS[provider]).replace(/\/+$/, ''),
    apiKey: String(stored.apiKey || ''),
    target: String(stored.target || ''),
  };
}

function targetLang() {
  const configured = config().target;
  if (configured) return configured;
  return settings.get('language') === 'ar' ? 'ar' : 'en';
}

function requestText(options, body) {
  return new Promise((resolve, reject) => {
    const client = String(options.url).startsWith('http:') ? http : https;
    const req = client.request(options.url, options, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        if (res.statusCode && res.statusCode >= 400) {
          reject(new Error('HTTP ' + res.statusCode));
          return;
        }
        resolve(text);
      });
    });
    req.on('error', reject);
    req.setTimeout(TIMEOUT_MS, () => req.destroy(new Error('timeout')));
    if (body) req.write(body);
    req.end();
  });
}

function cacheKey(text, target) {
  const cfg = config();
  return cfg.provider + '|' + cfg.endpoint + '|' + target + '|' + text;
}

async function translateOne(text, target) {
  const cfg = config();
  const key = cacheKey(text, target);
  if (cache.has(key)) return cache.get(key);

  let translated = '';
  if (cfg.provider === 'libre') {
    const body = JSON.stringify({
      q: text,
      source: 'auto',
      target,
      format: 'text',
      api_key: cfg.apiKey || undefined,
    });
    const raw = await requestText(
      {
        method: 'POST',
        url: cfg.endpoint + '/translate',
        headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) },
      },
      body
    );
    translated = String(JSON.parse(raw).translatedText || '');
  } else {
    const url = cfg.endpoint + '/api/v1/auto/' + encodeURIComponent(target) + '/' + encodeURIComponent(text);
    const raw = await requestText({ method: 'GET', url, headers: { accept: 'application/json' } });
    translated = String(JSON.parse(raw).translation || '');
  }

  if (!translated) throw new Error('empty translation');
  if (cache.size > CACHE_LIMIT) cache.clear();
  cache.set(key, translated);
  return translated;
}

async function translateAll(texts, target) {
  const list = Array.isArray(texts) ? texts.slice(0, 600) : [];
  const out = new Array(list.length).fill('');
  let failures = 0;
  let index = 0;

  const worker = async () => {
    while (index < list.length) {
      const current = index;
      index += 1;
      const text = list[current];
      if (!text || !text.trim()) continue;
      try {
        out[current] = await translateOne(text, target);
      } catch (err) {
        failures += 1;
        out[current] = '';
      }
    }
  };

  await Promise.all(Array.from({ length: Math.min(PARALLEL, list.length || 1) }, worker));
  return { translations: out, failures, total: list.length };
}

function status() {
  const cfg = config();
  return {
    enabled: cfg.enabled,
    provider: cfg.provider,
    endpoint: cfg.endpoint,
    hasKey: !!cfg.apiKey,
    target: targetLang(),
    free: cfg.provider === 'lingva',
  };
}

module.exports = { translateAll, status, config, targetLang, DEFAULTS };
