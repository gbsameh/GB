'use strict';

// Tool bootstrap: yt-dlp, ffmpeg and ffprobe, fetched once from their official
// publishers into the app's user-data folder and verified before use.
//
// Why user data and not the app folder: an installed GB lives in Program Files,
// which is not writable without admin. %APPDATA%\GB\tools always is.
//
// Every download lands in a temporary file first, is checked, and only then
// renamed into place, so a half-written binary can never be executed.
//
// Sources (both publish checksums next to the file):
//   yt-dlp.exe   github.com/yt-dlp/yt-dlp releases + SHA2-256SUMS
//   ffmpeg.exe   github.com/BtbN/FFmpeg-Builds release "latest", the stable 8.1
//   ffprobe.exe  Windows 64-bit GPL build, checksums in checksums.sha256

const { app } = require('electron');
const { spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const https = require('https');
const path = require('path');
const zlib = require('zlib');

const i18n = require('./i18n');
const settings = require('./settings');

const IS_WIN = process.platform === 'win32';
const EXE = IS_WIN ? '.exe' : '';
const APP_ROOT = path.join(__dirname, '..', '..');
const MANUAL_DIR = path.join(APP_ROOT, 'bin');

// How long a working yt-dlp is trusted before we ask GitHub for the newest tag.
const REFRESH_MS = 14 * 24 * 60 * 60 * 1000;
const MAX_REDIRECTS = 6;

const YTDLP = {
  name: 'yt-dlp',
  file: 'yt-dlp' + EXE,
  url: 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe',
  sums: 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/SHA2-256SUMS',
  asset: 'yt-dlp.exe',
  api: 'https://api.github.com/repos/yt-dlp/yt-dlp/releases/latest',
  minBytes: 1024 * 1024,
};

const FFMPEG = {
  name: 'ffmpeg',
  zip: 'https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-n8.1-latest-win64-gpl-8.1.zip',
  sums: 'https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/checksums.sha256',
  asset: 'ffmpeg-n8.1-latest-win64-gpl-8.1.zip',
  entries: [
    { file: 'ffmpeg' + EXE, match: /\/bin\/ffmpeg\.exe$/, minBytes: 20 * 1024 * 1024 },
    { file: 'ffprobe' + EXE, match: /\/bin\/ffprobe\.exe$/, minBytes: 20 * 1024 * 1024 },
  ],
};

const state = {
  status: 'idle', // idle | checking | downloading | ready | error | off
  source: '', // 'bundled' | 'tools' | 'manual'
  progress: 0,
  current: '',
  missing: [],
  error: '',
  ytdlp: '',
  ffmpeg: '',
  ffprobe: '',
  versions: { ytdlp: '', ffmpeg: '' },
};

let listeners = [];
let running = null;
let baseDirOverride = '';

function emit() {
  const snapshot = status();
  for (const fn of listeners) {
    try {
      fn(snapshot);
    } catch (err) {
      /* a listener must never break the bootstrap */
    }
  }
}

function onChange(fn) {
  if (typeof fn === 'function') listeners.push(fn);
  return () => {
    listeners = listeners.filter((item) => item !== fn);
  };
}

function toolsDir() {
  const override = process.env.GB_TOOLS_DIR || baseDirOverride;
  if (override) return override;
  try {
    return path.join(app.getPath('userData'), 'tools');
  } catch (err) {
    return path.join(app.getPath('home'), '.gb', 'tools');
  }
}

function exists(file) {
  try {
    return fs.statSync(file).size > 0;
  } catch (err) {
    return false;
  }
}

function manualPath(name) {
  const candidate = path.join(MANUAL_DIR, name + EXE);
  return exists(candidate) ? candidate : '';
}

// A binary is used if the user put it in bin/ by hand, otherwise the copy we
// fetched into the tools folder.
function resolve(name) {
  const manual = manualPath(name);
  if (manual) return manual;
  const fetched = path.join(toolsDir(), name + EXE);
  return exists(fetched) ? fetched : '';
}

function refreshPaths() {
  state.ytdlp = resolve('yt-dlp');
  state.ffmpeg = resolve('ffmpeg');
  state.ffprobe = resolve('ffprobe');
  if (manualPath('yt-dlp') || manualPath('ffmpeg')) state.source = 'manual';
  else if (state.ytdlp || state.ffmpeg) state.source = 'tools';
  else state.source = '';
  const stored = settings.get('tools.versions') || {};
  state.versions = { ytdlp: stored.ytdlp || '', ffmpeg: stored.ffmpeg || '' };
  state.missing = [];
  if (!state.ytdlp) state.missing.push('yt-dlp');
  if (!state.ffmpeg) state.missing.push('ffmpeg');
  if (!state.ffprobe) state.missing.push('ffprobe');
}

function status() {
  refreshPaths();
  return {
    status: state.status,
    source: state.source,
    progress: state.progress,
    current: state.current,
    missing: state.missing.slice(),
    error: state.error,
    versions: { ytdlp: state.versions.ytdlp, ffmpeg: state.versions.ffmpeg },
    toolsDir: toolsDir(),
    manualDir: MANUAL_DIR,
    ready: !!(state.ytdlp && state.ffmpeg),
    platform: process.platform,
  };
}

/* ---------- http ---------- */

function request(url, redirects) {
  const hops = redirects || 0;
  return new Promise((resolvePromise, reject) => {
    let parsed;
    try {
      parsed = new URL(url);
    } catch (err) {
      reject(err);
      return;
    }
    const req = https.get(
      parsed,
      {
        headers: {
          'user-agent': 'GB/1.0 (+https://github.com/gbsameh/GB)',
          accept: '*/*',
        },
        timeout: 60000,
      },
      (res) => {
        const code = res.statusCode || 0;
        if (code >= 300 && code < 400 && res.headers.location) {
          res.resume();
          if (hops >= MAX_REDIRECTS) {
            reject(new Error('too many redirects'));
            return;
          }
          const next = new URL(res.headers.location, parsed).toString();
          request(next, hops + 1).then(resolvePromise, reject);
          return;
        }
        if (code !== 200) {
          res.resume();
          reject(new Error('HTTP ' + code + ' for ' + parsed.host));
          return;
        }
        resolvePromise(res);
      }
    );
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}

function fetchText(url) {
  return request(url).then(
    (res) =>
      new Promise((resolvePromise, reject) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => resolvePromise(Buffer.concat(chunks).toString('utf8')));
        res.on('error', reject);
      })
  );
}

// Streams to a temporary file while hashing, and returns the sha256.
function download(url, tempFile, onBytes) {
  return request(url).then(
    (res) =>
      new Promise((resolvePromise, reject) => {
        const total = Number(res.headers['content-length'] || 0);
        const hash = crypto.createHash('sha256');
        const out = fs.createWriteStream(tempFile);
        let done = 0;
        let failed = false;
        const fail = (err) => {
          if (failed) return;
          failed = true;
          out.destroy();
          try {
            fs.unlinkSync(tempFile);
          } catch (cleanup) {
            /* nothing to remove */
          }
          reject(err);
        };
        res.on('data', (chunk) => {
          done += chunk.length;
          hash.update(chunk);
          if (onBytes) onBytes(done, total);
        });
        res.on('error', fail);
        out.on('error', fail);
        out.on('finish', () => {
          if (failed) return;
          resolvePromise({ sha256: hash.digest('hex'), bytes: done, total });
        });
        res.pipe(out);
      })
  );
}

function checksumFor(text, asset) {
  for (const line of String(text || '').split(/\r?\n/)) {
    const parts = line.trim().split(/\s+/);
    if (parts.length < 2) continue;
    const name = parts[1].replace(/^\*/, '');
    if (name === asset || name.endsWith('/' + asset)) return parts[0].toLowerCase();
  }
  return '';
}

/* ---------- zip ---------- */

// Minimal reader for the two entries we need: central directory, then the
// matching local headers, inflateRaw for deflate entries.
function readZipEntries(file, wanted) {
  const buffer = fs.readFileSync(file);
  let eocd = -1;
  for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 66000); i -= 1) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('zip: end of central directory not found');
  const count = buffer.readUInt16LE(eocd + 10);
  let offset = buffer.readUInt32LE(eocd + 16);
  const found = new Map();

  for (let i = 0; i < count; i += 1) {
    if (buffer.readUInt32LE(offset) !== 0x02014b50) throw new Error('zip: bad central header');
    const method = buffer.readUInt16LE(offset + 10);
    const compressedSize = buffer.readUInt32LE(offset + 20);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const extraLength = buffer.readUInt16LE(offset + 30);
    const commentLength = buffer.readUInt16LE(offset + 32);
    const localOffset = buffer.readUInt32LE(offset + 42);
    const name = buffer.toString('utf8', offset + 46, offset + 46 + nameLength);
    const wantedEntry = wanted.find((item) => item.match.test(name));
    if (wantedEntry && !found.has(wantedEntry.file)) {
      found.set(wantedEntry.file, { method, compressedSize, localOffset });
    }
    offset += 46 + nameLength + extraLength + commentLength;
  }

  for (const item of wanted) {
    if (!found.has(item.file)) throw new Error('zip: ' + item.file + ' is not in the archive');
  }

  const output = new Map();
  for (const [name, entry] of found) {
    const header = entry.localOffset;
    if (buffer.readUInt32LE(header) !== 0x04034b50) throw new Error('zip: bad local header');
    const nameLength = buffer.readUInt16LE(header + 26);
    const extraLength = buffer.readUInt16LE(header + 28);
    const start = header + 30 + nameLength + extraLength;
    const raw = buffer.subarray(start, start + entry.compressedSize);
    if (entry.method === 0) output.set(name, Buffer.from(raw));
    else if (entry.method === 8) output.set(name, zlib.inflateRawSync(raw));
    else throw new Error('zip: unsupported compression ' + entry.method);
  }
  return output;
}

/* ---------- verification ---------- */

function looksLikeExecutable(file, minBytes) {
  try {
    const stat = fs.statSync(file);
    if (stat.size < (minBytes || 1024)) return false;
    if (!IS_WIN) return true; // a Windows PE cannot be started here; size and hash are the proof
    const fd = fs.openSync(file, 'r');
    const head = Buffer.alloc(2);
    fs.readSync(fd, head, 0, 2, 0);
    fs.closeSync(fd);
    return head.toString('latin1') === 'MZ';
  } catch (err) {
    return false;
  }
}

// Runs the binary and reads the version it prints. Only possible on Windows.
function printVersion(file, args) {
  if (!IS_WIN || !file) return Promise.resolve('');
  return new Promise((resolvePromise) => {
    let child;
    try {
      child = spawn(file, args, { windowsHide: true });
    } catch (err) {
      resolvePromise('');
      return;
    }
    let out = '';
    const done = () => resolvePromise(out.trim().split(/\r?\n/)[0] || '');
    child.stdout.on('data', (chunk) => {
      out += chunk.toString('utf8');
    });
    child.on('error', () => resolvePromise(''));
    child.on('close', done);
    setTimeout(() => {
      try {
        child.kill();
      } catch (err) {
        /* already gone */
      }
    }, 8000);
  });
}

function sha256File(file) {
  return new Promise((resolvePromise, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(file);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', () => resolvePromise(hash.digest('hex')));
  });
}

/* ---------- fetching ---------- */

function setProgress(current, percent) {
  state.status = 'downloading';
  state.current = current;
  state.progress = Math.max(0, Math.min(100, Math.round(percent || 0)));
  emit();
}

function ensureDir() {
  const dir = toolsDir();
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function saveVersions(patch) {
  const stored = settings.get('tools.versions') || {};
  settings.set('tools.versions', Object.assign({}, stored, patch));
}

async function fetchYtdlp() {
  const dir = ensureDir();
  const target = path.join(dir, YTDLP.file);
  const temp = target + '.part';

  setProgress('yt-dlp', 2);
  const sums = await fetchText(YTDLP.sums);
  const expected = checksumFor(sums, YTDLP.asset);
  if (!expected) throw new Error('yt-dlp: no checksum published for ' + YTDLP.asset);

  const result = await download(YTDLP.url, temp, (done, total) => {
    setProgress('yt-dlp', total ? (done / total) * 96 : 50);
  });
  if (result.sha256 !== expected) {
    try {
      fs.unlinkSync(temp);
    } catch (err) {
      /* nothing to remove */
    }
    throw new Error('yt-dlp: checksum mismatch');
  }
  if (!looksLikeExecutable(temp, YTDLP.minBytes)) {
    try {
      fs.unlinkSync(temp);
    } catch (err) {
      /* nothing to remove */
    }
    throw new Error('yt-dlp: downloaded file is not a program');
  }
  fs.renameSync(temp, target);
  const version = await printVersion(target, ['--version']);
  saveVersions({ ytdlp: version || '', ytdlpAt: Date.now() });
  return { file: target, version };
}

async function fetchFfmpeg() {
  const dir = ensureDir();
  const zipTemp = path.join(dir, 'ffmpeg.zip.part');

  setProgress('ffmpeg', 2);
  const sums = await fetchText(FFMPEG.sums);
  const expected = checksumFor(sums, FFMPEG.asset);
  if (!expected) throw new Error('ffmpeg: no checksum published for ' + FFMPEG.asset);

  const result = await download(FFMPEG.zip, zipTemp, (done, total) => {
    setProgress('ffmpeg', total ? (done / total) * 90 : 45);
  });
  if (result.sha256 !== expected) {
    try {
      fs.unlinkSync(zipTemp);
    } catch (err) {
      /* nothing to remove */
    }
    throw new Error('ffmpeg: checksum mismatch');
  }

  setProgress('ffmpeg', 94);
  const entries = readZipEntries(zipTemp, FFMPEG.entries);
  for (const item of FFMPEG.entries) {
    const data = entries.get(item.file);
    const temp = path.join(dir, item.file + '.part');
    fs.writeFileSync(temp, data);
    if (!looksLikeExecutable(temp, item.minBytes)) {
      try {
        fs.unlinkSync(temp);
      } catch (err) {
        /* nothing to remove */
      }
      throw new Error(item.file + ': extracted file is not a program');
    }
    fs.renameSync(temp, path.join(dir, item.file));
  }
  try {
    fs.unlinkSync(zipTemp);
  } catch (err) {
    /* the zip is only a means to an end */
  }

  const version = await printVersion(path.join(dir, 'ffmpeg' + EXE), ['-version']);
  saveVersions({ ffmpeg: version || '', ffmpegAt: Date.now() });
  return { version };
}

// yt-dlp ages: the sites it talks to change. Compare the newest published tag
// with the version the local copy prints, and replace it when they differ.
async function ytdlpIsStale() {
  if (!state.ytdlp) return true;
  const stored = settings.get('tools.versions') || {};
  const checkedAt = Number(stored.ytdlpAt) || 0;
  if (Date.now() - checkedAt < REFRESH_MS) return false;
  if (!stored.ytdlp) return true;
  try {
    const body = await fetchText(YTDLP.api);
    const tag = (JSON.parse(body).tag_name || '').trim();
    if (!tag) return false;
    return tag.replace(/^v/, '') !== String(stored.ytdlp).replace(/^v/, '');
  } catch (err) {
    return false; // an offline moment must not throw a working copy away
  }
}

function errorMessage(err) {
  const raw = String((err && err.message) || err || '');
  const detail = raw.includes('checksum')
    ? i18n.t('tools.errChecksum')
    : raw.includes('HTTP')
      ? i18n.t('tools.errNetwork')
      : raw.includes('zip')
        ? i18n.t('tools.errArchive')
        : raw || i18n.t('tools.errUnknown');
  return detail;
}

async function run(force) {
  refreshPaths();
  state.error = '';

  if (state.ytdlp && state.ffmpeg) {
    state.status = 'ready';
    state.progress = 100;
    emit();
    return status();
  }

  state.status = 'checking';
  emit();

  try {
    const needYtdlp = force === 'yt-dlp' ? true : !state.ytdlp;
    const needFfmpeg = force === 'ffmpeg' ? true : !state.ffmpeg;

    if (needYtdlp) await fetchYtdlp();
    if (needFfmpeg) await fetchFfmpeg();

    refreshPaths();
    state.status = state.ytdlp && state.ffmpeg ? 'ready' : 'error';
    state.progress = 100;
    state.current = '';
    if (state.status !== 'ready') state.error = i18n.t('tools.errIncomplete');
  } catch (err) {
    refreshPaths();
    state.status = 'error';
    state.error = errorMessage(err);
    state.current = '';
    state.progress = 0;
  }
  emit();
  return status();
}

// Starts the bootstrap if anything is missing. Never retries on its own: a
// failure waits for the user to press retry.
function ensure() {
  if (running) return running;
  refreshPaths();
  if (state.ytdlp && state.ffmpeg) {
    state.status = 'ready';
    state.progress = 100;
    emit();
    return Promise.resolve(status());
  }
  running = run().finally(() => {
    running = null;
  });
  return running;
}

function retry(which) {
  if (running) return running;
  running = run(which).finally(() => {
    running = null;
  });
  return running;
}

// Runs quietly at startup: replaces an outdated yt-dlp only.
async function refreshIfStale() {
  refreshPaths();
  if (!state.ytdlp) return status();
  if (!(await ytdlpIsStale())) return status();
  return retry('yt-dlp');
}

module.exports = {
  ensure,
  retry,
  refreshIfStale,
  status,
  onChange,
  resolve,
  toolsDir,
  manualDir: MANUAL_DIR,
  _setBaseDir: (dir) => {
    baseDirOverride = dir || '';
  },
};
