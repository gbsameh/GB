'use strict';

// A stub obs-websocket v5 server, for testing the client without OBS.
// Implements the handshake (Hello with salt+challenge), the Identify check and
// the requests the virtual camera uses. Nothing here ships: it lives in the
// test folder and is only run by scripts/obs-client-test.js.

const net = require('net');
const crypto = require('crypto');
const { EventEmitter } = require('events');

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

function acceptKey(key) {
  return crypto.createHash('sha1').update(key + GUID).digest('base64');
}

function frame(text) {
  const data = Buffer.from(text, 'utf8');
  let header;
  if (data.length < 126) {
    header = Buffer.alloc(2);
    header[1] = data.length;
  } else if (data.length < 65536) {
    header = Buffer.alloc(4);
    header[1] = 126;
    header.writeUInt16BE(data.length, 2);
  } else {
    header = Buffer.alloc(10);
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(data.length), 2);
  }
  header[0] = 0x81;
  return Buffer.concat([header, data]);
}

class StubObs extends EventEmitter {
  constructor(options = {}) {
    super();
    this.port = Number(options.port) || 4460;
    this.password = options.password == null ? 'secret' : String(options.password);
    this.salt = 'stub-salt';
    this.challenge = 'stub-challenge';
    this.server = null;
    this.socket = null;
    this.identified = false;
    this.buffer = Buffer.alloc(0);
    this.handshaken = false;
    this.input = null;
    this.inputSettings = null;
    this.looping = false;
    this.muted = false;
    this.volume = 1;
    this.virtualCam = false;
    this.mediaState = 'OBS_MEDIA_STATE_STOPPED';
    this.requests = [];
    this.authAttempts = [];
  }

  start() {
    return new Promise((resolve, reject) => {
      this.server = net.createServer((socket) => this.onSocket(socket));
      this.server.on('error', reject);
      this.server.listen(this.port, '127.0.0.1', () => resolve({ port: this.port }));
    });
  }

  stop() {
    if (this.socket) {
      try {
        this.socket.destroy();
      } catch (err) {
        /* ignore */
      }
    }
    if (this.server) {
      this.server.close();
      this.server = null;
    }
  }

  onSocket(socket) {
    // Per-connection state: a second client gets its own handshake and Hello.
    this.socket = socket;
    this.handshaken = false;
    this.buffer = Buffer.alloc(0);
    this.identified = false;
    socket.on('error', () => {});
    socket.on('data', (chunk) => this.onData(chunk));
  }

  onData(chunk) {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    if (!this.handshaken) {
      const end = this.buffer.indexOf('\r\n\r\n');
      if (end === -1) return;
      const head = this.buffer.slice(0, end).toString('utf8');
      this.buffer = this.buffer.slice(end + 4);
      const keyMatch = /Sec-WebSocket-Key:\s*(.+)/i.exec(head);
      const key = keyMatch ? keyMatch[1].trim() : '';
      this.socket.write(
        'HTTP/1.1 101 Switching Protocols\r\n' +
          'Upgrade: websocket\r\n' +
          'Connection: Upgrade\r\n' +
          'Sec-WebSocket-Accept: ' + acceptKey(key) + '\r\n\r\n'
      );
      this.handshaken = true;
      this.send({
        op: 0,
        d: {
          obsWebSocketVersion: '5.5.2',
          rpcVersion: 1,
          authentication: this.password ? { challenge: this.challenge, salt: this.salt } : undefined,
        },
      });
    }
    this.readFrames();
  }

  readFrames() {
    for (;;) {
      if (this.buffer.length < 2) return;
      const first = this.buffer[0];
      const second = this.buffer[1];
      const masked = (second & 0x80) !== 0;
      let length = second & 0x7f;
      let offset = 2;
      if (length === 126) {
        if (this.buffer.length < 4) return;
        length = this.buffer.readUInt16BE(2);
        offset = 4;
      } else if (length === 127) {
        if (this.buffer.length < 10) return;
        length = Number(this.buffer.readBigUInt64BE(2));
        offset = 10;
      }
      const maskLength = masked ? 4 : 0;
      if (this.buffer.length < offset + maskLength + length) return;
      let payload = this.buffer.slice(offset + maskLength, offset + maskLength + length);
      if (masked) {
        const mask = this.buffer.slice(offset, offset + 4);
        const copy = Buffer.allocUnsafe(payload.length);
        for (let i = 0; i < payload.length; i += 1) copy[i] = payload[i] ^ mask[i % 4];
        payload = copy;
      }
      this.buffer = this.buffer.slice(offset + maskLength + length);
      const opcode = first & 0x0f;
      if (opcode === 0x1) this.onMessage(payload.toString('utf8'));
      else if (opcode === 0x8) return this.stop();
    }
  }

  send(object) {
    if (!this.socket || this.socket.destroyed) return;
    this.socket.write(frame(JSON.stringify(object)));
  }

  expectedAuth() {
    const secret = crypto.createHash('sha256').update(this.password + this.salt, 'utf8').digest('base64');
    return crypto.createHash('sha256').update(secret + this.challenge, 'utf8').digest('base64');
  }

  onMessage(text) {
    let message;
    try {
      message = JSON.parse(text);
    } catch (err) {
      return;
    }
    if (message.op === 1) {
      const auth = (message.d && message.d.authentication) || '';
      this.authAttempts.push(auth);
      if (this.password && auth !== this.expectedAuth()) {
        // 4009: AuthenticationFailed
        this.send({ op: 7, d: { requestType: 'Identify', requestId: 'identify', requestStatus: { result: false, code: 4009, comment: 'Authentication failed.' } } });
        const closePayload = Buffer.alloc(2);
        closePayload.writeUInt16BE(4009, 0);
        if (this.socket) this.socket.write(Buffer.concat([Buffer.from([0x88, 0x02]), closePayload]));
        if (this.socket) this.socket.end();
        return;
      }
      this.identified = true;
      this.send({ op: 2, d: { negotiatedRpcVersion: 1 } });
      return;
    }
    if (message.op === 6) {
      const requestType = message.d.requestType;
      const requestId = message.d.requestId;
      const data = message.d.requestData || {};
      this.requests.push({ requestType, data });
      const reply = (responseData) =>
        this.send({ op: 7, d: { requestType, requestId, requestStatus: { result: true, code: 100 }, responseData } });
      const fail = (code, comment) =>
        this.send({ op: 7, d: { requestType, requestId, requestStatus: { result: false, code, comment } } });
      this.handle(requestType, data, reply, fail);
    }
  }

  handle(requestType, data, reply, fail) {
    switch (requestType) {
      case 'GetVersion':
        reply({ obsVersion: '30.1.2', obsWebSocketVersion: '5.5.2', availableRequests: ['GetVersion', 'GetSceneList'] });
        return;
      case 'GetSceneList':
        reply({
          currentProgramSceneName: 'Scene',
          scenes: [{ sceneName: 'Scene', sceneIndex: 0 }],
        });
        return;
      case 'GetInputList':
        reply({ inputs: this.input ? [{ inputName: this.input, inputKind: 'ffmpeg_source' }] : [] });
        return;
      case 'CreateInput':
        this.input = data.inputName;
        this.inputSettings = data.inputSettings || {};
        this.looping = !!(this.inputSettings && this.inputSettings.looping);
        reply({ inputUuid: 'stub-uuid' });
        return;
      case 'SetInputSettings':
        this.inputSettings = Object.assign({}, this.inputSettings || {}, data.inputSettings || {});
        this.looping = !!this.inputSettings.looping;
        reply({});
        return;
      case 'GetInputSettings':
        reply({ inputSettings: this.inputSettings || {}, inputKind: 'ffmpeg_source' });
        return;
      case 'SetInputVolume':
        this.volume = Number(data.inputVolumeMul);
        reply({});
        return;
      case 'SetInputMute':
        this.muted = data.inputMuted === true;
        reply({});
        return;
      case 'GetVideoSettings':
        reply({ baseWidth: 1920, baseHeight: 1080, outputWidth: 1920, outputHeight: 1080 });
        return;
      case 'GetSceneItemId':
        reply({ sceneItemId: 7 });
        return;
      case 'SetSceneItemTransform':
        this.transform = data.sceneItemTransform;
        reply({});
        return;
      case 'StartVirtualCam':
        this.virtualCam = true;
        this.mediaState = 'OBS_MEDIA_STATE_PLAYING';
        reply({});
        return;
      case 'StopVirtualCam':
        this.virtualCam = false;
        this.mediaState = 'OBS_MEDIA_STATE_STOPPED';
        reply({});
        return;
      case 'GetVirtualCamStatus':
        reply({ outputActive: this.virtualCam });
        return;
      case 'GetMediaInputStatus':
        reply({ mediaState: this.mediaState, mediaCursor: 0, mediaDuration: 1000 });
        return;
      case 'TriggerMediaInputAction':
        if (data.mediaAction === 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_PAUSE') this.mediaState = 'OBS_MEDIA_STATE_PAUSED';
        else this.mediaState = 'OBS_MEDIA_STATE_PLAYING';
        reply({});
        return;
      default:
        fail(204, 'Unknown request type');
    }
  }
}

module.exports = { StubObs };
