'use strict';

// The download queue: ordering, a concurrency limit, pause/resume, retry, and
// persistence across restarts. The actual work still goes through downloads.js,
// which runs yt-dlp with --continue, so a paused download resumes where it
// stopped instead of starting over.

const settings = require('./settings');
const downloads = require('./downloads');

const MAX_ITEMS = 200;

let items = [];
let nextId = 1;
let loaded = false;
let saveTimer = null;
const listeners = [];

function concurrency() {
  const value = Number(settings.get('downloads.concurrency'));
  return Number.isFinite(value) && value >= 1 ? Math.min(5, Math.floor(value)) : 2;
}

function onChange(fn) {
  if (typeof fn === 'function') listeners.push(fn);
}

function emit() {
  const snapshot = state();
  for (const fn of listeners) {
    try {
      fn(snapshot);
    } catch (err) {
      /* a listener must never break the queue */
    }
  }
}

function serialise() {
  return items.slice(0, MAX_ITEMS).map((item) => ({
    id: item.id,
    url: item.url,
    quality: item.quality,
    title: item.title,
    sourcePage: item.sourcePage,
    status: item.status,
    path: item.path,
    error: item.error,
    downloaded: item.downloaded,
    total: item.total,
    addedAt: item.addedAt,
    interrupted: item.interrupted,
  }));
}

function save() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    settings.set('downloads.queue', serialise());
  }, 500);
  if (saveTimer.unref) saveTimer.unref();
}

function load() {
  if (loaded) return;
  loaded = true;
  const stored = settings.get('downloads.queue');
  if (!Array.isArray(stored)) return;
  items = stored
    .filter((item) => item && typeof item.url === 'string')
    .slice(0, MAX_ITEMS)
    .map((item) => {
      const wasRunning = item.status === 'running';
      return {
        id: Number(item.id) || nextId++,
        url: item.url,
        quality: item.quality || 'best',
        title: item.title || item.url,
        sourcePage: item.sourcePage || '',
        status: wasRunning ? 'paused' : item.status || 'queued',
        path: item.path || '',
        error: item.error || '',
        downloaded: Number(item.downloaded) || 0,
        total: Number(item.total) || 0,
        speed: 0,
        eta: null,
        percent: 0,
        addedAt: Number(item.addedAt) || Date.now(),
        interrupted: wasRunning || !!item.interrupted,
        ytdlpJobId: null,
        pausedByUser: false,
      };
    });
  nextId = items.reduce((max, item) => Math.max(max, item.id), 0) + 1;
}

function publicItem(item) {
  return {
    id: item.id,
    url: item.url,
    title: item.title,
    quality: item.quality,
    sourcePage: item.sourcePage,
    status: item.status,
    path: item.path,
    error: item.error,
    percent: item.percent,
    downloaded: item.downloaded,
    total: item.total,
    speed: item.speed,
    eta: item.eta,
    addedAt: item.addedAt,
    interrupted: item.interrupted,
  };
}

function state() {
  load();
  return {
    items: items.map(publicItem),
    concurrency: concurrency(),
    active: items.filter((item) => item.status === 'running').length,
    finished: items.filter((item) => item.status === 'done').length,
    failed: items.filter((item) => item.status === 'failed').length,
    queued: items.filter((item) => item.status === 'queued').length,
    interrupted: items.filter((item) => item.interrupted && item.status !== 'done').length,
  };
}

function find(itemId) {
  load();
  return items.find((item) => item.id === Number(itemId)) || null;
}

function pump() {
  load();
  let running = items.filter((item) => item.status === 'running').length;
  const limit = concurrency();
  for (const item of items) {
    if (running >= limit) break;
    if (item.status !== 'queued') continue;
    startItem(item);
    running += 1;
  }
}

function startItem(item) {
  item.status = 'running';
  item.error = '';
  item.percent = 0;
  emit();

  const result = downloads.start({ url: item.url, quality: item.quality }, (event) => {
    if (!event || event.type === 'started') return;
    if (event.type === 'progress') {
      item.percent = event.percent != null ? event.percent : item.percent;
      item.downloaded = event.downloaded || item.downloaded;
      item.total = event.total || item.total;
      item.speed = event.speed || 0;
      item.eta = event.eta != null ? event.eta : null;
      save();
      emit();
      return;
    }
    if (event.type === 'done') {
      item.status = 'done';
      item.path = event.path || item.path;
      item.percent = 100;
      item.interrupted = false;
      save();
      emit();
      pump();
      return;
    }
    if (event.type === 'failed') {
      item.status = 'failed';
      item.error = event.message || '';
      save();
      emit();
      pump();
      return;
    }
    if (event.type === 'cancelled') {
      item.status = item.pausedByUser ? 'paused' : 'canceled';
      item.pausedByUser = false;
      save();
      emit();
      pump();
    }
  });

  if (!result || result.ok === false) {
    // Missing binaries is a temporary state: the tools bootstrap may still be
    // fetching them, so the item goes back to the queue instead of failing.
    item.status = result && result.code === 'MISSING_BINARIES' ? 'queued' : 'failed';
    item.error = (result && (result.message || result.code)) || 'could not start';
    save();
    emit();
    return;
  }
  item.ytdlpJobId = result.jobId;
  save();
  emit();
}

function add(input) {
  load();
  const url = String((input && input.url) || '');
  if (!/^https?:\/\//i.test(url)) return { ok: false, error: 'bad-url' };
  const item = {
    id: nextId,
    url,
    quality: String((input && input.quality) || 'best'),
    title: String((input && input.title) || url),
    sourcePage: String((input && input.sourcePage) || ''),
    status: 'queued',
    path: '',
    error: '',
    downloaded: 0,
    total: 0,
    speed: 0,
    eta: null,
    percent: 0,
    addedAt: Date.now(),
    interrupted: false,
    ytdlpJobId: null,
    pausedByUser: false,
  };
  nextId += 1;
  items.unshift(item);
  if (items.length > MAX_ITEMS) items.length = MAX_ITEMS;
  save();
  emit();
  pump();
  return { ok: true, id: item.id };
}

function pause(itemId) {
  const item = find(itemId);
  if (!item) return { ok: false, error: 'missing' };
  if (item.status === 'running' && item.ytdlpJobId != null) {
    item.pausedByUser = true;
    downloads.cancel(item.ytdlpJobId);
    return { ok: true };
  }
  if (item.status === 'queued') {
    item.status = 'paused';
    save();
    emit();
    return { ok: true };
  }
  return { ok: false, error: 'not-running' };
}

function resume(itemId) {
  const item = find(itemId);
  if (!item) return { ok: false, error: 'missing' };
  if (item.status === 'running') return { ok: true };
  item.status = 'queued';
  item.interrupted = false;
  item.error = '';
  save();
  emit();
  pump();
  return { ok: true };
}

function cancel(itemId) {
  const item = find(itemId);
  if (!item) return { ok: false, error: 'missing' };
  if (item.status === 'running' && item.ytdlpJobId != null) {
    item.pausedByUser = false;
    downloads.cancel(item.ytdlpJobId);
    return { ok: true };
  }
  item.status = 'canceled';
  save();
  emit();
  pump();
  return { ok: true };
}

function retry(itemId) {
  const item = find(itemId);
  if (!item) return { ok: false, error: 'missing' };
  item.status = 'queued';
  item.error = '';
  item.percent = 0;
  save();
  emit();
  pump();
  return { ok: true };
}

function reorder(itemId, index) {
  const item = find(itemId);
  if (!item) return { ok: false, error: 'missing' };
  const from = items.indexOf(item);
  items.splice(from, 1);
  const to = Math.max(0, Math.min(items.length, Number(index)));
  items.splice(to, 0, item);
  save();
  emit();
  return { ok: true };
}

function clearCompleted() {
  load();
  const before = items.length;
  items = items.filter((item) => item.status !== 'done' && item.status !== 'canceled');
  save();
  emit();
  return { ok: true, removed: before - items.length };
}

function remove(itemId) {
  load();
  const item = find(itemId);
  if (!item) return { ok: false, error: 'missing' };
  if (item.status === 'running' && item.ytdlpJobId != null) downloads.cancel(item.ytdlpJobId);
  items = items.filter((entry) => entry !== item);
  save();
  emit();
  return { ok: true };
}

function resumeInterrupted() {
  load();
  let count = 0;
  for (const item of items) {
    if (item.interrupted && (item.status === 'paused' || item.status === 'queued')) {
      item.status = 'queued';
      item.interrupted = false;
      count += 1;
    }
  }
  save();
  emit();
  pump();
  return { ok: true, count };
}

function flush() {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  settings.set('downloads.queue', serialise());
}

module.exports = {
  add,
  pause,
  resume,
  cancel,
  retry,
  reorder,
  remove,
  clearCompleted,
  resumeInterrupted,
  state,
  onChange,
  flush,
  find,
};
