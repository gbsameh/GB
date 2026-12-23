'use strict';

// Reads electron-updater's own log lines and turns them into facts the app can
// show. It is the only way to know, from outside the library, whether the
// differential path was taken and how many bytes it actually cost: the library
// reports both only in its log.
//
// Kept free of Electron imports so it can be tested on its own
// (see scripts/test-update-log.js).

// "Full: 123,102.36 KB, To download: 3,200.12 KB (3%)"
const PLAN_RE = /Full:\s*([\d,.]+)\s*KB,\s*To download:\s*([\d,.]+)\s*KB\s*\((\d+)%\)/;
// 'Download block maps (old: "https://...blockmap", new: https://...blockmap)'
const BLOCKMAPS_RE = /Download block maps \(old:\s*"?([^",]*)"?,?\s*new:\s*"?([^")]*)"?\s*\)/;
// "Differential download: https://..."
const DIFFERENTIAL_RE = /Differential download:\s*(\S+)/;
// "Cannot download differentially, fallback to full download: <stack>"
const FALLBACK_RE = /Cannot download differentially, fallback to full download:?\s*([\s\S]*)/;

function number(text) {
  const value = Number(String(text || '').replace(/,/g, ''));
  return Number.isFinite(value) ? value : 0;
}

// One log line in, one small fact out (or null when the line says nothing we
// use). Callers merge the fact into their state.
function parse(line) {
  const text = String(line || '');
  if (!text) return null;

  const plan = PLAN_RE.exec(text);
  if (plan) {
    return {
      kind: 'plan',
      fullBytes: Math.round(number(plan[1]) * 1024),
      downloadBytes: Math.round(number(plan[2]) * 1024),
      percent: number(plan[3]),
    };
  }

  const blockmaps = BLOCKMAPS_RE.exec(text);
  if (blockmaps) {
    return {
      kind: 'blockmaps',
      oldUrl: String(blockmaps[1] || '').trim(),
      newUrl: String(blockmaps[2] || '').trim(),
    };
  }

  const fallback = FALLBACK_RE.exec(text);
  if (fallback) {
    const firstLine = String(fallback[1] || '')
      .split('\n')[0]
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 240);
    return { kind: 'fallback', reason: firstLine || 'differential-unavailable' };
  }

  const differential = DIFFERENTIAL_RE.exec(text);
  if (differential) {
    return { kind: 'differential', url: String(differential[1] || '').trim() };
  }

  return null;
}

module.exports = { parse };
