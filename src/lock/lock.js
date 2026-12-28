'use strict';

// Lock screen page.

const el = (id) => document.getElementById(id);

if (window.GBBrand) window.GBBrand.render(document);
let strings = {};
let retryUntil = 0;
let timer = null;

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

function applyLanguage(boot) {
  strings = boot.strings || {};
  const lang = boot.lang || 'en';
  document.documentElement.lang = lang;
  document.documentElement.dir = boot.dir || (lang === 'ar' ? 'rtl' : 'ltr');
  document.title = t('lock.windowTitle');
  // The mark stands alone now, so the lock screen says what it is in words
  // instead of printing the name under the mark.
  el('subtitle').textContent = t('lock.subtitle');
  el('unlock').textContent = t('lock.unlock');
  el('password').placeholder = t('lock.passwordPlaceholder');
  el('note').textContent = t('lock.notEncryption');
  el('reset').textContent = t('lock.resetPath', { file: boot.lockFile || 'lock.json' });
}

function showError(text) {
  const node = el('error');
  node.textContent = text || '';
  node.hidden = !text;
}

function startCountdown(ms) {
  retryUntil = Date.now() + Math.max(0, ms || 0);
  if (timer) clearInterval(timer);
  if (!ms) {
    el('unlock').disabled = false;
    return;
  }
  const tick = () => {
    const left = retryUntil - Date.now();
    if (left <= 0) {
      clearInterval(timer);
      timer = null;
      el('unlock').disabled = false;
      showError('');
      return;
    }
    el('unlock').disabled = true;
    showError(t('lock.tooMany', { seconds: Math.ceil(left / 1000) }));
  };
  tick();
  timer = setInterval(tick, 400);
}

async function submit(event) {
  if (event) event.preventDefault();
  if (Date.now() < retryUntil) return;
  const password = el('password').value;
  if (!password) return;
  const result = await window.gbLock.unlock(password);
  if (result && result.ok) {
    el('password').value = '';
    return;
  }
  el('password').value = '';
  el('password').focus();
  if (result && result.error === 'too-many') {
    startCountdown(result.retryInMs || 5000);
    return;
  }
  showError(t('lock.wrong'));
  if (result && result.retryInMs) startCountdown(result.retryInMs);
}

async function boot() {
  const info = await window.gbLock.boot();
  applyTheme(info && info.theme);
  applyLanguage(info || {});
  el('form').addEventListener('submit', submit);
  el('password').focus();
}

boot().catch((err) => {
  document.body.textContent = String((err && err.message) || err);
});
