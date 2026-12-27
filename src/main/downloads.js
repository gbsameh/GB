'use strict';

// Video / audio downloading through a bundled yt-dlp, plus a handler for
// ordinary browser downloads.
//
// Nothing here talks to a server of ours: yt-dlp runs as a local process and
// writes straight into the user's Downloads folder.

const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const { app } = require('electron');

const i18n = require('./i18n');
const settings = require('./settings');

const tools = require('./tools');

const IS_WIN = process.platform === 'win32';
const EXE = IS_WIN ? '.exe' : '';

// The binaries come from tools.js: a hand-placed copy in bin/ wins, otherwise
// the verified copies GB fetched into its own tools folder.
function binDir() {
  const ytdlp = tools.resolve('yt-dlp');
  if (ytdlp) return path.dirname(ytdlp);
  return tools.manualDir;
}

const QUALITY_ARGS = {
  best: ['-f', 'bv*+ba/b'],
  '1080': ['-f', 'bv*[height<=1080]+ba/b[height<=1080]/bv*+ba/b'],
  '720': ['-f', 'bv*[height<=720]+ba/b[height<=720]/bv*+ba/b'],
  audio: ['-x', '--audio-format', 'mp3', '--audio-quality', '0'],
};

const jobs = new Map();
// Explicit save targets for downloads we started ourselves (image saving).
const pendingSaves = new Map();
let saveObserver = null;
let sessionDownloaded = 0;
let nextJobId = 1;
let router = null; // (webContentsId, payload) => void, set by the window layer
const attachedSessions = new WeakSet();

function downloadsDir() {
  const configured = settings.get('downloads.dir');
  if (configured && typeof configured === 'string') {
    try {
      if (fs.existsSync(configured) && fs.statSync(configured).isDirectory()) return configured;
    } catch (err) {
      /* fall back to the system folder */
    }
  }
  try {
    return app.getPath('downloads');
  } catch (err) {
    return app.getPath('home');
  }
}

// A small persisted list for the Downloads section of settings.
function recordHistory(entry) {
  if (!entry || !entry.path) return;
  const list = (settings.get('downloads.history') || []).slice();
  list.unshift({
    path: entry.path,
    name: entry.name || path.basename(entry.path),
    size: Number(entry.size) || 0,
    at: Date.now(),
  });
  const seen = new Set();
  const deduped = list.filter((item) => {
    if (!item || !item.path || seen.has(item.path)) return false;
    seen.add(item.path);
    return true;
  });
  settings.set('downloads.history', deduped.slice(0, 60));
}

function history() {
  return (settings.get('downloads.history') || []).slice();
}

function removeHistory(target) {
  const list = (settings.get('downloads.history') || []).filter((item) => item.path !== target);
  settings.set('downloads.history', list);
  return list;
}

function resolveYtdlp() {
  const resolved = tools.resolve('yt-dlp');
  if (resolved) return resolved;
  // Handy while developing on macOS/Linux; Windows always uses bin/.
  if (!IS_WIN) {
    for (const candidate of ['/usr/local/bin/yt-dlp', '/usr/bin/yt-dlp', '/opt/homebrew/bin/yt-dlp']) {
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  return null;
}

function status() {
  const ytdlp = tools.resolve('yt-dlp');
  const ffmpeg = tools.resolve('ffmpeg');
  return {
    ytdlp: !!ytdlp,
    ffmpeg: !!ffmpeg,
    ytdlpPath: ytdlp,
    ffmpegPath: ffmpeg,
    binDir: binDir(),
    downloadsDir: downloadsDir(),
    platform: process.platform,
    tools: tools.status(),
  };
}

function queueSave(url, savePath) {
  if (!url || !savePath) return;
  pendingSaves.set(url, savePath);
}

function sessionBytes() {
  return sessionDownloaded;
}

// One hook for the extension downloads API: it needs the DownloadItem itself to
// report progress and to pause, resume or cancel it.
let downloadWatcher = null;

function setDownloadWatcher(fn) {
  downloadWatcher = typeof fn === 'function' ? fn : null;
}

function setSaveObserver(fn) {
  saveObserver = typeof fn === 'function' ? fn : null;
}

function uniquePath(target) {
  if (!fs.existsSync(target)) return target;
  const dir = path.dirname(target);
  const ext = path.extname(target);
  const base = path.basename(target, ext);
  for (let i = 1; i < 1000; i += 1) {
    const candidate = path.join(dir, base + ' (' + i + ')' + ext);
    if (!fs.existsSync(candidate)) return candidate;
  }
  return path.join(dir, base + '-' + Date.now() + ext);
}

function missingBinariesMessage(missing) {
  return i18n.t('downloads.missingBody', { missing: missing.join(' + '), dir: binDir() });
}

function parseNumber(value) {
  const num = Number(value);
  return Number.isFinite(num) ? num : null;
}

function start(options, onEvent) {
  const url = String((options && options.url) || '');
  const quality = QUALITY_ARGS[options && options.quality] ? options.quality : 'best';
  const emit = typeof onEvent === 'function' ? onEvent : () => {};

  if (!/^https?:\/\//i.test(url)) {
    return { ok: false, code: 'NO_URL', message: i18n.t('downloads.noUrl') };
  }

  const ytdlp = resolveYtdlp();
  const ffmpeg = tools.resolve('ffmpeg');
  const missing = [];
  if (!ytdlp) missing.push('yt-dlp' + EXE);
  if (!ffmpeg) missing.push('ffmpeg' + EXE);
  if (missing.length) {
    // First use: start the fetch now, and tell the caller to wait rather than to
    // go looking for a bin folder. Nothing is downloaded until a download asks.
    tools.ensure().catch((err) => console.error('[tools] fetch failed', err && err.message));
    const toolsState = tools.status();
    return {
      ok: false,
      code: 'MISSING_BINARIES',
      missing,
      busy: toolsState.status === 'downloading' || toolsState.status === 'checking',
      binDir: binDir(),
      title: i18n.t('downloads.missingTitle'),
      message: missingBinariesMessage(missing),
    };
  }

  const target = path.join(downloadsDir(), '%(title).120B [%(id)s].%(ext)s');
  const args = [
    '--no-playlist',
    '--continue',
    '--newline',
    '--no-warnings',
    '--no-mtime',
    '--ffmpeg-location',
    path.dirname(ffmpeg),
    '-o',
    target,
    '--progress-template',
    'download:GBPROG %(progress.downloaded_bytes)s %(progress.total_bytes)s %(progress.total_bytes_estimate)s %(progress.speed)s %(progress.eta)s',
    '--print',
    'after_move:filepath',
    ...QUALITY_ARGS[quality],
    '--',
    url,
  ];

  const jobId = nextJobId++;
  let child;
  try {
    child = spawn(ytdlp, args, {
      cwd: binDir(),
      windowsHide: true,
      env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' },
    });
  } catch (err) {
    return { ok: false, code: 'SPAWN_FAILED', message: String((err && err.message) || err) };
  }

  const job = {
    id: jobId,
    url,
    quality,
    child,
    cancelled: false,
    destination: null,
    stderrTail: [],
    startedAt: Date.now(),
    emit,
  };
  jobs.set(jobId, job);

  emit({ type: 'started', jobId, quality, url, dir: downloadsDir() });

  const handleLine = (rawLine) => {
    const line = rawLine.replace(/\r$/, '');
    if (!line) return;

    if (line.startsWith('GBPROG ')) {
      const parts = line.slice(9).trim().split(/\s+/);
      const downloaded = parseNumber(parts[0]);
      const total = parseNumber(parts[1]) || parseNumber(parts[2]);
      const speed = parseNumber(parts[3]);
      const eta = parseNumber(parts[4]);
      let percent = null;
      if (downloaded != null && total) percent = Math.min(100, Math.round((downloaded / total) * 1000) / 10);
      emit({ type: 'progress', jobId, phase: 'download', percent, downloaded, total, speed, eta });
      return;
    }

    const destination = /^\[download\]\s+Destination:\s+(.+)$/.exec(line);
    if (destination) {
      job.destination = destination[1].trim();
      return;
    }
    const merging = /^\[Merger\]\s+Merging formats into\s+"(.+)"$/.exec(line);
    if (merging) {
      job.destination = merging[1].trim();
      emit({ type: 'progress', jobId, phase: 'merge', percent: 99 });
      return;
    }
    const extracting = /^\[ExtractAudio\]\s+Destination:\s+(.+)$/.exec(line);
    if (extracting) {
      job.destination = extracting[1].trim();
      emit({ type: 'progress', jobId, phase: 'convert', percent: 95 });
      return;
    }
    // yt-dlp prints the final file path on its own line (after_move:filepath).
    if ((line.startsWith('/') || /^[A-Za-z]:\\/.test(line)) && fs.existsSync(line.trim())) {
      job.destination = line.trim();
      return;
    }
    if (/^\[download\]\s+100%/.test(line)) {
      emit({ type: 'progress', jobId, phase: 'download', percent: 100 });
      return;
    }
    if (/^ERROR:/i.test(line)) {
      job.stderrTail.push(line);
      return;
    }
    job.stderrTail.push(line);
    if (job.stderrTail.length > 40) job.stderrTail.shift();
  };

  const makeReader = () => {
    let buffer = '';
    return (chunk) => {
      buffer += chunk.toString('utf8');
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';
      for (const line of lines) handleLine(line);
    };
  };
  const readStdout = makeReader();
  const readStderr = makeReader();
  if (child.stdout) child.stdout.on('data', readStdout);
  if (child.stderr) child.stderr.on('data', readStderr);

  child.on('error', (err) => {
    jobs.delete(jobId);
    emit({ type: 'failed', jobId, message: String((err && err.message) || err) });
  });

  child.on('close', (code) => {
    jobs.delete(jobId);
    if (job.cancelled) {
      emit({ type: 'cancelled', jobId });
      return;
    }
    if (code === 0) {
      const finalPath = job.destination && fs.existsSync(job.destination) ? job.destination : '';
      if (finalPath) {
        try {
          const size = fs.statSync(finalPath).size;
          sessionDownloaded += size;
          recordHistory({ path: finalPath, size });
        } catch (err) {
          /* the size is a nicety */
        }
      }
      emit({ type: 'done', jobId, path: finalPath, dir: downloadsDir() });
      return;
    }
    const reason = job.stderrTail.slice(-4).join(' | ') || 'exit code ' + code;
    emit({ type: 'failed', jobId, message: reason });
  });

  return { ok: true, jobId, dir: downloadsDir() };
}

function cancel(jobId) {
  const job = jobs.get(jobId);
  if (!job) return { ok: false, code: 'NO_JOB' };
  job.cancelled = true;
  try {
    if (IS_WIN) {
      // yt-dlp may have an ffmpeg child; kill the whole tree.
      spawn('taskkill', ['/pid', String(job.child.pid), '/T', '/F'], { windowsHide: true });
    } else {
      job.child.kill('SIGTERM');
    }
  } catch (err) {
    return { ok: false, code: 'KILL_FAILED', message: String((err && err.message) || err) };
  }
  return { ok: true };
}

function cancelAll() {
  for (const id of Array.from(jobs.keys())) cancel(id);
}

function setRouter(fn) {
  router = typeof fn === 'function' ? fn : null;
}

// Ordinary downloads started by a page (right click > save, PDF links, ...).
function attachSession(ses) {
  if (!ses || attachedSessions.has(ses)) return;
  attachedSessions.add(ses);

  ses.on('will-download', (event, item, webContents) => {
    const askWhere = settings.get('downloads.askWhereToSave') === true;
    const queued = pendingSaves.get(item.getURL());
    if (queued) pendingSaves.delete(item.getURL());
    let savePath = '';
    try {
      if (queued) {
        savePath = queued;
        item.setSavePath(queued);
      } else if (!askWhere) {
        savePath = uniquePath(path.join(downloadsDir(), item.getFilename() || 'download'));
        item.setSavePath(savePath);
      }
    } catch (err) {
      console.error('[downloads] could not set the save path:', err && err.message);
    }

    if (downloadWatcher) {
      try {
        downloadWatcher(item, item.getSavePath() || savePath);
      } catch (err) {
        console.error('[downloads] the download watcher failed:', err && err.message);
      }
    }

    const webContentsId = webContents && !webContents.isDestroyed() ? webContents.id : null;
    const send = (payload) => {
      if (router) router(webContentsId, payload);
    };

    send({
      type: 'browser-started',
      filename: item.getFilename(),
      path: savePath,
      total: item.getTotalBytes(),
    });

    item.on('updated', (e, state) => {
      if (state !== 'progressing') return;
      const total = item.getTotalBytes();
      const received = item.getReceivedBytes();
      send({
        type: 'browser-progress',
        filename: item.getFilename(),
        path: savePath,
        percent: total ? Math.round((received / total) * 1000) / 10 : null,
        received,
        total,
      });
    });

    item.once('done', (e, state) => {
      if (state === 'completed') {
        try {
          recordHistory({ path: item.getSavePath() || savePath, name: item.getFilename(), size: item.getTotalBytes() });
        } catch (err) {
          /* ignore */
        }
      }
      if (saveObserver) {
        try {
          saveObserver({ url: item.getURL(), path: item.getSavePath() || savePath, state, queued: !!queued });
        } catch (err) {
          /* ignore */
        }
      }
      send({
        type: state === 'completed' ? 'browser-done' : 'browser-failed',
        filename: item.getFilename(),
        path: savePath,
        state,
      });
    });
  });
}

module.exports = {
  start,
  history,
  removeHistory,
  recordHistory,
  get ffmpegPath() {
    return tools.resolve('ffmpeg');
  },
  get ytdlpPath() {
    return tools.resolve('yt-dlp');
  },
  get BIN_DIR() {
    return binDir();
  },
  cancel,
  cancelAll,
  status,
  attachSession,
  setRouter,
  queueSave,
  setSaveObserver,
  setDownloadWatcher,
  uniquePath,
  sessionBytes,
  downloadsDir,
};
