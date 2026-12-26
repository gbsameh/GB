'use strict';

// Development helpers: log renderer console output to the terminal and capture
// the window to a PNG. They are only active in an unpackaged build with GB_SHOT
// set, so a build he installs has no environment variable that can turn on
// capture, logging or evaluation in his browser.

const fs = require('fs');

function isPackaged() {
  try {
    const { app } = require('electron');
    return !!(app && app.isPackaged);
  } catch (err) {
    // No app object at all is not a development build.
    return true;
  }
}

// The whole decision, kept separate so a test can check it without Electron.
function devEnabled(env, packaged) {
  return !!env && !!env.GB_SHOT && packaged !== true;
}

function enabled() {
  return devEnabled(process.env, isPackaged());
}

function attach(webContents, label) {
  if (!enabled() || !webContents) return;
  try {
    webContents.on('console-message', (...args) => {
      const second = args[1];
      if (second && typeof second === 'object') {
        console.log('[' + label + ']', second.level, second.message, (second.sourceId || '') + ':' + (second.lineNumber || ''));
      } else {
        console.log('[' + label + ']', args[1], args[2], args[4] || '');
      }
    });
    webContents.on('preload-error', (event, preloadPath, error) => {
      console.error('[' + label + '] preload error', preloadPath, error && error.message);
    });
  } catch (err) {
    console.error('[debug] attach failed', err && err.message);
  }
}

async function capture(webContents, file) {
  if (!webContents || webContents.isDestroyed()) return false;
  try {
    const image = await webContents.capturePage();
    if (!image || image.isEmpty()) {
      console.error('[shot] empty capture for', file);
      return false;
    }
    fs.writeFileSync(file, image.toPNG());
    console.log('[shot] wrote', file, image.getSize());
    return true;
  } catch (err) {
    console.error('[shot] failed for', file, err && err.message);
    return false;
  }
}

module.exports = { enabled, devEnabled, attach, capture };
