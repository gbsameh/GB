'use strict';

// The virtual camera page: pick a video, drive OBS's virtual camera through its
// own WebSocket server, and show what is really happening.
//
// Everything the page can do goes through window.gbStore.call(channel), which
// the page preload limits to a fixed list of camera channels. The page itself
// never opens a socket and never touches the disk.

const el = (id) => document.getElementById(id);

const S = {
  strings: {},
  lang: 'ar',
  dir: 'rtl',
  cam: null,
  testing: false,
  volumeTimer: null,
};

function t(key, vars) {
  const value = key.split('.').reduce((acc, part) => (acc == null ? acc : acc[part]), S.strings);
  let text = typeof value === 'string' ? value : key;
  if (vars) {
    for (const [name, replacement] of Object.entries(vars)) {
      text = text.split('{' + name + '}').join(String(replacement));
    }
  }
  return text;
}

function applyTheme(theme) {
  if (!theme || !theme.tokens) return;
  for (const [name, value] of Object.entries(theme.tokens)) {
    if (typeof value === 'string' && name.startsWith('--')) {
      document.documentElement.style.setProperty(name, value);
    }
  }
}

function errorText(code, detail) {
  const key = 'camera.err.' + String(code || 'generic');
  const text = t(key);
  if (text !== key) return text;
  return detail ? t('camera.err.generic') + ': ' + detail : t('camera.err.generic');
}

function fileNameOf(fullPath) {
  const text = String(fullPath || '');
  const parts = text.split(/[\\/]/);
  return parts[parts.length - 1] || text;
}

function render() {
  const cam = S.cam || {};
  const live = !!cam.live;
  const hasSource = !!(cam.files && cam.files.length);

  const pill = el('state-pill');
  pill.classList.remove('live', 'warn');
  if (cam.busy) {
    pill.textContent = t('camera.statusBusy');
    pill.classList.add('warn');
  } else if (live) {
    pill.textContent = t('camera.statusLive');
    pill.classList.add('live');
  } else if (!cam.installed) {
    pill.textContent = t('camera.statusNoObs');
    pill.classList.add('warn');
  } else if (!cam.identified) {
    pill.textContent = t('camera.statusOffline');
  } else {
    pill.textContent = t('camera.statusStopped');
  }

  el('device-line').innerHTML = '';
  const deviceLine = el('device-line');
  deviceLine.appendChild(document.createTextNode(t('camera.deviceLine') + ' '));
  const device = document.createElement('strong');
  device.textContent = cam.deviceName || 'OBS Virtual Camera';
  deviceLine.appendChild(device);

  // OBS missing
  el('install-card').hidden = !!cam.installed;
  el('install-title').textContent = t('camera.install.title');
  el('install-body').textContent = t('camera.install.body');
  el('install-download').textContent = t('camera.install.button');
  el('install-retry').textContent = t('camera.install.retry');
  el('install-open').hidden = true;

  // Installed but not reachable: the WebSocket server is off or the password
  // is wrong. The steps to turn it on are spelled out.
  el('ws-card').hidden = !cam.installed || !!cam.identified;
  el('ws-title').textContent = t('camera.ws.title');
  el('ws-body').textContent = cam.hasPassword ? t('camera.ws.bodyPassword') : t('camera.ws.body');
  el('ws-test').textContent = S.testing ? t('camera.ws.testing') : t('camera.ws.test');
  el('ws-test').disabled = S.testing;
  el('ws-open').hidden = !cam.installPath;
  el('ws-open').textContent = t('camera.ws.open');
  const wsResult = el('ws-result');
  wsResult.hidden = !cam.error && !cam.identified;
  wsResult.textContent = cam.error ? errorText(cam.errorCode, cam.error) : cam.identified ? t('camera.ws.ok') : '';

  // Source
  el('source-title').textContent = t('camera.source.title');
  const preview = el('preview');
  if (hasSource) {
    const file = cam.files[0];
    el('source-name').textContent = fileNameOf(file);
    el('source-count').textContent =
      cam.files.length > 1 ? t('camera.source.count', { count: cam.files.length }) : t('camera.source.single');
    const wanted = 'gb://camera/file?path=' + encodeURIComponent(file);
    if (preview.getAttribute('src') !== wanted) preview.setAttribute('src', wanted);
    preview.hidden = false;
  } else {
    el('source-name').textContent = t('camera.source.none');
    el('source-count').textContent = '';
    preview.removeAttribute('src');
    preview.hidden = true;
  }
  el('pick-file').textContent = t('camera.source.chooseFile');
  el('pick-folder').textContent = t('camera.source.chooseFolder');

  // Controls
  el('controls-title').textContent = t('camera.controls.title');
  const playBtn = el('play-pause');
  playBtn.textContent = cam.playing ? t('camera.controls.pause') : t('camera.controls.play');
  playBtn.disabled = !live;
  el('loop-label').textContent = t('camera.controls.loop');
  el('loop').checked = cam.loop !== false;
  el('fit').textContent = t('camera.controls.fit');
  el('fill').textContent = t('camera.controls.fill');
  el('fit').classList.toggle('active', cam.fit !== 'fill');
  el('fill').classList.toggle('active', cam.fit === 'fill');
  el('mute').textContent = cam.muted ? t('camera.controls.unmute') : t('camera.controls.mute');
  el('volume-label').textContent = t('camera.controls.volume');
  el('volume').value = String(Number.isFinite(cam.volume) ? cam.volume : 100);

  const startStop = el('start-stop');
  startStop.textContent = live ? t('camera.controls.stop') : t('camera.controls.start');
  startStop.classList.toggle('danger', live);
  startStop.classList.toggle('primary', !live);
  startStop.disabled = !!cam.busy || !hasSource || !cam.installed;

  const error = el('error');
  error.hidden = !cam.error;
  error.textContent = cam.error ? errorText(cam.errorCode, cam.error) : '';

  // Connection
  el('connection-title').textContent = t('camera.connection.title');
  el('host-label').textContent = t('camera.connection.host');
  el('port-label').textContent = t('camera.connection.port');
  el('password-label').textContent = t('camera.connection.password');
  if (document.activeElement !== el('host')) el('host').value = cam.host || '127.0.0.1';
  if (document.activeElement !== el('port')) el('port').value = String(cam.port || 4455);
  el('password').placeholder = cam.hasPassword ? t('camera.connection.passwordSet') : '';
  el('save-connection').textContent = t('camera.connection.save');
  el('test-connection').textContent = t('camera.connection.test');
  el('test-connection').disabled = S.testing;
  el('connection-hint').textContent = cam.canEncrypt ? t('camera.connection.hint') : t('camera.connection.noEncryption');
  el('privacy').textContent = t('camera.privacy');
}

async function refresh() {
  const result = await window.gbStore.call('camera:state');
  if (result && result.camera) {
    S.cam = result.camera;
    render();
  }
}

async function act(channel, payload) {
  const result = await window.gbStore.call(channel, payload);
  if (result && result.state) S.cam = result.state;
  else if (result && result.camera) S.cam = result.camera;
  if (result && result.ok === false && result.error && result.error !== 'canceled') {
    S.cam = Object.assign({}, S.cam || {}, { error: result.detail || '', errorCode: result.error });
  }
  render();
  return result;
}

function wire() {
  el('pick-file').addEventListener('click', () => act('camera:pick-file'));
  el('pick-folder').addEventListener('click', () => act('camera:pick-folder'));

  el('start-stop').addEventListener('click', async () => {
    const live = !!(S.cam && S.cam.live);
    await act(live ? 'camera:stop' : 'camera:start');
  });

  el('play-pause').addEventListener('click', () => act('camera:play'));

  el('loop').addEventListener('change', () => act('camera:update', { loop: el('loop').checked }));

  for (const mode of ['fit', 'fill']) {
    el(mode).addEventListener('click', () => act('camera:update', { fit: mode }));
  }

  el('mute').addEventListener('click', () => act('camera:update', { muted: !(S.cam && S.cam.muted) }));

  el('volume').addEventListener('input', () => {
    const value = Number(el('volume').value);
    if (S.volumeTimer) clearTimeout(S.volumeTimer);
    S.volumeTimer = setTimeout(() => act('camera:update', { volume: value }), 180);
  });

  el('save-connection').addEventListener('click', async () => {
    const payload = { host: el('host').value.trim(), port: Number(el('port').value) };
    const password = el('password').value;
    if (password) payload.password = password;
    const result = await act('camera:update', payload);
    if (result && result.ok) {
      el('password').value = '';
      const note = el('connection-result');
      note.hidden = false;
      note.textContent = t('camera.connection.saved');
    }
  });

  el('test-connection').addEventListener('click', async () => {
    S.testing = true;
    render();
    const result = await act('camera:test');
    S.testing = false;
    const note = el('connection-result');
    note.hidden = false;
    if (result && result.ok) {
      const version = (result.version && result.version.obsVersion) || '';
      note.textContent = version ? t('camera.connection.testOk', { version }) : t('camera.connection.testOkPlain');
    } else {
      note.textContent = errorText(result && result.error, result && result.detail);
    }
    render();
  });

  el('install-download').addEventListener('click', () => window.gbStore.call('camera:open-download'));
  el('install-retry').addEventListener('click', () => refresh());
  el('ws-open').addEventListener('click', () => window.gbStore.call('camera:open-obs'));
  el('ws-test').addEventListener('click', () => el('test-connection').click());

  window.gbStore.onCamera((snapshot) => {
    if (!snapshot) return;
    S.cam = snapshot;
    render();
  });
}

async function boot() {
  const info = await window.gbStore.call('store:boot');
  applyTheme(info && info.theme);
  S.strings = (info && info.strings) || {};
  S.lang = (info && info.lang) || 'ar';
  S.dir = (info && info.dir) || (S.lang === 'ar' ? 'rtl' : 'ltr');
  document.documentElement.lang = S.lang;
  document.documentElement.dir = S.dir;

  document.title = t('camera.title');
  el('title').textContent = t('camera.title');
  el('subtitle').textContent = t('camera.subtitle');

  wire();
  await refresh();
}

boot().catch((err) => {
  document.body.textContent = String((err && err.message) || err);
});
