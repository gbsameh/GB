'use strict';

// The assistant panel page. Every network call happens because the user pressed
// one of the buttons here; nothing runs on its own.

const el = (id) => document.getElementById(id);
const call = (name, payload) => window.gbAssistant[name](payload);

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

function applyLanguage(boot) {
  const lang = boot.lang || 'en';
  strings = boot.strings || {};
  document.documentElement.lang = lang;
  document.documentElement.dir = boot.dir || (lang === 'ar' ? 'rtl' : 'ltr');
  el('title').textContent = t('assistant.title');
  el('summarize').textContent = t('assistant.summarize');
  el('ask').textContent = t('assistant.ask');
  el('translate').textContent = t('assistant.translateSelection');
  el('open-settings').textContent = t('assistant.openSettings');
  el('question').placeholder = t('assistant.questionPlaceholder');
  el('note').textContent = t('assistant.privacyNote');
}

function busy(on, label) {
  for (const id of ['summarize', 'ask', 'translate']) el(id).disabled = on;
  if (on) {
    el('output').hidden = false;
    el('output-label').textContent = label || t('assistant.working');
    el('answer').textContent = '';
  }
}

function show(label, text, isError) {
  el('output').hidden = false;
  el('output-label').textContent = label;
  el('answer').textContent = text;
  el('answer').classList.toggle('error', !!isError);
}

function errorText(code) {
  if (code === 'no-key') return t('assistant.errors.noKey');
  if (code === 'no-text') return t('assistant.errors.noText');
  if (code === 'unavailable') return t('assistant.errors.unavailable');
  if (code === 'no-question') return t('assistant.errors.noQuestion');
  return t('assistant.errors.failed', { detail: code || '' });
}

async function refreshStatus() {
  const status = await call('status');
  const ready = !!(status && status.ok && status.assistant && status.assistant.configured);
  el('setup').hidden = ready;
  el('actions').hidden = !ready;
  if (!ready && status && status.assistant) {
    el('setup-text').textContent = status.assistant.hasKey
      ? t('assistant.setupModel')
      : status.assistant.encryptionAvailable
        ? t('assistant.setupKey')
        : t('assistant.setupNoEncryption');
  }
  return status;
}

async function summarize() {
  busy(true, t('assistant.summarizing'));
  const result = await call('summarize');
  busy(false);
  if (result && result.ok) show(t('assistant.summary'), result.text);
  else show(t('assistant.failed'), errorText(result && result.error), true);
}

async function ask() {
  const question = el('question').value.trim();
  if (!question) return;
  busy(true, t('assistant.thinking'));
  const result = await call('ask', question);
  busy(false);
  if (result && result.ok) show(question, result.text);
  else show(t('assistant.failed'), errorText(result && result.error), true);
}

async function translateSelection() {
  busy(true, t('assistant.translating'));
  const result = await call('translateSelection');
  busy(false);
  if (result && result.ok) show(t('assistant.translation'), result.text);
  else show(t('assistant.failed'), errorText(result && result.error), true);
}

async function boot() {
  const info = await call('boot');
  applyTheme(info && info.theme);
  applyLanguage(info || {});
  el('close').addEventListener('click', () => call('close'));
  el('open-settings').addEventListener('click', () => call('openSettings'));
  el('summarize').addEventListener('click', summarize);
  el('ask').addEventListener('click', ask);
  el('question').addEventListener('keydown', (event) => {
    if (event.key === 'Enter') ask();
  });
  el('translate').addEventListener('click', translateSelection);
  await refreshStatus();
}

boot().catch((err) => {
  document.body.textContent = String(err && err.message ? err.message : err);
});
