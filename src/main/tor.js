'use strict';

// Optional Tor window. Off by default.
//
// GB does not ship, download or start Tor. It only uses a Tor SOCKS port that
// is already running on this machine, and every request in the Tor window goes
// through that proxy. If the port is closed we say so and open nothing.

const net = require('net');
const { session } = require('electron');

const TOR_HOST = '127.0.0.1';
const TOR_PORT = 9050;
const PROXY_RULES = 'socks5://' + TOR_HOST + ':' + TOR_PORT;

let counter = 0;
let lastCheck = { at: 0, available: false };

function checkPort(timeoutMs) {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    let settled = false;
    const finish = (available) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(available);
    };
    socket.setTimeout(timeoutMs || 1200);
    socket.once('connect', () => finish(true));
    socket.once('timeout', () => finish(false));
    socket.once('error', () => finish(false));
    try {
      socket.connect(TOR_PORT, TOR_HOST);
    } catch (err) {
      finish(false);
    }
  });
}

// Cached for a few seconds so the settings panel can poll it cheaply.
async function isAvailable(force) {
  const now = Date.now();
  if (!force && now - lastCheck.at < 8000) return lastCheck.available;
  const available = await checkPort();
  lastCheck = { at: now, available };
  return available;
}

function isLoopbackProxyReachable() {
  return lastCheck.available;
}

// A fresh in-memory partition, pinned to the local SOCKS port, with a request
// guard that cancels anything that is not plain web traffic.
async function createTorSession() {
  counter += 1;
  const partition = 'gb-tor-' + Date.now() + '-' + counter;
  const ses = session.fromPartition(partition, { cache: false });

  await ses.setProxy({
    mode: 'fixed_servers',
    proxyRules: PROXY_RULES,
    // "<-loopback>" removes Chromium's built-in bypass for localhost, so even
    // loopback traffic goes through Tor instead of straight out.
    proxyBypassRules: '<-loopback>',
    pacScript: '',
  });

  // Leak guard: only http(s) and our own local start page may load. Everything
  // else (ftp, ws to a raw host, file, data navigations) is refused, so a page
  // cannot quietly step outside the proxy.
  ses.webRequest.onBeforeRequest({ urls: ['<all_urls>'] }, (details, callback) => {
    try {
      const protocol = new URL(details.url).protocol;
      if (protocol === 'http:' || protocol === 'https:' || protocol === 'gb:') return callback({});
      return callback({ cancel: true });
    } catch (err) {
      return callback({ cancel: true });
    }
  });

  // No downloads inside a Tor window.
  ses.on('will-download', (event) => {
    event.preventDefault();
  });

  ses.setPermissionRequestHandler((webContents, permission, callback) => {
    callback(permission === 'fullscreen');
  });

  return ses;
}

function status() {
  return {
    host: TOR_HOST,
    port: TOR_PORT,
    proxy: PROXY_RULES,
    available: lastCheck.available,
  };
}

module.exports = { isAvailable, createTorSession, status, isLoopbackProxyReachable, TOR_HOST, TOR_PORT, PROXY_RULES };
