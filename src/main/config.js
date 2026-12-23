'use strict';

// Central place for the things you may want to change by hand.
module.exports = {
  // The name shown in the window title and the About dialog.
  // To rename the app: change this, "productName" in package.json,
  // and app.name in src/locales/ar.json + en.json.
  APP_NAME: 'GB',
  APP_NAME_AR: 'GB',
  APP_ID: 'com.gb.browser',
  VERSION: '1.6.0',

  // Where a new tab starts. Local page, no network needed.
  HOME_URL: 'gb://start/',

  // Search engine used when the address bar text is not a URL.
  SEARCH_URL: 'https://duckduckgo.com/?q=',

  // Height of the chrome (tab strip + toolbar) before the renderer reports
  // its real height. Only used for the very first paint.
  DEFAULT_CHROME_HEIGHT: 96,

  // Filter lists bundled inside assets/filters. Order does not matter.
  FILTER_LISTS: ['easylist.txt', 'easyprivacy.txt'],
};
