'use strict';

// Save every image on a page at full resolution.
//
// The page is asked (in its own world, so it sees the real DOM) for the best
// URL of each image: src, the largest srcset candidate, <picture> sources, CSS
// background images and the usual lazy-load attributes. Main then saves each
// one through the session's download pipeline.

const fs = require('fs');
const path = require('path');

const settings = require('./settings');
const downloads = require('./downloads');
const { hostnameOf } = require('./urls');

const COLLECT_SCRIPT = `(() => {
  const MIN_W = MIN_W_VALUE;
  const MIN_H = MIN_H_VALUE;
  const seen = new Set();
  const out = [];
  const skipped = { small: 0, data: 0, icon: 0 };

  const abs = (value) => {
    try { return new URL(value, document.baseURI).href; } catch (err) { return ''; }
  };

  const bestFromSrcset = (srcset) => {
    if (!srcset) return '';
    let best = '';
    let bestSize = -1;
    for (const part of String(srcset).split(',')) {
      const bits = part.trim().split(/[ ]+/);
      if (!bits[0]) continue;
      const size = parseFloat(bits[1] || '1');
      if (Number.isFinite(size) && size > bestSize) { bestSize = size; best = bits[0]; }
    }
    return best;
  };

  const push = (url, width, height) => {
    const resolved = abs(url);
    if (!resolved || seen.has(resolved)) return;
    if (resolved.indexOf('data:') === 0) { skipped.data += 1; return; }
    if (width && height && (width < MIN_W || height < MIN_H)) { skipped.small += 1; return; }
    if (/\\.svg(\\?|#|$)/i.test(resolved)) { skipped.icon += 1; return; }
    seen.add(resolved);
    out.push({ url: resolved, width: width || 0, height: height || 0 });
  };

  for (const img of Array.from(document.images || [])) {
    const rect = img.getBoundingClientRect();
    const width = Math.round(img.naturalWidth || rect.width || 0);
    const height = Math.round(img.naturalHeight || rect.height || 0);
    const lazy = img.getAttribute('data-src') || img.getAttribute('data-original') || img.getAttribute('data-lazy-src') || '';
    const lazySet = img.getAttribute('data-srcset') || '';
    const candidate = bestFromSrcset(img.getAttribute('srcset') || lazySet) || lazy || img.currentSrc || img.src;
    push(candidate, width, height);
    const picture = img.closest ? img.closest('picture') : null;
    if (picture) {
      for (const source of Array.from(picture.querySelectorAll('source'))) {
        push(bestFromSrcset(source.getAttribute('srcset')) || source.getAttribute('src') || '', width, height);
      }
    }
  }

  const all = document.querySelectorAll('*');
  for (let i = 0; i < all.length && i < 4000; i += 1) {
    const style = getComputedStyle(all[i]);
    const bg = style.backgroundImage;
    if (!bg || bg === 'none' || bg.indexOf('url(') === -1) continue;
    const match = /url\\((['"]?)(.*?)\\1\\)/.exec(bg);
    if (!match) continue;
    const rect = all[i].getBoundingClientRect();
    push(match[2], Math.round(rect.width), Math.round(rect.height));
  }

  return { images: out, skipped };
})()`;

const jobs = new Map();

function baseDir() {
  const configured = settings.get('images.dir');
  if (configured && typeof configured === 'string') {
    try {
      if (fs.existsSync(configured) && fs.statSync(configured).isDirectory()) return configured;
    } catch (err) {
      /* fall back */
    }
  }
  return path.join(downloads.downloadsDir(), 'GB Images');
}

function folderFor(host) {
  const safe = String(host || 'page').replace(/[^a-z0-9._-]+/gi, '-').slice(0, 60) || 'page';
  return path.join(baseDir(), safe);
}

function filenameFor(url, index) {
  let name = 'image';
  let ext = '.jpg';
  try {
    const parsed = new URL(url);
    const base = path.basename(parsed.pathname) || 'image';
    const dot = base.lastIndexOf('.');
    if (dot > 0) {
      name = base.slice(0, dot);
      ext = base.slice(dot);
    } else {
      name = base;
    }
    if (!/^\.(jpe?g|png|webp|gif|avif|bmp|svg)$/i.test(ext)) ext = '.jpg';
  } catch (err) {
    /* keep the defaults */
  }
  name = name.replace(/[^a-z0-9._-]+/gi, '-').slice(0, 80) || 'image';
  return name + '-' + index + ext.toLowerCase();
}

function types() {
  const list = settings.get('images.types');
  if (!Array.isArray(list) || !list.length) return ['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif'];
  return list.map((item) => String(item).toLowerCase().replace(/^\./, ''));
}

function allowedByType(url) {
  const list = types();
  const match = /\.([a-z0-9]{2,5})(\?|#|$)/i.exec(url);
  if (!match) return true;
  return list.indexOf(match[1].toLowerCase()) !== -1;
}

async function collect(webContents) {
  const minW = Number(settings.get('images.minWidth')) || 100;
  const minH = Number(settings.get('images.minHeight')) || 100;
  const script = COLLECT_SCRIPT.replace('MIN_W_VALUE', String(minW)).replace('MIN_H_VALUE', String(minH));
  try {
    const result = await webContents.executeJavaScript(script, true);
    if (!result || !Array.isArray(result.images)) return { images: [], skipped: {} };
    return { images: result.images.filter((item) => allowedByType(item.url)), skipped: result.skipped || {} };
  } catch (err) {
    return { images: [], skipped: {}, error: String((err && err.message) || err) };
  }
}

function stateFor(webContentsId) {
  const job = jobs.get(webContentsId);
  if (!job) {
    return { active: false, found: 0, saved: 0, failed: 0, dir: baseDir(), watching: false, intervalSec: 0 };
  }
  return {
    active: !job.cancelled,
    found: job.found,
    saved: job.saved,
    failed: job.failed,
    dir: job.dir,
    watching: !!job.timer,
    intervalSec: job.intervalSec,
    cancelled: job.cancelled,
  };
}

async function save(entry, webContents, options) {
  const opts = options || {};
  let job = jobs.get(webContents.id);
  if (!job) {
    job = {
      found: 0,
      saved: 0,
      failed: 0,
      urls: new Set(),
      cancelled: false,
      timer: null,
      intervalSec: 0,
      dir: '',
      counter: 0,
    };
    jobs.set(webContents.id, job);
  }
  job.cancelled = false;

  const tab = entry.tabs.active();
  const host = tab ? tab.host : hostnameOf(webContents.getURL());
  job.dir = folderFor(host);
  try {
    fs.mkdirSync(job.dir, { recursive: true });
  } catch (err) {
    return { ok: false, code: 'NO_FOLDER', message: String((err && err.message) || err) };
  }

  const result = await collect(webContents);
  let added = 0;
  for (const image of result.images) {
    if (job.cancelled) break;
    if (job.urls.has(image.url)) continue;
    job.urls.add(image.url);
    job.found += 1;
    added += 1;
    job.counter += 1;
    const target = path.join(job.dir, filenameFor(image.url, job.counter));
    downloads.queueSave(image.url, target);
    try {
      webContents.downloadURL(image.url);
    } catch (err) {
      job.failed += 1;
    }
  }

  if (opts.intervalSec && !job.timer) {
    job.intervalSec = Math.max(5, Number(opts.intervalSec) || 30);
    job.timer = setInterval(() => {
      if (job.cancelled) return;
      save(entry, webContents, {}).catch(() => {});
    }, job.intervalSec * 1000);
  }

  return { ok: true, added, dir: job.dir, state: stateFor(webContents.id), skipped: result.skipped };
}

function saveSelection(entry, webContents, urls) {
  const job = jobs.get(webContents.id) || {
    found: 0,
    saved: 0,
    failed: 0,
    urls: new Set(),
    cancelled: false,
    timer: null,
    intervalSec: 0,
    dir: '',
    counter: 0,
  };
  jobs.set(webContents.id, job);
  const tab = entry.tabs.active();
  const host = tab ? tab.host : hostnameOf(webContents.getURL());
  job.dir = folderFor(host);
  try {
    fs.mkdirSync(job.dir, { recursive: true });
  } catch (err) {
    return { ok: false, code: 'NO_FOLDER', message: String((err && err.message) || err) };
  }
  let added = 0;
  for (const url of urls || []) {
    if (typeof url !== 'string' || !/^https?:/i.test(url)) continue;
    job.found += 1;
    added += 1;
    job.counter += 1;
    const target = path.join(job.dir, filenameFor(url, job.counter));
    downloads.queueSave(url, target);
    try {
      webContents.downloadURL(url);
    } catch (err) {
      job.failed += 1;
    }
  }
  return { ok: true, added, dir: job.dir, state: stateFor(webContents.id) };
}

function cancel(webContentsId) {
  const job = jobs.get(webContentsId);
  if (!job) return { ok: false };
  job.cancelled = true;
  if (job.timer) clearInterval(job.timer);
  job.timer = null;
  return { ok: true, state: stateFor(webContentsId) };
}

function stopWatch(webContentsId) {
  const job = jobs.get(webContentsId);
  if (!job || !job.timer) return { ok: false };
  clearInterval(job.timer);
  job.timer = null;
  job.intervalSec = 0;
  return { ok: true, state: stateFor(webContentsId) };
}

function forget(webContentsId) {
  const job = jobs.get(webContentsId);
  if (!job) return;
  if (job.timer) clearInterval(job.timer);
  jobs.delete(webContentsId);
}

function observeSave(info) {
  if (!info || !info.queued) return;
  for (const job of jobs.values()) {
    if (info.path && job.dir && info.path.indexOf(job.dir) === 0) {
      if (info.state === 'completed') job.saved += 1;
      else job.failed += 1;
    }
  }
}

module.exports = { save, saveSelection, cancel, stopWatch, forget, observeSave, stateFor, baseDir, collect };
