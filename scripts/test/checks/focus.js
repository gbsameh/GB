'use strict';

// Focus mode: a listed site is blocked only inside a scheduled window, the
// decision follows the clock, and the redirect keeps the original address.

const path = require('path');

exports.run = function run(harness) {
  const dir = harness.tempDir('focus');
  const restore = harness.installElectronStub(dir);
  try {
    const settings = require(path.join(__dirname, '..', '..', '..', 'src', 'main', 'settings.js'));
    const focus = require(path.join(__dirname, '..', '..', '..', 'src', 'main', 'focus.js'));
    const results = [];
    const check = (name, ok, error) => results.push({ name, ok, error: error || '' });

    check('nothing is blocked while the mode is off', focus.decide('https://youtube.com/watch', new Date()).blocked === false, 'blocked while off');

    settings.set('focus', { enabled: true, sites: ['youtube.com'], windows: ['1,2,3,4,5,6,0:00:00-23:59'] });
    const monday = new Date(2026, 11, 28, 12, 0, 0); // a Monday, midday
    const decision = focus.decide('https://www.youtube.com/watch?v=1', monday);
    check('a listed site is blocked inside the window', decision.blocked === true, JSON.stringify(decision));
    check('the block names the site', decision.site === 'youtube.com', String(decision.site));
    check('an unlisted site is never blocked', focus.decide('https://example.com', monday).blocked === false, 'example.com was blocked');
    check('a lookalike host is not blocked', focus.decide('https://notyoutube.com', monday).blocked === false, 'notyoutube.com was blocked');
    check('a subdomain of the site is blocked', focus.decide('https://m.youtube.com', monday).blocked === true, 'm.youtube.com was allowed');

    settings.set('focus', { enabled: true, sites: ['youtube.com'], windows: ['1:09:00-10:00'] });
    const mondayLate = new Date(2026, 11, 28, 22, 0, 0);
    check('outside the window the site is allowed', focus.decide('https://youtube.com', mondayLate).blocked === false, 'blocked outside the window');
    const mondayMorning = new Date(2026, 11, 28, 9, 30, 0);
    check('inside the window the site is blocked', focus.decide('https://youtube.com', mondayMorning).blocked === true, 'allowed inside the window');

    settings.set('focus', { enabled: true, sites: ['youtube.com'], windows: ['7:00:00-23:59'] });
    check('a window for another day does not apply', focus.decide('https://youtube.com', monday).blocked === false, 'applied on the wrong day');

    settings.set('focus', { enabled: true, sites: [], windows: [] });
    check('no sites means nothing is blocked', focus.decide('https://youtube.com', monday).blocked === false, 'blocked with no sites');
    return results;
  } finally {
    restore();
  }
};
