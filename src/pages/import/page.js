'use strict';

// Import from another browser: what was found, what to bring over, and exactly
// what came in. Nothing is read beyond the counts until the user presses the
// import button.

const el = (id) => document.getElementById(id);

const S = {
  strings: {},
  lang: 'ar',
  dir: 'rtl',
  browsers: [],
  selection: new Map(), // profileId -> { bookmarks, history }
  running: false,
  results: [],
};

function t(key, vars) {
  const value = key.split('.').reduce((acc, part) => (acc == null ? acc : acc[part]), S.strings);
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

function errorText(code) {
  const key = 'import.err.' + String(code || 'generic');
  const text = t(key);
  return text === key ? t('import.err.generic') : text;
}

function countLabel(value) {
  return Number(value).toLocaleString(S.lang === 'ar' ? 'ar-EG' : 'en-US');
}

function selectionFor(profileId) {
  if (!S.selection.has(profileId)) S.selection.set(profileId, { bookmarks: true, history: true });
  return S.selection.get(profileId);
}

function renderBrowsers() {
  const host = el('browsers');
  host.innerHTML = '';
  el('empty').hidden = S.browsers.length > 0;
  el('empty').textContent = t('import.empty');

  for (const browser of S.browsers) {
    const card = document.createElement('div');
    card.className = 'browser';

    const head = document.createElement('div');
    head.className = 'browser-head';
    const name = document.createElement('h2');
    name.textContent = browser.name;
    const where = document.createElement('span');
    where.textContent = t('import.profilesFound', { count: browser.profiles.length });
    head.appendChild(name);
    head.appendChild(where);
    card.appendChild(head);

    for (const profile of browser.profiles) {
      const row = document.createElement('div');
      row.className = 'profile';

      const label = document.createElement('div');
      label.className = 'profile-name';
      label.textContent = profile.name;
      const pathLine = document.createElement('small');
      pathLine.textContent = profile.path;
      label.appendChild(pathLine);
      row.appendChild(label);

      const choice = selectionFor(profile.id);
      for (const kind of ['bookmarks', 'history']) {
        const count = kind === 'bookmarks' ? profile.bookmarks : profile.history;
        const wrap = document.createElement('label');
        wrap.className = 'choice' + (count ? '' : ' disabled');
        const box = document.createElement('input');
        box.type = 'checkbox';
        box.checked = !!choice[kind] && count > 0;
        box.disabled = !count;
        box.addEventListener('change', () => {
          choice[kind] = box.checked;
          updateRunButton();
        });
        const text = document.createElement('span');
        text.textContent =
          kind === 'bookmarks'
            ? t('import.bookmarksCount', { count: countLabel(count) })
            : t('import.historyCount', { count: countLabel(count) });
        wrap.appendChild(box);
        wrap.appendChild(text);
        row.appendChild(wrap);
      }

      card.appendChild(row);
    }

    host.appendChild(card);
  }
  updateRunButton();
}

function selectedWork() {
  const jobs = [];
  for (const browser of S.browsers) {
    for (const profile of browser.profiles) {
      const choice = selectionFor(profile.id);
      const bookmarks = choice.bookmarks && profile.bookmarks > 0;
      const history = choice.history && profile.history > 0;
      if (bookmarks || history) {
        jobs.push({ profileId: profile.id, profileName: profile.name, browser: browser.name, bookmarks, history });
      }
    }
  }
  return jobs;
}

function updateRunButton() {
  const jobs = selectedWork();
  el('run').disabled = S.running || !jobs.length;
}

function renderResults() {
  const card = el('results');
  if (!S.results.length) {
    card.hidden = true;
    return;
  }
  card.hidden = false;
  el('results-title').textContent = t('import.resultsTitle');
  const body = el('results-body');
  body.innerHTML = '';
  for (const item of S.results) {
    const line = document.createElement('p');
    if (!item.ok) {
      line.textContent = item.label + ': ' + errorText(item.error);
      body.appendChild(line);
      continue;
    }
    const parts = [];
    if (item.bookmarks) {
      parts.push(
        t('import.resultBookmarks', {
          added: countLabel(item.bookmarks.added),
          skipped: countLabel(item.bookmarks.skipped),
        })
      );
      if (item.bookmarks.folders) {
        parts.push(t('import.resultFolders', { count: countLabel(item.bookmarks.folders) }));
      }
    }
    if (item.history) {
      parts.push(
        t('import.resultHistory', {
          added: countLabel(item.history.added),
          skipped: countLabel(item.history.skipped),
        })
      );
      if (item.history.error) parts.push(t('import.resultHistoryFailed'));
    }
    line.textContent = item.label + ': ' + parts.join(' · ');
    body.appendChild(line);
  }
}

async function scan() {
  el('progress').hidden = false;
  el('progress').textContent = t('import.scanning');
  const result = await window.gbStore.call('import:scan');
  el('progress').hidden = true;
  S.browsers = (result && result.browsers) || [];
  S.selection.clear();
  renderBrowsers();
}

async function runImport() {
  const jobs = selectedWork();
  if (!jobs.length || S.running) return;
  S.running = true;
  S.results = [];
  renderResults();
  el('run').disabled = true;
  el('progress').hidden = false;

  for (let index = 0; index < jobs.length; index += 1) {
    const job = jobs[index];
    el('progress').textContent = t('import.working', { index: index + 1, total: jobs.length, name: job.profileName });
    const result = await window.gbStore.call('import:run', {
      profileId: job.profileId,
      bookmarks: job.bookmarks,
      history: job.history,
    });
    S.results.push({
      label: job.browser + ' · ' + job.profileName,
      ok: !!(result && result.ok),
      error: result && result.error,
      bookmarks: result && result.bookmarks,
      history: result && result.history,
    });
    renderResults();
  }

  S.running = false;
  el('progress').hidden = true;
  renderResults();
  updateRunButton();
  // counts on screen are stale once something came in
  const rescanned = await window.gbStore.call('import:scan');
  S.browsers = (rescanned && rescanned.browsers) || [];
  renderBrowsers();
}

async function importPasswords() {
  const note = el('passwords-result');
  note.hidden = false;
  note.textContent = t('import.passwordsWorking');
  const result = await window.gbStore.call('import:passwords-csv');
  if (!result || result.error === 'canceled') {
    note.hidden = true;
    return;
  }
  if (!result.ok) {
    note.textContent =
      result.error === 'vault-unavailable' ? t('import.err.vaultUnavailable') : errorText(result.error);
    return;
  }
  note.textContent = t('import.passwordsResult', {
    added: countLabel(result.added || 0),
    updated: countLabel(result.updated || 0),
    skipped: countLabel((result.skipped || 0) + (result.failed || 0)),
  });
}

function wire() {
  el('rescan').addEventListener('click', () => scan());
  el('run').addEventListener('click', () => runImport());
  el('passwords-csv').addEventListener('click', () => importPasswords());
}

function renderStatic() {
  document.title = t('import.title');
  el('title').textContent = t('import.title');
  el('subtitle').textContent = t('import.subtitle');
  el('hint').textContent = t('import.hint');
  el('rescan').textContent = t('import.rescan');
  el('run').textContent = t('import.run');
  el('passwords-title').textContent = t('import.passwordsTitle');
  el('passwords-body').textContent = t('import.passwordsBody');
  el('passwords-csv').textContent = t('import.passwordsButton');
  el('footer').textContent = t('import.footer');

  const steps = el('passwords-steps');
  steps.innerHTML = '';
  for (const key of ['import.step1', 'import.step2', 'import.step3']) {
    const item = document.createElement('li');
    item.textContent = t(key);
    steps.appendChild(item);
  }
}

async function boot() {
  const info = await window.gbStore.call('store:boot');
  applyTheme(info && info.theme);
  S.strings = (info && info.strings) || {};
  S.lang = (info && info.lang) || 'ar';
  S.dir = (info && info.dir) || (S.lang === 'ar' ? 'rtl' : 'ltr');
  document.documentElement.lang = S.lang;
  document.documentElement.dir = S.dir;

  renderStatic();
  wire();
  await scan();
}

boot().catch((err) => {
  document.body.textContent = String((err && err.message) || err);
});
