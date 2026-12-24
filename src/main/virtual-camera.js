'use strict';

// Virtual camera: OBS makes the camera device, GB drives it.
//
// Everything here is free and local: OBS is a separate free program the user
// installs, its own WebSocket server (obs-websocket v5, shipped with OBS 28
// and later) is the only way in, and the connection is 127.0.0.1 by default.
// GB creates one media source in the current OBS scene, points it at the file
// the user picked, and starts OBS's virtual camera. The device other apps see
// is OBS Virtual Camera, which the page says plainly.
//
// The password is stored through the operating system's own encryption
// (safeStorage), never in plain text, and never in a log line.

const { app, dialog, safeStorage, shell } = require('electron');
const fs = require('fs');
const path = require('path');

const settings = require('./settings');
const browserWindows = require('./browser-window');
const { withClient, connectAndIdentify } = require('./obs');

const INPUT_NAME = 'GB Virtual Camera';
const OBS_DOWNLOAD_URL = 'https://obsproject.com/download';
const VIDEO_EXTENSIONS = ['.mp4', '.mkv', '.webm', '.mov', '.m4v', '.avi'];

const runtime = {
  connected: false,
  identified: false,
  live: false,
  playing: false,
  obsVersion: '',
  lastError: '',
  lastErrorCode: '',
  busy: false,
};

let liveClient = null;

function stored() {
  return settings.get('camera') || {};
}

function host() {
  const value = String(stored().host || '').trim();
  return value || '127.0.0.1';
}

function port() {
  const value = Number(stored().port);
  return Number.isFinite(value) && value > 0 && value < 65536 ? value : 4455;
}

function password() {
  const encrypted = String(stored().passwordEnc || '');
  if (!encrypted) return '';
  try {
    if (!safeStorage || !safeStorage.isEncryptionAvailable()) return '';
    return safeStorage.decryptString(Buffer.from(encrypted, 'base64'));
  } catch (err) {
    return '';
  }
}

function canEncrypt() {
  try {
    return !!(safeStorage && safeStorage.isEncryptionAvailable());
  } catch (err) {
    return false;
  }
}

function setPassword(plain) {
  const value = String(plain || '');
  if (!value) {
    settings.set('camera.passwordEnc', '');
    return { ok: true, cleared: true };
  }
  if (!canEncrypt()) return { ok: false, error: 'no-encryption' };
  try {
    settings.set('camera.passwordEnc', safeStorage.encryptString(value).toString('base64'));
    return { ok: true };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
}

function hasPassword() {
  return !!String(stored().passwordEnc || '');
}

function connection() {
  return { host: host(), port: port(), password: password() };
}

// Where OBS puts itself. Checked in order; the first hit is the answer. On a
// machine without OBS every path is missing and the page says what to install.
function installCandidates() {
  if (process.platform === 'win32') {
    const programFiles = process.env['ProgramFiles'] || 'C:\\Program Files';
    const programFilesX86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
    const localAppData = process.env['LOCALAPPDATA'] || '';
    const list = [
      path.join(programFiles, 'obs-studio', 'bin', '64bit', 'obs64.exe'),
      path.join(programFilesX86, 'obs-studio', 'bin', '64bit', 'obs64.exe'),
      path.join(programFiles, 'obs-studio', 'bin', '32bit', 'obs32.exe'),
    ];
    if (localAppData) list.push(path.join(localAppData, 'Programs', 'obs-studio', 'bin', '64bit', 'obs64.exe'));
    return list;
  }
  if (process.platform === 'darwin') return ['/Applications/OBS.app/Contents/MacOS/OBS'];
  return [
    '/usr/bin/obs',
    '/usr/local/bin/obs',
    '/snap/bin/obs-studio',
    '/var/lib/flatpak/exports/bin/com.obsproject.Studio',
  ];
}

function installed() {
  for (const candidate of installCandidates()) {
    try {
      if (fs.existsSync(candidate)) return { found: true, path: candidate };
    } catch (err) {
      /* keep looking */
    }
  }
  return { found: false, path: '' };
}

function mediaFilesIn(folder) {
  try {
    const entries = fs.readdirSync(folder, { withFileTypes: true });
    return entries
      .filter((entry) => entry.isFile() && VIDEO_EXTENSIONS.includes(path.extname(entry.name).toLowerCase()))
      .map((entry) => path.join(folder, entry.name))
      .sort((a, b) => a.localeCompare(b));
  } catch (err) {
    return [];
  }
}

function currentPlaylist() {
  const list = Array.isArray(stored().files) ? stored().files.filter((item) => typeof item === 'string') : [];
  const file = String(stored().file || '');
  if (list.length) return list;
  return file ? [file] : [];
}

function mediaSettings() {
  const data = stored();
  const playlist = currentPlaylist();
  const file = playlist[0] || String(data.file || '');
  return {
    // OBS plays a playlist when the source is given several files; with one
    // file this is exactly the single-file case.
    local_file: file,
    playlists: playlist.length > 1 ? playlist : undefined,
    is_local_file: true,
    looping: data.loop !== false,
    clear_on_media_end: false,
    restart_on_activate: true,
    close_when_inactive: false,
  };
}

async function ensureScene(client) {
  const scenes = await client.request('GetSceneList');
  const sceneName = scenes.currentProgramSceneName || (scenes.scenes && scenes.scenes[0] && scenes.scenes[0].sceneName);
  if (!sceneName) throw Object.assign(new Error('no scene'), { code: 'obs-no-scene' });
  return sceneName;
}

async function ensureInput(client, sceneName) {
  const list = await client.request('GetInputList');
  const names = (list.inputs || []).map((input) => input.inputName);
  if (!names.includes(INPUT_NAME)) {
    await client.request('CreateInput', {
      sceneName,
      inputName: INPUT_NAME,
      inputKind: 'ffmpeg_source',
      inputSettings: mediaSettings(),
      sceneItemEnabled: true,
    });
    return { created: true };
  }
  return { created: false };
}

async function applyMediaSettings(client) {
  const data = stored();
  await client.request('SetInputSettings', {
    inputName: INPUT_NAME,
    inputSettings: mediaSettings(),
    overlay: true,
  });
  // Volume and mute follow the page's controls.
  const volume = Number(data.volume);
  const mul = Number.isFinite(volume) ? Math.max(0, Math.min(100, volume)) / 100 : 1;
  try {
    await client.request('SetInputVolume', { inputName: INPUT_NAME, inputVolumeMul: mul });
    await client.request('SetInputMute', { inputName: INPUT_NAME, inputMuted: data.muted === true });
  } catch (err) {
    /* an OBS build without volume control on this source kind: not fatal */
  }
}

// Fit keeps the whole picture inside the frame with black bars; fill covers the
// frame and crops. Both are the OBS scene item transform, not the source.
async function applyFit(client, sceneName) {
  const video = await client.request('GetVideoSettings');
  const width = Number(video.baseWidth) || 1920;
  const height = Number(video.baseHeight) || 1080;
  const item = await client.request('GetSceneItemId', { sceneName, sourceName: INPUT_NAME });
  const sceneItemId = item.sceneItemId;
  if (typeof sceneItemId !== 'number') return;
  const fill = stored().fit === 'fill';
  await client.request('SetSceneItemTransform', {
    sceneName,
    sceneItemId,
    sceneItemTransform: {
      boundsType: fill ? 'OBS_BOUNDS_SCALE_OUTER' : 'OBS_BOUNDS_SCALE_INNER',
      boundsAlignment: 0,
      boundsWidth: width,
      boundsHeight: height,
      alignment: 5,
      positionX: 0,
      positionY: 0,
    },
  });
}

async function mediaState(client) {
  try {
    const status = await client.request('GetMediaInputStatus', { inputName: INPUT_NAME });
    return String(status.mediaState || '');
  } catch (err) {
    return '';
  }
}

async function virtualCamState(client) {
  try {
    const status = await client.request('GetVirtualCamStatus');
    return status.outputActive === true;
  } catch (err) {
    return false;
  }
}

function state() {
  const data = stored();
  const files = currentPlaylist();
  const detection = installed();
  return {
    ok: true,
    installed: detection.found,
    installPath: detection.path,
    host: host(),
    port: port(),
    hasPassword: hasPassword(),
    canEncrypt: canEncrypt(),
    file: String(data.file || ''),
    files,
    loop: data.loop !== false,
    fit: data.fit === 'fill' ? 'fill' : 'fit',
    muted: data.muted === true,
    volume: Number.isFinite(Number(data.volume)) ? Number(data.volume) : 100,
    connected: runtime.connected,
    identified: runtime.identified,
    live: runtime.live,
    playing: runtime.playing,
    obsVersion: runtime.obsVersion,
    error: runtime.lastError,
    errorCode: runtime.lastErrorCode,
    busy: runtime.busy,
    deviceName: 'OBS Virtual Camera',
    downloadUrl: OBS_DOWNLOAD_URL,
  };
}

function broadcast() {
  const snapshot = state();
  browserWindows.broadcastToTabs('camera:state', snapshot);
  return snapshot;
}

function fail(code, message) {
  runtime.lastErrorCode = code;
  runtime.lastError = message || '';
  runtime.live = false;
  runtime.playing = false;
  broadcast();
  return { ok: false, error: code, detail: message || '' };
}

// Keeps one connection open while the camera is live, so play/pause and the
// status read are instant. Everything else uses a short-lived connection.
async function liveConnection() {
  if (liveClient && liveClient.identified) return liveClient;
  const client = await connectAndIdentify(connection());
  liveClient = client;
  runtime.connected = true;
  runtime.identified = true;
  runtime.obsVersion = client.obsVersion || runtime.obsVersion;
  client.on('closed', () => {
    if (liveClient === client) liveClient = null;
    runtime.connected = false;
    runtime.identified = false;
    runtime.live = false;
    runtime.playing = false;
    broadcast();
  });
  return client;
}

async function test() {
  try {
    const result = await withClient(connection(), async (client) => {
      const version = await client.request('GetVersion');
      return {
        obsVersion: String(version.obsVersion || ''),
        obsWebSocketVersion: String(version.obsWebSocketVersion || ''),
        availableRequests: Array.isArray(version.availableRequests) ? version.availableRequests.length : 0,
      };
    });
    runtime.obsVersion = result.obsVersion;
    runtime.lastError = '';
    runtime.lastErrorCode = '';
    broadcast();
    return { ok: true, version: result };
  } catch (err) {
    return fail((err && err.code) || 'obs-error', (err && err.message) || '');
  }
}

async function start() {
  const data = stored();
  const files = currentPlaylist();
  if (!files.length) return fail('camera-no-file', '');
  const missing = files.find((file) => {
    try {
      return !fs.existsSync(file);
    } catch (err) {
      return true;
    }
  });
  if (missing) return fail('camera-file-missing', missing);
  if (!installed().found) return fail('obs-not-installed', '');

  runtime.busy = true;
  broadcast();
  try {
    const client = await liveConnection();
    const sceneName = await ensureScene(client);
    await ensureInput(client, sceneName);
    await applyMediaSettings(client);
    await applyFit(client, sceneName);
    await client.request('StartVirtualCam');
    runtime.live = await virtualCamState(client);
    const media = await mediaState(client);
    runtime.playing = media === 'OBS_MEDIA_STATE_PLAYING';
    runtime.lastError = '';
    runtime.lastErrorCode = '';
    runtime.busy = false;
    broadcast();
    return { ok: true, live: runtime.live, playing: runtime.playing };
  } catch (err) {
    runtime.busy = false;
    return fail((err && err.code) || 'obs-error', (err && err.message) || '');
  }
}

async function stop() {
  try {
    if (!liveClient || !liveClient.identified) {
      // Nothing held open: one short connection is enough to stop it.
      await withClient(connection(), async (client) => {
        await client.request('StopVirtualCam');
      });
    } else {
      await liveClient.request('StopVirtualCam');
    }
    runtime.live = false;
    runtime.playing = false;
    runtime.lastError = '';
    runtime.lastErrorCode = '';
    broadcast();
    return { ok: true };
  } catch (err) {
    runtime.live = false;
    runtime.playing = false;
    broadcast();
    return { ok: false, error: (err && err.code) || 'obs-error' };
  }
}

async function playPause() {
  try {
    const client = await liveConnection();
    const media = await mediaState(client);
    const action =
      media === 'OBS_MEDIA_STATE_PLAYING'
        ? 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_PAUSE'
        : 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_PLAY';
    await client.request('TriggerMediaInputAction', { inputName: INPUT_NAME, mediaAction: action });
    const after = await mediaState(client);
    runtime.playing = after === 'OBS_MEDIA_STATE_PLAYING';
    broadcast();
    return { ok: true, playing: runtime.playing };
  } catch (err) {
    return fail((err && err.code) || 'obs-error', (err && err.message) || '');
  }
}

// Loop, fit and volume: saved at once, applied when OBS is connected.
async function update(patch) {
  const next = patch || {};
  if (typeof next.loop === 'boolean') settings.set('camera.loop', next.loop);
  if (next.fit === 'fit' || next.fit === 'fill') settings.set('camera.fit', next.fit);
  if (typeof next.muted === 'boolean') settings.set('camera.muted', next.muted);
  if (Number.isFinite(Number(next.volume))) settings.set('camera.volume', Math.max(0, Math.min(100, Number(next.volume))));
  if (typeof next.host === 'string' && next.host.trim()) settings.set('camera.host', next.host.trim().slice(0, 128));
  if (Number.isFinite(Number(next.port))) settings.set('camera.port', Math.max(1, Math.min(65535, Number(next.port))));
  if (typeof next.password === 'string') {
    const result = setPassword(next.password);
    if (!result.ok) return { ok: false, error: result.error, state: state() };
  }

  if (liveClient && liveClient.identified) {
    try {
      const sceneName = await ensureScene(liveClient);
      await applyMediaSettings(liveClient);
      await applyFit(liveClient, sceneName);
      runtime.lastError = '';
      runtime.lastErrorCode = '';
    } catch (err) {
      /* the setting is saved; OBS reports the failure on the next action */
    }
  }
  broadcast();
  return { ok: true, state: state() };
}

async function pickFile(entry) {
  const result = await dialog.showOpenDialog(entry && entry.win ? entry.win : null, {
    title: 'GB',
    properties: ['openFile'],
    filters: [{ name: 'Video', extensions: VIDEO_EXTENSIONS.map((ext) => ext.slice(1)) }],
  });
  if (!result || result.canceled || !result.filePaths || !result.filePaths.length) return { ok: false, error: 'canceled' };
  const file = result.filePaths[0];
  settings.set('camera.file', file);
  settings.set('camera.files', []);
  runtime.lastError = '';
  runtime.lastErrorCode = '';
  broadcast();
  return { ok: true, state: state() };
}

async function pickFolder(entry) {
  const result = await dialog.showOpenDialog(entry && entry.win ? entry.win : null, {
    title: 'GB',
    properties: ['openDirectory'],
  });
  if (!result || result.canceled || !result.filePaths || !result.filePaths.length) return { ok: false, error: 'canceled' };
  const files = mediaFilesIn(result.filePaths[0]);
  if (!files.length) return { ok: false, error: 'camera-folder-empty' };
  settings.set('camera.files', files);
  settings.set('camera.file', files[0]);
  runtime.lastError = '';
  runtime.lastErrorCode = '';
  broadcast();
  return { ok: true, state: state() };
}

function openDownloadPage() {
  shell.openExternal(OBS_DOWNLOAD_URL).catch(() => {});
  return { ok: true, url: OBS_DOWNLOAD_URL };
}

function openObs() {
  const detection = installed();
  if (!detection.found) return { ok: false, error: 'obs-not-installed' };
  const error = shell.openPath(detection.path);
  if (error && typeof error.then === 'function') error.catch(() => {});
  return { ok: true, path: detection.path };
}

module.exports = {
  state,
  test,
  start,
  stop,
  playPause,
  update,
  pickFile,
  pickFolder,
  openDownloadPage,
  openObs,
  installed,
  INPUT_NAME,
  OBS_DOWNLOAD_URL,
};
