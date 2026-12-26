'use strict';

// What GB costs: the size helpers, the cache list, and the rule that trimming
// never touches what the user asked to keep.

const path = require('path');

exports.run = async function run(harness) {
  const dir = harness.tempDir('footprint');
  const restore = harness.installElectronStub(dir);
  try {
    const fs = require('fs');
    const footprint = require(path.join(__dirname, '..', '..', '..', 'src', 'main', 'footprint.js'));
    const results = [];
    const check = (name, ok, error) => results.push({ name, ok, error: error || '' });

    // a profile with one cache folder, one kept folder and a tool
    fs.mkdirSync(path.join(dir, 'Cache'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'Cache', 'a.bin'), Buffer.alloc(2 * 1024 * 1024));
    fs.mkdirSync(path.join(dir, 'Local Storage'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'Local Storage', 'keep.bin'), Buffer.alloc(1024 * 1024));
    fs.mkdirSync(path.join(dir, 'tools'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'tools', 'ffmpeg'), Buffer.alloc(3 * 1024 * 1024));

    const disk = footprint.disk();
    check('the cache folders are measured', disk.cacheMb >= 2, JSON.stringify(disk.caches));
    check('the tool folder is measured apart', disk.toolsMb >= 3, String(disk.toolsMb));
    check('kept data is measured apart', disk.keepMb >= 1, String(disk.keepMb));
    check('the profile total covers everything', disk.totalMb >= disk.cacheMb + disk.toolsMb, String(disk.totalMb));

    check('cache and keep lists do not overlap', footprint.CACHE_DIRS.every((name) => !footprint.KEEP_DIRS.includes(name)), 'overlap');
    check('the tool folder is never treated as a cache', !footprint.CACHE_DIRS.includes('tools'), 'tools listed as cache');

    const memory = footprint.memory();
    check('memory is reported with a process count', typeof memory.totalMb === 'number' && typeof memory.processes === 'number', JSON.stringify(memory));

    const result = await footprint.trim();
    check('trimming reports what it freed', typeof result.freedMb === 'number', JSON.stringify(result));
    check('trimming leaves the kept data alone', fs.existsSync(path.join(dir, 'Local Storage', 'keep.bin')), 'kept file removed');
    check('trimming leaves the tools alone', fs.existsSync(path.join(dir, 'tools', 'ffmpeg')), 'tool removed');
    return results;
  } finally {
    restore();
  }
};
