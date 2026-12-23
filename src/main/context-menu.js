'use strict';

// Right-click menus for pages and for the chrome (address bar and toolbar).
//
// Every menu is built fresh from what the click actually landed on. A section
// is added only when it has at least one entry that will do something, so the
// list never shows a greyed-out row or an empty separator. That is why the
// template is assembled by hand instead of from one fixed list.

const { Menu, dialog, clipboard, shell, app } = require('electron');
const path = require('path');

const config = require('./config');
const i18n = require('./i18n');
const downloads = require('./downloads');
const readLater = require('./read-later');
const settingsWindow = require('./settings-window');

function t(key, vars) {
  return i18n.t('contextMenu.' + key, vars);
}

// A template builder that never leaves a separator at either end and never
// emits two separators in a row.
function sections() {
  const items = [];
  return {
    items,
    add(label, click, extra) {
      if (!label) return;
      items.push(Object.assign({ label, click }, extra || {}));
    },
    separator() {
      if (!items.length) return;
      if (items[items.length - 1].type === 'separator') return;
      items.push({ type: 'separator' });
    },
    finish() {
      while (items.length && items[items.length - 1].type === 'separator') items.pop();
      return items;
    },
    get length() {
      return items.length;
    },
  };
}

function fileNameFor(url, fallback) {
  try {
    const parsed = new URL(url);
    const name = decodeURIComponent(path.basename(parsed.pathname || ''));
    if (name && name !== '/') return name;
    return fallback || 'download';
  } catch (err) {
    return fallback || 'download';
  }
}

function isDownloadable(url) {
  return /^https?:/i.test(String(url || ''));
}

// A save dialog first, then the download: the path the user picked is handed
// to the session, so the file lands exactly there and still shows up in the
// downloads list like every other download.
async function saveUrlAs(entry, webContents, url, title) {
  if (!entry || !webContents || webContents.isDestroyed() || !isDownloadable(url)) return { ok: false };
  const suggested = fileNameFor(url);
  let result;
  try {
    result = await dialog.showSaveDialog(entry.win, {
      title,
      defaultPath: path.join(app.getPath('downloads'), suggested),
    });
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
  if (!result || result.canceled || !result.filePath) return { ok: false, error: 'canceled' };
  downloads.queueSave(url, result.filePath);
  try {
    webContents.downloadURL(url);
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
  return { ok: true, path: result.filePath };
}

function savePageAsPdf(entry, tab) {
  const webContents = tab && tab.webContents;
  if (!webContents || webContents.isDestroyed()) return;
  const name = (tab.title || 'page').replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 80) || 'page';
  dialog
    .showSaveDialog(entry.win, {
      title: i18n.t('share.savePdf'),
      defaultPath: path.join(app.getPath('downloads'), name + '.pdf'),
      filters: [{ name: 'PDF', extensions: ['pdf'] }],
    })
    .then((result) => {
      if (!result || result.canceled || !result.filePath) return null;
      return webContents.printToPDF({ printBackground: true, preferCSSPageSize: true }).then((data) => {
        require('fs').writeFileSync(result.filePath, data);
        return result.filePath;
      });
    })
    .catch((err) => {
      console.error('[context-menu] save as PDF failed', err && err.message);
    });
}

// The clipboard edit block. `flags` is Chromium's own view of what the field
// can do right now, which is exactly the "hide what would do nothing" rule.
function addEditSection(builder, webContents, flags) {
  const f = flags || {};
  const usable = !!webContents && !webContents.isDestroyed();
  if (!usable) return;
  const rows = [];
  const row = (label, click) => rows.push({ label, click });
  const breakRow = () => {
    if (rows.length && rows[rows.length - 1] !== null) rows.push(null);
  };
  if (f.canUndo) row(t('edit.undo'), () => webContents.undo());
  if (f.canRedo) row(t('edit.redo'), () => webContents.redo());
  breakRow();
  if (f.canCut) row(t('edit.cut'), () => webContents.cut());
  if (f.canCopy) row(t('edit.copy'), () => webContents.copy());
  if (f.canPaste) {
    row(t('edit.paste'), () => webContents.paste());
    row(t('edit.pastePlain'), () => webContents.pasteAndMatchStyle());
  }
  if (f.canDelete) row(t('edit.delete'), () => webContents.delete());
  breakRow();
  if (f.canSelectAll) row(t('edit.selectAll'), () => webContents.selectAll());
  if (!rows.length) return;
  while (rows.length && rows[rows.length - 1] === null) rows.pop();
  for (const item of rows) {
    if (item === null) builder.separator();
    else builder.add(item.label, item.click);
  }
}

function buildPageMenu(entry, tab, params) {
  const p = params || {};
  const webContents = tab && tab.webContents;
  const alive = !!webContents && !webContents.isDestroyed();
  const b = sections();
  const selection = String(p.selectionText || '').trim();
  const link = String(p.linkURL || '');
  const image = p.mediaType === 'image' ? String(p.srcURL || '') : '';
  const tabs = entry.tabs;

  if (p.isEditable) {
    addEditSection(b, webContents, p.editFlags);
    b.separator();
  }

  if (selection) {
    if (!p.isEditable && alive) b.add(t('selection.copy'), () => webContents.copy());
    b.add(t('selection.search'), () => {
      tabs.create({ url: config.SEARCH_URL + encodeURIComponent(selection), activate: true });
    });
    b.add(t('selection.translate'), () => {
      if (!alive) return;
      const translate = require('./translate');
      const target = translate.targetLang();
      webContents.send('selection:translate', {
        text: selection.slice(0, 1200),
        target,
        dir: target === 'ar' ? 'rtl' : 'ltr',
        labels: {
          title: i18n.t('contextMenu.translateTitle', { lang: target }),
          copy: i18n.t('contextMenu.translateCopy'),
          close: i18n.t('contextMenu.translateClose'),
          loading: i18n.t('contextMenu.translateLoading'),
          failed: i18n.t('translate.unavailable'),
        },
      });
    });
    // Read aloud only exists where the machine has voices to speak with; on a
    // machine without any, the entry is not shown at all.
    if (tab && tab.speechVoices > 0) {
      const speaking = !!tab.speaking;
      b.add(speaking ? t('selection.stopReading') : t('selection.readAloud'), () => {
        if (!alive) return;
        if (tab.speaking) {
          webContents.send('speech:stop');
          return;
        }
        webContents.send('speech:speak', {
          text: selection.slice(0, 6000),
          lang: i18n.current() === 'ar' ? 'ar' : 'en',
        });
      });
    }
    b.separator();
  }

  if (link && /^(https?|mailto):/i.test(link)) {
    b.add(t('link.openTab'), () => tabs.create({ url: link, activate: false }));
    b.add(t('link.openWindow'), () => {
      require('./browser-window').createBrowserWindow({ url: link });
    });
    b.add(t('link.openPrivate'), () => {
      require('./browser-window').createBrowserWindow({ url: link, incognito: true });
    });
    b.separator();
    b.add(t('link.copy'), () => clipboard.writeText(link));
    if (isDownloadable(link)) {
      b.add(t('link.save'), () => {
        saveUrlAs(entry, webContents, link, t('link.save')).catch(() => {});
      });
    }
    b.separator();
  }

  if (image) {
    b.add(t('image.openTab'), () => tabs.create({ url: image, activate: false }));
    if (isDownloadable(image)) {
      b.add(t('image.save'), () => {
        saveUrlAs(entry, webContents, image, t('image.save')).catch(() => {});
      });
    }
    if (alive) {
      b.add(t('image.copy'), () => {
        try {
          webContents.copyImageAt(Math.round(p.x || 0), Math.round(p.y || 0));
        } catch (err) {
          /* nothing to copy at that point */
        }
      });
    }
    b.add(t('image.copyAddress'), () => clipboard.writeText(image));
    b.separator();
  }

  // The page block: always something here, so the menu is never empty.
  if (alive) {
    const canBack = (() => {
      try {
        return webContents.navigationHistory.canGoBack();
      } catch (err) {
        return false;
      }
    })();
    const canForward = (() => {
      try {
        return webContents.navigationHistory.canGoForward();
      } catch (err) {
        return false;
      }
    })();
    if (canBack) b.add(t('page.back'), () => webContents.navigationHistory.goBack());
    if (canForward) b.add(t('page.forward'), () => webContents.navigationHistory.goForward());
    b.add(t('page.reload'), () => webContents.reload());
    b.separator();
    b.add(t('page.translate'), () => webContents.send('translate:command', { action: 'translate' }));
    b.add(t('page.readLater'), () => {
      readLater.save(entry, tab).catch(() => {});
    });
    if (/^https?:/i.test(tab.url || '')) {
      b.add(t('page.viewSource'), () => tabs.create({ url: 'view-source:' + tab.url, activate: true }));
    }
    b.separator();
    b.add(t('page.print'), () => webContents.print({}, () => {}));
    b.add(t('page.savePdf'), () => savePageAsPdf(entry, tab));
    b.separator();
    b.add(t('page.settings'), () => settingsWindow.open(entry));
  }

  b.separator();
  b.add(t('tab.close'), () => tabs.close(tab.id));
  b.add(t('tab.duplicate'), () => tabs.create({ url: tab.url, activate: true }));
  if (tab.url) b.add(t('tab.copyUrl'), () => clipboard.writeText(tab.url));

  return b.finish();
}

function buildChromeMenu(entry, params) {
  const p = params || {};
  const webContents = entry && entry.win && entry.win.webContents;
  const b = sections();
  const alive = !!webContents && !webContents.isDestroyed();
  if (!alive) return [];

  if (p.isEditable) {
    addEditSection(b, webContents, p.editFlags);
  }
  const selection = String(p.selectionText || '').trim();
  if (selection && !p.isEditable) {
    b.separator();
    b.add(t('selection.copy'), () => webContents.copy());
    b.add(t('selection.search'), () => {
      entry.tabs.create({ url: config.SEARCH_URL + encodeURIComponent(selection), activate: true });
    });
  }
  return b.finish();
}

function popup(entry, items, point) {
  if (!entry || !entry.win || entry.win.isDestroyed()) return { ok: false };
  if (!items || !items.length) return { ok: false, reason: 'empty' };
  const menu = Menu.buildFromTemplate(items);
  const options = { window: entry.win };
  if (point && Number.isFinite(point.x) && Number.isFinite(point.y)) {
    options.x = Math.max(0, Math.round(point.x));
    options.y = Math.max(0, Math.round(point.y));
  }
  menu.popup(options);
  return { ok: true, count: items.length };
}

// Called from the tab's context-menu event. The point is in the tab view's own
// coordinates, so the chrome height is added to land it under the cursor.
function showForPage(entry, tab, params) {
  const p = params || {};
  const chromeHeight = entry.tabs.videoFullscreen ? 0 : entry.tabs.chromeHeight || 0;
  const items = buildPageMenu(entry, tab, p);
  return popup(entry, items, { x: p.x || 0, y: (p.y || 0) + chromeHeight });
}

function showForChrome(entry, params) {
  const p = params || {};
  const items = buildChromeMenu(entry, p);
  return popup(entry, items, { x: p.x || 0, y: p.y || 0 });
}

module.exports = { showForPage, showForChrome, buildPageMenu, buildChromeMenu, saveUrlAs, savePageAsPdf };
