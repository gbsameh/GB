'use strict';

// Watches the response headers of every request in a session and keeps a short
// per-tab list of media candidates. This is what lets the download button fetch
// the real stream of a video instead of an ad or a preview.

const VIDEO_EXT_RE = /\.(mp4|m3u8|mpd|webm|mov)(\?|#|$)/i;
const AUDIO_EXT_RE = /\.(mp3|m4a|aac|ogg|oga|opus|wav|flac|weba)(\?|#|$)/i;
const MEDIA_EXT_RE = /\.(mp4|m3u8|mpd|webm|mov|mp3|m4a|aac|ogg|oga|opus|wav|flac|weba|m4s|ts)(\?|#|$)/i;
const SEGMENT_RE = /\.(ts|m4s)(\?|#|$)/i;
const MANIFEST_RE = /\.(m3u8|mpd)(\?|#|$)/i;
const MAX_PER_TAB = 24;

const mediaByWebContents = new Map();
const attachedSessions = new WeakSet();

function headerValue(headers, name) {
  if (!headers) return '';
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === name) {
      const value = headers[key];
      return String(Array.isArray(value) ? value[0] : value || '');
    }
  }
  return '';
}

function record(details) {
  const url = details.url || '';
  if (!/^https?:/i.test(url)) return;
  const isMedia = details.resourceType === 'media' || MEDIA_EXT_RE.test(url);
  if (!isMedia) return;
  const id = details.webContentsId;
  if (id == null) return;

  const size = Number(headerValue(details.responseHeaders, 'content-length')) || 0;
  const contentType = headerValue(details.responseHeaders, 'content-type');

  let list = mediaByWebContents.get(id);
  if (!list) {
    list = [];
    mediaByWebContents.set(id, list);
  }
  const existing = list.find((candidate) => candidate.url === url);
  if (existing) {
    if (size) existing.size = size;
    if (contentType) existing.contentType = contentType;
    existing.at = Date.now();
    return;
  }
  const kind = AUDIO_EXT_RE.test(url) || /^audio\//i.test(contentType || '') ? 'audio' : 'video';
  list.push({
    url,
    size,
    contentType,
    kind,
    resourceType: details.resourceType,
    at: Date.now(),
  });
  if (list.length > MAX_PER_TAB) list.shift();
}

function attach(ses) {
  if (!ses || attachedSessions.has(ses)) return;
  attachedSessions.add(ses);
  ses.webRequest.onHeadersReceived({ urls: ['<all_urls>'] }, (details, callback) => {
    try {
      record(details);
    } catch (err) {
      /* never break a request over bookkeeping */
    }
    // Pass the headers through untouched.
    callback({ responseHeaders: details.responseHeaders });
  });
}

function candidates(id) {
  return (mediaByWebContents.get(id) || []).slice();
}

// Best guess at the main video of a tab: real manifests and progressive files
// beat segments, bigger beats smaller.
function best(id, kind) {
  const wanted = kind === 'audio' ? 'audio' : 'video';
  const list = (mediaByWebContents.get(id) || []).filter(
    (candidate) => !SEGMENT_RE.test(candidate.url) && (candidate.kind || 'video') === wanted
  );
  if (!list.length) return null;
  const scored = list
    .map((candidate) => {
      let score = candidate.size || 0;
      if (MANIFEST_RE.test(candidate.url)) score = Math.max(score, 5e6);
      if (/\.mp4/i.test(candidate.url)) score += 1e6;
      if (candidate.resourceType === 'media') score += 5e5;
      if (!MANIFEST_RE.test(candidate.url) && candidate.size && candidate.size < 60000) score -= 5e5;
      return { candidate, score };
    })
    .sort((a, b) => b.score - a.score);
  return scored[0].candidate;
}

function forget(id) {
  if (id == null) return;
  mediaByWebContents.delete(id);
}

// A media element told us about itself (for example <audio src=...>), so we
// know about it even when the request came from the cache.
function recordManual(webContentsId, url, kind) {
  if (webContentsId == null || !/^https?:/i.test(url || '')) return;
  let list = mediaByWebContents.get(webContentsId);
  if (!list) {
    list = [];
    mediaByWebContents.set(webContentsId, list);
  }
  if (list.some((candidate) => candidate.url === url)) return;
  list.push({
    url,
    size: 0,
    contentType: '',
    kind: kind === 'audio' ? 'audio' : 'video',
    resourceType: 'element',
    at: Date.now(),
  });
  if (list.length > MAX_PER_TAB) list.shift();
}

function bestAudio(id) {
  return best(id, 'audio');
}

module.exports = { attach, record, recordManual, best, bestAudio, candidates, forget };
