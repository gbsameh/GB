'use strict';

// The page a blocked site lands on. It says which site, why, and until when,
// and it can turn focus mode off in one click: a blocker the user cannot switch
// off is a trap, not a feature.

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

function clock(minutes) {
  const value = Number(minutes);
  if (!Number.isFinite(value)) return '';
  const hours = Math.floor(value / 60) % 24;
  const mins = value % 60;
  return (hours < 10 ? '0' + hours : hours) + ':' + (mins < 10 ? '0' + mins : mins);
}

async function boot() {
  const info = await window.gbStore.call('store:boot');
  applyTheme(info && info.theme);
  strings = (info && info.strings) || {};
  const lang = (info && info.lang) || 'en';
  document.documentElement.lang = lang;
  document.documentElement.dir = (info && info.dir) || (lang === 'ar' ? 'rtl' : 'ltr');

  const params = new URLSearchParams(location.search);
  const site = params.get('site') || '';
  const until = params.get('until') || '';
  const url = params.get('url') || '';

  document.title = t('focus.blockedTitle');
  el('title').textContent = t('focus.blockedTitle');
  el('body').textContent = t('focus.blockedBody', { site: site || url });
  el('until').textContent = until ? t('focus.until', { time: clock(until) }) : '';
  el('url').textContent = url;
  el('off').textContent = t('focus.turnOff');
  el('note').textContent = t('focus.note');

  el('off').addEventListener('click', async () => {
    const result = await window.gbStore.call('focus:enable', { enabled: false });
    if (result && result.ok) {
      el('status').hidden = false;
      el('status').textContent = t('focus.turnedOff');
      if (url) window.location.href = url;
    }
  });
}

boot().catch((err) => {
  document.body.textContent = String((err && err.message) || err);
});
