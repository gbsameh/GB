'use strict';

// Offline proof of the obs-websocket v5 client: handshake, password challenge,
// and every request the virtual camera sends. Runs against test/stub-obs.js, so
// it needs no OBS and no network.
//
//   node scripts/obs-client-test.js

const assert = require('assert');
const { StubObs } = require('../test/stub-obs');
const { ObsClient, withClient } = require('../src/main/obs');

const PORT = 4461;
const PASSWORD = 'secret';

async function identify(client) {
  // Listeners first: OBS can refuse the password in the same breath as the
  // handshake, and a listener attached afterwards would miss it.
  const ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Object.assign(new Error('identify timeout'), { code: 'timeout' })), 4000);
    client.once('identified', () => {
      clearTimeout(timer);
      resolve();
    });
    client.once('closed', (reason) => {
      clearTimeout(timer);
      const text = String(reason);
      reject(Object.assign(new Error(text), { code: text.indexOf('obs-auth') === 0 ? text : 'obs-closed' }));
    });
  });
  await client.connect();
  await ready;
}

async function main() {
  const stub = new StubObs({ port: PORT, password: PASSWORD });
  await stub.start();
  try {
    console.log('case 1: happy path');
    // 1. connect, identify, and run the sequence the page's Start button runs
    const client = new ObsClient({ host: '127.0.0.1', port: PORT, password: PASSWORD });
    await identify(client);
    assert.strictEqual(client.identified, true, 'client should be identified');
    assert.strictEqual(stub.identified, true, 'stub should have accepted the password');

    const version = await client.request('GetVersion');
    assert.strictEqual(version.obsVersion, '30.1.2');

    const scenes = await client.request('GetSceneList');
    assert.strictEqual(scenes.currentProgramSceneName, 'Scene');

    const list = await client.request('GetInputList');
    assert.deepStrictEqual(list.inputs, []);

    await client.request('CreateInput', {
      sceneName: 'Scene',
      inputName: 'GB Virtual Camera',
      inputKind: 'ffmpeg_source',
      inputSettings: { local_file: '/videos/a.mp4', looping: true },
      sceneItemEnabled: true,
    });
    assert.strictEqual(stub.input, 'GB Virtual Camera');

    await client.request('SetInputSettings', {
      inputName: 'GB Virtual Camera',
      inputSettings: { local_file: '/videos/b.mp4', looping: false },
      overlay: true,
    });
    assert.strictEqual(stub.inputSettings.local_file, '/videos/b.mp4');
    assert.strictEqual(stub.looping, false);

    await client.request('SetInputVolume', { inputName: 'GB Virtual Camera', inputVolumeMul: 0.4 });
    assert.strictEqual(stub.volume, 0.4);
    await client.request('SetInputMute', { inputName: 'GB Virtual Camera', inputMuted: true });
    assert.strictEqual(stub.muted, true);

    const video = await client.request('GetVideoSettings');
    const item = await client.request('GetSceneItemId', { sceneName: 'Scene', sourceName: 'GB Virtual Camera' });
    await client.request('SetSceneItemTransform', {
      sceneName: 'Scene',
      sceneItemId: item.sceneItemId,
      sceneItemTransform: { boundsType: 'OBS_BOUNDS_SCALE_INNER', boundsWidth: video.baseWidth, boundsHeight: video.baseHeight },
    });
    assert.strictEqual(stub.transform.boundsWidth, 1920);
    assert.strictEqual(stub.transform.boundsType, 'OBS_BOUNDS_SCALE_INNER');

    await client.request('StartVirtualCam');
    const cam = await client.request('GetVirtualCamStatus');
    assert.strictEqual(cam.outputActive, true);
    assert.strictEqual(stub.virtualCam, true);

    const media1 = await client.request('GetMediaInputStatus', { inputName: 'GB Virtual Camera' });
    assert.strictEqual(media1.mediaState, 'OBS_MEDIA_STATE_PLAYING');
    await client.request('TriggerMediaInputAction', {
      inputName: 'GB Virtual Camera',
      mediaAction: 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_PAUSE',
    });
    const media2 = await client.request('GetMediaInputStatus', { inputName: 'GB Virtual Camera' });
    assert.strictEqual(media2.mediaState, 'OBS_MEDIA_STATE_PAUSED');

    await client.request('StopVirtualCam');
    assert.strictEqual(stub.virtualCam, false);
    client.close();

    console.log('case 2: wrong password');
    // 2. a wrong password is refused, with the code the page translates
    const wrong = new ObsClient({ host: '127.0.0.1', port: PORT, password: 'not-the-password' });
    let authCode = '';
    try {
      await identify(wrong);
    } catch (err) {
      authCode = err.code || '';
    }
    assert.strictEqual(authCode, 'obs-auth-failed', 'wrong password should map to obs-auth-failed, got ' + authCode);
    wrong.close();

    console.log('case 3: no server');
    // 3. no server at all: the "OBS is not running" case
    let refusedCode = '';
    try {
      await withClient({ host: '127.0.0.1', port: 4462, password: '' }, async () => {});
    } catch (err) {
      refusedCode = err.code || '';
    }
    assert.strictEqual(refusedCode, 'obs-not-running', 'closed port should map to obs-not-running, got ' + refusedCode);

    console.log('case 4: no password given');
    // 4. a password-protected server with no password given
    const noPass = new ObsClient({ host: '127.0.0.1', port: PORT, password: '' });
    let requiredCode = '';
    try {
      await identify(noPass);
    } catch (err) {
      requiredCode = err.code || '';
    }
    assert.strictEqual(requiredCode, 'obs-auth-required', 'missing password should map to obs-auth-required, got ' + requiredCode);
    noPass.close();

    console.log('obs client: all assertions passed (' + stub.requests.length + ' requests exercised)');
  } finally {
    stub.stop();
  }
  // The stub may still hold a socket for a moment; the result is already printed.
  setTimeout(() => process.exit(0), 50).unref();
}

main().catch((err) => {
  console.error('FAILED', err && err.stack ? err.stack : err);
  process.exit(1);
});
