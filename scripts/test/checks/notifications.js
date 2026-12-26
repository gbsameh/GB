'use strict';

// Notifications: the defaults, the per-site answers, and the two routes to the
// screen. The tab preload's patch is checked for the one rule that broke it
// before: nothing inside it may require a file.

const fs = require('fs');
const path = require('path');

exports.run = function run(harness) {
  const dir = harness.tempDir('notifications');
  const restore = harness.installElectronStub(dir);
  try {
    const electron = require('electron');
    const notifications = require(path.join(__dirname, '..', '..', '..', 'src', 'main', 'notifications.js'));
    const results = [];
    const check = (name, ok, error) => results.push({ name, ok, error: error || '' });

    const defaults = notifications.state();
    check('the OS route is the default', defaults.mode === 'windows', JSON.stringify(defaults));
    check('a default corner is set', defaults.corner === 'top-right', defaults.corner);
    check('a default width is set', defaults.width === 380, String(defaults.width));
    check('a default duration is set', defaults.seconds === 6, String(defaults.seconds));
    check('no site is remembered at first', Object.keys(defaults.sites).length === 0, JSON.stringify(defaults.sites));

    const clamped = notifications.set({ width: 9999, seconds: 1, sound: 'nonsense', mode: 'nonsense' });
    check('the width stays inside its range', clamped.width === 560, String(clamped.width));
    check('the duration stays inside its range', clamped.seconds === 3, String(clamped.seconds));
    check('an unknown sound is ignored', clamped.sound === 'chime', clamped.sound);
    check('an unknown route is ignored', clamped.mode === 'windows', clamped.mode);

    notifications.set({ mode: 'window', corner: 'bottom-left', width: 420, sound: 'pop', seconds: 8 });
    const tuned = notifications.state();
    check('the chosen route is stored', tuned.mode === 'window', tuned.mode);
    check('the chosen corner is stored', tuned.corner === 'bottom-left', tuned.corner);

    check('a page path collapses to its site', notifications.originKey('https://example.com/a/b?c=1') === 'https://example.com', notifications.originKey('https://example.com/a/b?c=1'));
    check('an unknown site is asked about', notifications.decisionFor('https://news.example') === 'ask', notifications.decisionFor('https://news.example'));
    check('an unknown site is not blocked outright', notifications.allowed('https://news.example') === true, 'blocked before asking');

    // The first request asks, and the answer is remembered.
    const asked = [];
    let answered = null;
    notifications.requestPermission('https://news.example/a', (allow) => {
      answered = allow;
    }, (channel, payload) => asked.push({ channel, payload }));
    check('the first request asks the user', asked.length === 1 && asked[0].channel === 'notify:ask', JSON.stringify(asked));
    check('the ask names the site', asked.length === 1 && asked[0].payload.host === 'news.example', JSON.stringify(asked));
    notifications.answer(asked[0].payload.id, true);
    check('allowing answers the request', answered === true, String(answered));
    check('allowing is remembered', notifications.decisionFor('https://news.example') === 'allow', 'not remembered');

    let secondAnswered = null;
    let secondAsked = 0;
    notifications.requestPermission('https://news.example/other', (allow) => {
      secondAnswered = allow;
    }, () => {
      secondAsked += 1;
    });
    check('an allowed site is not asked again', secondAsked === 0 && secondAnswered === true, 'asked ' + secondAsked);

    notifications.setSite('https://spam.example', 'deny');
    let deniedAnswer = null;
    let deniedAsked = 0;
    notifications.requestPermission('https://spam.example', (allow) => {
      deniedAnswer = allow;
    }, () => {
      deniedAsked += 1;
    });
    check('a blocked site stays blocked', deniedAnswer === false && deniedAsked === 0, 'asked ' + deniedAsked);
    check('a blocked site reads as blocked', notifications.allowed('https://spam.example') === false, 'reads as allowed');

    // The two routes.
    electron.Notification.created.length = 0;
    notifications.set({ mode: 'windows' });
    const native = notifications.show({ title: 'A', body: 'B' });
    check('the OS route hands the alert to the system', native.route === 'windows' && electron.Notification.created.length === 1, JSON.stringify(native));

    notifications.set({ mode: 'window', corner: 'top-left', width: 440, seconds: 9 });
    const own = notifications.show({ title: 'A', body: 'B', test: true });
    check('the GB route reports its own window', own.route === 'window' && own.corner === 'top-left', JSON.stringify(own));
    check('the GB route uses the chosen size and duration', own.width === 440 && own.seconds === 9, JSON.stringify(own));

    // The patch in the page must not require anything: a sandboxed tab preload
    // that reaches for one of its own files takes the whole preload down.
    const preload = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'src', 'preload', 'tab-preload.js'), 'utf8');
    const start = preload.indexOf('/* notifications:start */');
    const end = preload.indexOf('/* notifications:end */');
    const block = start >= 0 && end > start ? preload.slice(start, end) : '';
    check('the notification patch is in the tab preload', block.length > 0, 'block missing');
    check('the notification patch requires no file of its own', block.indexOf('require(') === -1, 'the block requires a file');
    check('the patch is switched by the chosen route', block.indexOf('__gbNotifyMode') >= 0, 'no mode switch');

    return results;
  } finally {
    restore();
  }
};
