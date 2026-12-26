'use strict';

// What GB actually costs: memory of its own processes, and disk in its profile.
//
// Measured, not estimated. Memory comes from Electron's own per-process numbers,
// so nothing else on the machine can skew it. Disk is a walk of the profile
// folders GB owns, with the caches listed separately from the things the user
// would miss if they were deleted.

const { app, session } = require('electron');
const fs = require('fs');
const path = require('path');

// Chromium's own cache folders, in the profile.
const CACHE_DIRS = ['Cache', 'Code Cache', 'GPUCache', 'GPUPersistentCache', 'Service Worker', 'DawnCache', 'ShaderCache'];
// Folders that hold what the user asked to keep. Never trimmed automatically.
const KEEP_DIRS = ['Local Storage', 'Session Storage', 'IndexedDB', 'databases', 'filters', 'tools'];

function profileDir() {
  try {
    return app.getPath('userData');
  } catch (err) {
    return '';
  }
}

function dirSize(dir) {
  let total = 0;
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (err) {
    return 0;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    try {
      if (entry.isDirectory()) total += dirSize(full);
      else if (entry.isFile()) total += fs.statSync(full).size;
    } catch (err) {
      /* a file that vanished mid-walk counts for nothing */
    }
  }
  return total;
}

function mb(bytes) {
  return Math.round((bytes / (1024 * 1024)) * 10) / 10;
}

// Memory of GB's own processes only, from Electron's metrics. Electron reports
// workingSetSize in kilobytes on every platform, so it is converted once, here.
function memory() {
  let total = 0;
  const byType = {};
  let processes = 0;
  const list = [];
  try {
    for (const metric of app.getAppMetrics()) {
      const kb = (metric.memory && metric.memory.workingSetSize) || 0;
      total += kb;
      processes += 1;
      const type = metric.type || 'other';
      byType[type] = (byType[type] || 0) + kb;
      list.push({
        pid: metric.pid,
        type,
        mb: Math.round((kb / 1024) * 10) / 10,
        cpu: metric.cpu && Number.isFinite(metric.cpu.percentCPUUsage) ? Math.round(metric.cpu.percentCPUUsage * 10) / 10 : 0,
      });
    }
  } catch (err) {
    return { totalMb: 0, byType: {}, processes: 0, list: [] };
  }
  const out = {};
  for (const [type, kb] of Object.entries(byType)) out[type] = Math.round((kb / 1024) * 10) / 10;
  list.sort((a, b) => b.mb - a.mb);
  return { totalMb: Math.round((total / 1024) * 10) / 10, byType: out, processes: processes, list };
}

function disk() {
  const root = profileDir();
  if (!root) return { totalMb: 0, cacheMb: 0, keepMb: 0, toolsMb: 0, caches: {} };
  const caches = {};
  let cacheTotal = 0;
  for (const name of CACHE_DIRS) {
    const size = dirSize(path.join(root, name));
    if (!size) continue;
    caches[name] = mb(size);
    cacheTotal += size;
  }
  let keepTotal = 0;
  for (const name of KEEP_DIRS) keepTotal += dirSize(path.join(root, name));
  const toolsBytes = dirSize(path.join(root, 'tools'));
  return {
    totalMb: mb(dirSize(root)),
    cacheMb: mb(cacheTotal),
    keepMb: mb(keepTotal),
    toolsMb: mb(toolsBytes),
    caches: caches,
  };
}

// Clear the caches GB can rebuild for free. Nothing the user asked to keep is
// touched: bookmarks, history, settings, read later, workspaces and the
// downloaded tools stay exactly where they are.
async function trim() {
  const before = disk();
  const removed = [];
  try {
    if (session && session.defaultSession) await session.defaultSession.clearCache();
    removed.push('http');
  } catch (err) {
    /* a cache that refuses to clear is not an error worth reporting */
  }
  const root = profileDir();
  for (const name of ['Code Cache', 'GPUCache', 'DawnCache', 'ShaderCache']) {
    const dir = path.join(root, name);
    try {
      fs.rmSync(dir, { recursive: true, force: true });
      removed.push(name);
    } catch (err) {
      /* in use by a running page: leave it */
    }
  }
  const after = disk();
  return { before: before, after: after, freedMb: Math.round((before.totalMb - after.totalMb) * 10) / 10, cleared: removed };
}

function state() {
  return { memory: memory(), disk: disk(), platform: process.platform };
}

module.exports = { state, memory, disk, trim, CACHE_DIRS, KEEP_DIRS, profileDir, mb };
