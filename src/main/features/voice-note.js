'use strict';

// Voice notes: record, list, play, delete.

const { dialog } = require('electron');
const i18n = require('../i18n');
const path = require('path');
const settingsWindow = require('../settings-window');
const voiceNote = require('../voice-note');

// The channels this feature owns. The registry refuses to start if the code
// below registers anything else, or if another feature claims one of these.
const CHANNELS = [
  'voicenote:status',
  'voicenote:pick',
  'voicenote:convert',
  'voicenote:cancel',
];

function register(ctx) {
  const { handle } = ctx;

  handle('voicenote:status', () => ({ ok: true, status: voiceNote.status() }));

  handle('voicenote:pick', async () => {
    const win = settingsWindow.current();
    const result = await dialog.showOpenDialog(win || undefined, {
      title: i18n.t('voiceNote.pick'),
      properties: ['openFile'],
      filters: [{ name: 'Audio', extensions: ['mp3', 'wav', 'm4a', 'aac', 'ogg', 'oga', 'opus', 'flac', 'webm', 'mp4'] }],
    });
    if (result.canceled || !result.filePaths.length) return { ok: false, canceled: true };
    return { ok: true, path: result.filePaths[0] };
  });

  handle('voicenote:convert', (event, payload) => {
    const sender = settingsWindow.current();
    const emit = (data) => {
      if (!sender || sender.isDestroyed()) return;
      try {
        sender.webContents.send('voicenote:event', data);
      } catch (err) {
        /* window closed */
      }
    };
    return voiceNote.convert(String(payload.input || ''), emit);
  });

  handle('voicenote:cancel', (event, payload) => ({ ok: true, result: voiceNote.cancel(Number(payload.jobId)) }));
}

module.exports = { id: "voice-note", channels: CHANNELS, register };
