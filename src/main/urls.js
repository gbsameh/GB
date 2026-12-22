'use strict';

// Turns whatever the user typed into a URL, or into a search query.

const config = require('./config');

const SAFE_SCHEMES = new Set(['http:', 'https:', 'about:', 'gb:']);

function hostnameOf(url) {
  try {
    const parsed = new URL(String(url || ''));
    return parsed.hostname || '';
  } catch (err) {
    return '';
  }
}

function looksLikeAddress(text) {
  if (/\s/.test(text)) return false;
  if (/^localhost(:\d+)?(\/.*)?$/i.test(text)) return true;
  if (/^\d{1,3}(\.\d{1,3}){3}(:\d+)?(\/.*)?$/.test(text)) return true;
  if (/^\[[0-9a-f:]+\](:\d+)?(\/.*)?$/i.test(text)) return true;
  // a dotted host with a real-looking TLD, optional port, path, query or hash
  return /^[^\s/?#@:]+(\.[^\s/?#@:]+)+(:\d+)?([/?#].*)?$/i.test(text);
}

// Returns { url, isSearch, query } or null when there is nothing to do.
function resolveInput(rawInput) {
  const text = String(rawInput == null ? '' : rawInput).trim();
  if (!text) return null;

  // A pasted address with a scheme we trust is used as-is.
  const schemeMatch = /^([a-z][a-z0-9+.-]*):/i.exec(text);
  if (schemeMatch) {
    const scheme = schemeMatch[1].toLowerCase() + ':';
    if (SAFE_SCHEMES.has(scheme)) {
      return { url: text, isSearch: false, query: '' };
    }
    if (scheme === 'file:') {
      return { url: text, isSearch: false, query: '' };
    }
    // javascript:, data:, and anything exotic become a search instead of
    // being executed in the page.
  }

  if (looksLikeAddress(text)) {
    return { url: 'https://' + text, isSearch: false, query: '' };
  }

  return {
    url: config.SEARCH_URL + encodeURIComponent(text),
    isSearch: true,
    query: text,
  };
}

function isSecure(url) {
  try {
    const parsed = new URL(String(url || ''));
    return parsed.protocol === 'https:' || parsed.protocol === 'about:' || parsed.protocol === 'file:';
  } catch (err) {
    return false;
  }
}

module.exports = { resolveInput, hostnameOf, isSecure, looksLikeAddress };
