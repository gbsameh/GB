'use strict';

// Nothing remembered: the rules for what GB keeps between visits.
//
// The floor the user asked for is no browsing history and no stored search text.
// Everything else here is a decision with a reason, and every reason is written
// down in the panel so he can see it and change it.
//
// Kept by default, because something he asked for depends on it:
//   - cookies and site storage: he uses sites as apps, and a login has to survive
//     a restart
//   - the HTTP and code caches: they are what makes a second visit fast
//   - the tab list for an update restart: it is his own tabs coming back
// Not kept by default:
//   - browsing history
//   - the download list after the session ends
//   - the address bar stores no typed text at all, and offers no completions

const settings = require('./settings');

const DEFAULTS = {
  keepHistory: false,
  keepDownloads: false,
  keepCaches: true,
};

function state() {
  const stored = settings.get('privacy') || {};
  return {
    keepHistory: stored.keepHistory === true,
    keepDownloads: stored.keepDownloads === true,
    keepCaches: stored.keepCaches !== false,
  };
}

function allowsHistory() {
  return state().keepHistory;
}

function allowsDownloads() {
  return state().keepDownloads;
}

function keepsCaches() {
  return state().keepCaches;
}

function set(patch) {
  const current = state();
  const next = {
    keepHistory: patch && patch.keepHistory !== undefined ? patch.keepHistory === true : current.keepHistory,
    keepDownloads: patch && patch.keepDownloads !== undefined ? patch.keepDownloads === true : current.keepDownloads,
    keepCaches: patch && patch.keepCaches !== undefined ? patch.keepCaches === true : current.keepCaches,
  };
  settings.set('privacy', next);
  clearWhatWasKept(next);
  return state();
}

// What the panel lists: every place a trace could live, whether it is kept, and
// the reason in one line. The reasons are translation keys, not prose, so both
// languages say the same thing.
function kept() {
  const current = state();
  return [
    { id: 'history', kept: current.keepHistory, label: 'privacy.itemHistory', why: 'privacy.whyHistory' },
    { id: 'downloads', kept: current.keepDownloads, label: 'privacy.itemDownloads', why: 'privacy.whyDownloads' },
    { id: 'search', kept: false, label: 'privacy.itemSearch', why: 'privacy.whySearch' },
    { id: 'cookies', kept: true, label: 'privacy.itemCookies', why: 'privacy.whyCookies' },
    { id: 'caches', kept: current.keepCaches, label: 'privacy.itemCaches', why: 'privacy.whyCaches' },
    { id: 'tabs', kept: true, label: 'privacy.itemTabs', why: 'privacy.whyTabs' },
    { id: 'forms', kept: false, label: 'privacy.itemForms', why: 'privacy.whyForms' },
  ];
}

// An off switch that leaves yesterday's visits behind would be a lie, so turning
// a switch off clears what it was keeping. Required lazily: the store asks this
// module whether history is allowed, so a top-level require would be a cycle.
function clearWhatWasKept(next) {
  if (!next.keepHistory) {
    try {
      require('./store').historyClear();
    } catch (err) {
      /* nothing recorded yet */
    }
  }
  if (!next.keepDownloads) {
    try {
      settings.set('downloads.history', []);
    } catch (err) {
      /* no settings file yet */
    }
  }
}

module.exports = { DEFAULTS, state, set, allowsHistory, allowsDownloads, keepsCaches, kept };
