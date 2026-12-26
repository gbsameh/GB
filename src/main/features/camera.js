'use strict';

// Virtual camera: state, device selection, start and stop.

const virtualCamera = require('../virtual-camera');

// The channels this feature owns. The registry refuses to start if the code
// below registers anything else, or if another feature claims one of these.
const CHANNELS = [
  'camera:state',
  'camera:test',
  'camera:start',
  'camera:stop',
  'camera:play',
  'camera:update',
  'camera:pick-file',
  'camera:pick-folder',
  'camera:open-download',
  'camera:open-obs',
  'camera:open-page',
];

function register(ctx) {
  const { entryOf, handle } = ctx;

  handle('camera:state', () => ({ ok: true, camera: virtualCamera.state() }));

  handle('camera:test', () => virtualCamera.test());

  handle('camera:start', () => virtualCamera.start());

  handle('camera:stop', () => virtualCamera.stop());

  handle('camera:play', () => virtualCamera.playPause());

  handle('camera:update', (event, payload) => virtualCamera.update(payload || {}));

  handle('camera:pick-file', (event) => virtualCamera.pickFile(entryOf(event)));

  handle('camera:pick-folder', (event) => virtualCamera.pickFolder(entryOf(event)));

  handle('camera:open-download', () => virtualCamera.openDownloadPage());

  handle('camera:open-obs', () => virtualCamera.openObs());

  handle('camera:open-page', (event) => {
    const entry = entryOf(event);
    if (!entry) return { ok: false, error: 'no-window' };
    entry.tabs.create({ url: 'gb://camera/', activate: true });
    return { ok: true };
  });
}

module.exports = { id: "camera", channels: CHANNELS, register };
