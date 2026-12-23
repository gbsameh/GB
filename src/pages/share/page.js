'use strict';

// The share panel: the current page's address, an offline QR code for it, and
// the four actions that go with it. Nothing here talks to a network.

const el = (id) => document.getElementById(id);
let strings = {};

function t(key, vars) {
  const value = key.split('.').reduce((acc, part) => (acc == null ? acc : acc[part]), strings);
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

function status(text) {
  const node = el('status');
  node.textContent = text || '';
  node.hidden = !text;
}

// Draws the QR modules straight onto the canvas, one square per module plus the
// four-module quiet zone the standard asks for.
function drawQr(text) {
  const canvas = el('qr');
  const ctx = canvas.getContext('2d');
  const quiet = 4;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const result = window.GBQR.encode(text);
  if (result.error) {
    ctx.fillStyle = '#333333';
    ctx.font = '14px "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(t('share.qrTooLong'), canvas.width / 2, canvas.height / 2);
    el('qrNote').textContent = t('share.qrTooLongHint');
    return result;
  }
  const modules = result.size + quiet * 2;
  const scale = Math.floor(canvas.width / modules);
  const offset = Math.floor((canvas.width - modules * scale) / 2);
  ctx.fillStyle = '#000000';
  for (let y = 0; y < result.size; y += 1) {
    for (let x = 0; x < result.size; x += 1) {
      if (!result.matrix[y][x]) continue;
      ctx.fillRect(offset + (x + quiet) * scale, offset + (y + quiet) * scale, scale, scale);
    }
  }
  el('qrNote').textContent = t('share.qrHint');
  return result;
}

async function boot() {
  const info = await window.gbStore.call('store:boot');
  applyTheme(info && info.theme);
  strings = (info && info.strings) || {};
  const lang = (info && info.lang) || 'en';
  document.documentElement.lang = lang;
  document.documentElement.dir = (info && info.dir) || (lang === 'ar' ? 'rtl' : 'ltr');

  const params = new URLSearchParams(location.search);
  const given = params.get('url') || '';
  const link = given ? { url: given, title: params.get('title') || given } : await window.gbStore.call('share:link');
  const url = (link && link.url) || '';
  const title = (link && link.title) || url;
  document.title = t('share.title');
  el('title').textContent = title || t('share.title');
  el('url').textContent = url;
  el('copy').textContent = t('share.copy');
  el('open').textContent = t('share.openExternal');
  el('print').textContent = t('share.print');
  el('save').textContent = t('share.savePdf');
  el('note').textContent = t('share.pdfNote');

  if (url) drawQr(url);
  else el('qrNote').textContent = t('share.noUrl');

  el('copy').addEventListener('click', async () => {
    const result = await window.gbStore.call('share:copy');
    status(result && result.ok ? t('share.copied') : t('share.copyFailed'));
  });
  el('open').addEventListener('click', async () => {
    const result = await window.gbStore.call('share:open-external');
    if (!result || !result.ok) status(t('share.openFailed'));
  });
  el('print').addEventListener('click', async () => {
    const result = await window.gbStore.call('page:print');
    if (!result || !result.ok) status(t('share.printFailed'));
  });
  el('save').addEventListener('click', async () => {
    const result = await window.gbStore.call('page:save-pdf');
    if (result && result.ok) status(t('share.savedPdf', { path: result.path }));
    else if (result && result.error === 'canceled') status('');
    else status(t('share.saveFailed'));
  });
}

boot().catch((err) => {
  document.body.textContent = String((err && err.message) || err);
});
