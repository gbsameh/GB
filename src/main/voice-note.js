'use strict';

// Voice-note tool: take any local audio file and turn it into the mono 48 kHz
// Ogg Opus file that messaging apps use for voice notes, using the bundled
// ffmpeg. The browser can produce the file; whether a site shows it as a voice
// note is up to that site.

const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const downloads = require('./downloads');
const i18n = require('./i18n');

const jobs = new Map();
let nextJobId = 1;

function outputDir() {
  return path.join(downloads.downloadsDir(), 'GB Voice Notes');
}

function status() {
  let ffmpeg = false;
  try {
    ffmpeg = fs.existsSync(downloads.ffmpegPath);
  } catch (err) {
    ffmpeg = false;
  }
  return { ffmpeg, ffmpegPath: downloads.ffmpegPath, dir: outputDir() };
}

function uniquePath(target) {
  if (!fs.existsSync(target)) return target;
  const ext = path.extname(target);
  const base = path.basename(target, ext);
  const dir = path.dirname(target);
  for (let i = 1; i < 500; i += 1) {
    const candidate = path.join(dir, base + ' (' + i + ')' + ext);
    if (!fs.existsSync(candidate)) return candidate;
  }
  return path.join(dir, base + '-' + Date.now() + ext);
}

function parseDuration(text) {
  const match = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(text);
  if (!match) return 0;
  return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
}

function convert(inputPath, onEvent) {
  const emit = typeof onEvent === 'function' ? onEvent : () => {};
  const source = String(inputPath || '');
  if (!source || !fs.existsSync(source)) {
    return { ok: false, code: 'NO_INPUT', message: i18n.t('voiceNote.noInput') };
  }
  if (!fs.existsSync(downloads.ffmpegPath)) {
    return {
      ok: false,
      code: 'MISSING_FFMPEG',
      title: i18n.t('downloads.missingTitle'),
      message: i18n.t('downloads.missingBody', { missing: 'ffmpeg.exe', dir: downloads.BIN_DIR }),
      binDir: downloads.BIN_DIR,
    };
  }

  const dir = outputDir();
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch (err) {
    return { ok: false, code: 'NO_OUTPUT_DIR', message: String((err && err.message) || err) };
  }

  const baseName = path.basename(source, path.extname(source)).replace(/[\\/:*?"<>|]+/g, '-').slice(0, 80) || 'voice-note';
  const output = uniquePath(path.join(dir, baseName + '.ogg'));

  const args = [
    '-y',
    '-progress', 'pipe:1',
    '-nostats',
    '-i', source,
    '-vn',
    '-ac', '1',
    '-ar', '48000',
    '-c:a', 'libopus',
    '-b:a', '64k',
    '-application', 'voip',
    '-map_metadata', '-1',
    output,
  ];

  const jobId = nextJobId++;
  let child;
  try {
    child = spawn(downloads.ffmpegPath, args, { windowsHide: true });
  } catch (err) {
    return { ok: false, code: 'SPAWN_FAILED', message: String((err && err.message) || err) };
  }

  const job = { id: jobId, child, cancelled: false, output, duration: 0, stderr: [] };
  jobs.set(jobId, job);
  emit({ type: 'started', jobId, input: source, output, dir });

  const handleLine = (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    if (trimmed.startsWith('out_time_ms=')) {
      const ms = Number(trimmed.slice('out_time_ms='.length));
      if (!Number.isFinite(ms) || !job.duration) return;
      const percent = Math.max(0, Math.min(99, Math.round((ms / 1000000 / job.duration) * 100)));
      emit({ type: 'progress', jobId, percent });
      return;
    }
    if (trimmed === 'progress=end') {
      emit({ type: 'progress', jobId, percent: 100 });
      return;
    }
    const duration = parseDuration(trimmed);
    if (duration && !job.duration) job.duration = duration;
  };

  const reader = (stream) => {
    let buffer = '';
    stream.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';
      for (const line of lines) handleLine(line);
    });
  };
  if (child.stdout) reader(child.stdout);
  if (child.stderr) {
    let buffer = '';
    child.stderr.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';
      for (const line of lines) {
        const duration = parseDuration(line);
        if (duration && !job.duration) job.duration = duration;
        if (/error|invalid|no such file/i.test(line)) job.stderr.push(line.trim());
      }
    });
  }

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
    if (code === 0 && fs.existsSync(output)) {
      try {
        downloads.recordHistory({ path: output, size: fs.statSync(output).size });
      } catch (err) {
        /* ignore */
      }
      emit({ type: 'done', jobId, output, dir });
      return;
    }
    emit({ type: 'failed', jobId, message: job.stderr.slice(-3).join(' | ') || 'ffmpeg exit ' + code });
  });

  return { ok: true, jobId, output, dir };
}

function cancel(jobId) {
  const job = jobs.get(jobId);
  if (!job) return { ok: false };
  job.cancelled = true;
  try {
    job.child.kill('SIGTERM');
  } catch (err) {
    return { ok: false, message: String((err && err.message) || err) };
  }
  return { ok: true };
}

module.exports = { convert, cancel, status, outputDir };
