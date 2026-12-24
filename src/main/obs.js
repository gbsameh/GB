'use strict';

// A small obs-websocket (v5) client: just enough of the protocol for the
// virtual camera, with no SDK and no dependency.
//
// OBS ships this server itself since version 28, on port 4455 by default. The
// protocol is JSON over a WebSocket, so this file carries a minimal RFC 6455
// client (connect, text frames, ping/pong, close) and the v5 handshake:
// Hello (op 0) -> Identify (op 1, with the password challenge answered) ->
// Identified (op 2), then Request (op 6) / Response (op 7) pairs.
//
// Every failure that can happen on a real machine gets a code the page can
// translate: obs-not-running, obs-auth-failed, obs-timeout, obs-refused.

const net = require('net');
const crypto = require('crypto');
const { EventEmitter } = require('events');

const RPC_VERSION = 1;
const DEFAULT_TIMEOUT_MS = 6000;
const REQUEST_TIMEOUT_MS = 8000;

function base64Sha256(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('base64');
}

// The v5 authentication string: base64(sha256(base64(sha256(password+salt))+challenge))
function authString(password, salt, challenge) {
  return base64Sha256(base64Sha256(String(password || '') + String(salt || '')) + String(challenge || ''));
}

class ObsClient extends EventEmitter {
  constructor(options = {}) {
    super();
    this.host = String(options.host || '127.0.0.1');
    this.port = Number(options.port) || 4455;
    this.password = String(options.password || '');
    this.socket = null;
    this.connected = false;
    this.identified = false;
    this.buffer = Buffer.alloc(0);
    this.fragments = [];
    this.nextId = 1;
    this.pending = new Map();
    this.closedReason = '';
    this.failure = '';
    this.obsVersion = '';
  }

  connect() {
    return new Promise((resolve, reject) => {
      if (this.connected) {
        resolve({ ok: true, already: true });
        return;
      }
      const socket = net.connect({ host: this.host, port: this.port });
      this.socket = socket;
      let settled = false;
      const fail = (code) => {
        if (settled) return;
        settled = true;
        this.close();
        reject(Object.assign(new Error(code), { code }));
      };
      const timer = setTimeout(() => fail('obs-timeout'), DEFAULT_TIMEOUT_MS);

      socket.on('error', (err) => {
        clearTimeout(timer);
        const code = err && err.code === 'ECONNREFUSED' ? 'obs-not-running' : 'obs-error';
        fail(code);
      });

      socket.on('close', () => {
        clearTimeout(timer);
        const wasIdentified = this.identified;
        this.connected = false;
        this.identified = false;
        this.rejectAll('obs-closed');
        if (!settled) {
          settled = true;
          reject(Object.assign(new Error('obs-closed'), { code: 'obs-closed' }));
        } else if (wasIdentified) {
          this.emit('closed', this.closedReason || 'obs-closed');
        }
      });

      socket.on('connect', () => {
        clearTimeout(timer);
        const key = crypto.randomBytes(16).toString('base64');
        const request =
          'GET / HTTP/1.1\r\n' +
          'Host: ' + this.host + ':' + this.port + '\r\n' +
          'Upgrade: websocket\r\n' +
          'Connection: Upgrade\r\n' +
          'Sec-WebSocket-Key: ' + key + '\r\n' +
          'Sec-WebSocket-Version: 13\r\n\r\n';
        socket.write(request);
        this.handshakeDone = false;
        this.handshakeResolve = () => {
          if (settled) return;
          settled = true;
          resolve({ ok: true });
        };
        this.handshakeReject = (code) => fail(code);
      });

      socket.on('data', (chunk) => this.onData(chunk));
    });
  }

  onData(chunk) {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    if (!this.handshakeDone) {
      const end = this.buffer.indexOf('\r\n\r\n');
      if (end === -1) return;
      const head = this.buffer.slice(0, end).toString('utf8');
      this.buffer = this.buffer.slice(end + 4);
      if (!/^HTTP\/1\.1 101/i.test(head)) {
        if (this.handshakeReject) this.handshakeReject('obs-refused');
        return;
      }
      this.handshakeDone = true;
      this.connected = true;
      if (this.handshakeResolve) this.handshakeResolve();
    }
    this.readFrames();
  }

  readFrames() {
    for (;;) {
      if (this.buffer.length < 2) return;
      const first = this.buffer[0];
      const second = this.buffer[1];
      const fin = (first & 0x80) !== 0;
      const opcode = first & 0x0f;
      const masked = (second & 0x80) !== 0;
      let length = second & 0x7f;
      let offset = 2;
      if (length === 126) {
        if (this.buffer.length < 4) return;
        length = this.buffer.readUInt16BE(2);
        offset = 4;
      } else if (length === 127) {
        if (this.buffer.length < 10) return;
        const big = this.buffer.readBigUInt64BE(2);
        if (big > BigInt(Number.MAX_SAFE_INTEGER)) {
          this.close();
          return;
        }
        length = Number(big);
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

      if (opcode === 0x1 || opcode === 0x0) {
        this.fragments.push(payload);
        if (fin) {
          const text = Buffer.concat(this.fragments).toString('utf8');
          this.fragments = [];
          this.onMessage(text);
        }
      } else if (opcode === 0x8) {
        // 4009 is AuthenticationFailed: OBS closes the socket with it after
        // refusing the password, and the page needs that as its own message.
        const code = payload.length >= 2 ? payload.readUInt16BE(0) : 0;
        if (code === 4009) {
          this.failAndClose('obs-auth-failed');
        } else {
          this.closedReason = 'obs-closed';
          this.close();
        }
        return;
      } else if (opcode === 0x9) {
        this.sendFrame(0xa, payload);
      } else if (opcode === 0xa) {
        /* pong: nothing to do */
      }
    }
  }

  sendFrame(opcode, payload) {
    if (!this.socket || this.socket.destroyed) return;
    const data = Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload), 'utf8');
    const mask = crypto.randomBytes(4);
    let header;
    if (data.length < 126) {
      header = Buffer.alloc(2);
      header[1] = 0x80 | data.length;
    } else if (data.length < 65536) {
      header = Buffer.alloc(4);
      header[1] = 0x80 | 126;
      header.writeUInt16BE(data.length, 2);
    } else {
      header = Buffer.alloc(10);
      header[1] = 0x80 | 127;
      header.writeBigUInt64BE(BigInt(data.length), 2);
    }
    header[0] = 0x80 | opcode;
    const masked = Buffer.allocUnsafe(data.length);
    for (let i = 0; i < data.length; i += 1) masked[i] = data[i] ^ mask[i % 4];
    try {
      this.socket.write(Buffer.concat([header, mask, masked]));
    } catch (err) {
      /* the socket is gone; the close handler reports it */
    }
  }

  sendJson(object) {
    this.sendFrame(0x1, JSON.stringify(object));
  }

  onMessage(text) {
    let message;
    try {
      message = JSON.parse(text);
    } catch (err) {
      return;
    }
    const op = message && message.op;
    const data = (message && message.d) || {};
    if (op === 0) {
      // Hello: answer with Identify, adding the password answer when asked for.
      this.obsVersion = String(data.obsWebSocketVersion || '');
      const identify = { rpcVersion: RPC_VERSION, eventSubscriptions: 0 };
      if (data.authentication && data.authentication.challenge) {
        if (!this.password) {
          this.failAndClose('obs-auth-required');
          return;
        }
        identify.authentication = authString(this.password, data.authentication.salt, data.authentication.challenge);
      }
      this.sendJson({ op: 1, d: identify });
      return;
    }
    if (op === 2) {
      this.identified = true;
      this.emit('identified', { version: this.obsVersion });
      return;
    }
    if (op === 7) {
      // A refused Identify arrives as a normal response, not a close.
      if (data.requestType === 'Identify' && data.requestStatus && data.requestStatus.result === false) {
        this.failAndClose('obs-auth-failed');
        return;
      }
      const pending = this.pending.get(data.requestId);
      if (!pending) return;
      this.pending.delete(data.requestId);
      clearTimeout(pending.timer);
      const status = data.requestStatus || {};
      if (status.result === false) {
        const code = Number(status.code) || 0;
        const error = new Error(status.comment || ('obs request failed: ' + code));
        error.code = code === 4009 ? 'obs-auth-failed' : 'obs-request-failed';
        error.obsCode = code;
        pending.reject(error);
        return;
      }
      pending.resolve(data.responseData || {});
      return;
    }
    if (op === 5) {
      this.emit('event', { type: data.eventType, data: data.eventData || {} });
    }
  }

  request(requestType, requestData) {
    return new Promise((resolve, reject) => {
      if (!this.identified) {
        reject(Object.assign(new Error('not connected'), { code: 'obs-not-connected' }));
        return;
      }
      const requestId = 'gb-' + this.nextId++;
      const timer = setTimeout(() => {
        this.pending.delete(requestId);
        reject(Object.assign(new Error('obs-timeout'), { code: 'obs-timeout' }));
      }, REQUEST_TIMEOUT_MS);
      if (timer.unref) timer.unref();
      this.pending.set(requestId, { resolve, reject, timer });
      this.sendJson({ op: 6, d: { requestType, requestId, requestData: requestData || {} } });
    });
  }

  // Ends the connection with a reason the caller can translate. Used for the
  // three ways OBS refuses a password, so all of them reach the page as
  // obs-auth-required or obs-auth-failed rather than a silent stall.
  failAndClose(reason) {
    this.closedReason = reason;
    this.failure = reason;
    try {
      this.emit('closed', reason);
    } catch (err) {
      /* a listener threw; the close still has to happen */
    }
    this.close();
  }

  rejectAll(code) {
    for (const [, pending] of this.pending) {
      clearTimeout(pending.timer);
      pending.reject(Object.assign(new Error(code), { code }));
    }
    this.pending.clear();
  }

  close() {
    this.connected = false;
    this.identified = false;
    this.rejectAll('obs-closed');
    if (this.socket) {
      try {
        this.socket.destroy();
      } catch (err) {
        /* already gone */
      }
      this.socket = null;
    }
  }
}

// Connects and waits for Identified. The failure listeners go on before the
// socket does, so an OBS that refuses the password in the same breath as the
// handshake cannot slip past them.
async function connectAndIdentify(options) {
  const client = new ObsClient(options);
  const ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Object.assign(new Error('obs-timeout'), { code: 'obs-timeout' })), DEFAULT_TIMEOUT_MS);
    client.once('identified', () => {
      clearTimeout(timer);
      resolve(client);
    });
    client.once('closed', (reason) => {
      clearTimeout(timer);
      const text = String(reason || '');
      const code = text.indexOf('obs-auth') === 0 ? text : 'obs-closed';
      reject(Object.assign(new Error(code), { code }));
    });
  });
  try {
    await client.connect();
    if (client.failure) throw Object.assign(new Error(client.failure), { code: client.failure });
    return await ready;
  } catch (err) {
    client.close();
    throw err;
  }
}

// One call, one connection: connect, identify, run, close. Used for Test
// connection and for the status probe, so nothing stays open behind the page.
async function withClient(options, fn) {
  const client = await connectAndIdentify(options);
  try {
    return await fn(client);
  } finally {
    client.close();
  }
}

module.exports = { ObsClient, withClient, connectAndIdentify, authString, DEFAULT_PORT: 4455 };
