'use strict';

// Media overlay: audio level, overlay page, download from overlay.

const { Menu } = require('electron');
const browserWindows = require('../browser-window');
const downloads = require('../downloads');
const i18n = require('../i18n');
const media = require('../media-sniffer');
const themes = require('../themes');
const tor = require('../tor');

// The channels this feature owns. The registry refuses to start if the code
// below registers anything else, or if another feature claims one of these.
const CHANNELS = [
  'overlay:theme',
  'overlay:menu',
  'overlay:best',
  'overlay:audio',
];

function register(ctx) {
  const { chooseSource, handle, on, startDownloadFor } = ctx;

  handle('overlay:theme', (event) => {
    if (!browserWindows.entryOfWebContents(event.sender)) return { ok: false };
    const theme = themes.payload();
    return { ok: true, tokens: theme.tokens, dark: theme.dark };
  });

  handle('overlay:menu', (event) => {
    const entry = browserWindows.entryOfWebContents(event.sender);
    if (!entry) return { ok: false };
    if (entry.tor) return { ok: false, code: 'TOR_DOWNLOAD_DISABLED' };
    const source = chooseSource(entry);
    const label = i18n.t('downloads.source') + ': ' + i18n.t(source.source === 'stream' ? 'downloads.sourceStream' : 'downloads.sourcePage');
    const template = [
      { label, enabled: false },
      { type: 'separator' },
      ...QUALITY_ITEMS.map((item) => ({
        label: i18n.t(item.key),
        click: () => startDownloadFor(entry, item.quality),
      })),
    ];
    Menu.buildFromTemplate(template).popup({ window: entry.win });
    return { ok: true, source: source.source };
  });

  handle('overlay:best', (event) => {
    const entry = browserWindows.entryOfWebContents(event.sender);
    if (!entry) return { ok: false };
    return startDownloadFor(entry, 'best');
  });

  on('overlay:audio', (event, payload) => {
    try {
      const entry = browserWindows.entryOfWebContents(event.sender);
      if (!entry || !payload || typeof payload.src !== 'string') return;
      if (!/^https?:/i.test(payload.src)) return;
      media.recordManual(event.sender.id, payload.src, 'audio');
    } catch (err) {
      /* ignore */
    }
  });
}

module.exports = { id: "overlay", channels: CHANNELS, register };
