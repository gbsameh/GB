'use strict';

// The audio mixer: the numbers it decides, and what it remembers per site.
// The window side (Chromium mute, the page volume) needs a real window and is
// covered by the launch and panel checks.

const path = require('path');

exports.run = function run(harness) {
  const dir = harness.tempDir('audio');
  const restore = harness.installElectronStub(dir);
  try {
    const settings = require(path.join(__dirname, '..', '..', '..', 'src', 'main', 'settings.js'));
    const audio = require(path.join(__dirname, '..', '..', '..', 'src', 'main', 'audio.js'));
    const results = [];
    const check = (name, ok, error) => results.push({ name, ok, error: error || '' });

    // defaults
    check('the mixer starts at full volume, unmuted', audio.master() === 1 && audio.normalize() === false, JSON.stringify({ master: audio.master(), normalize: audio.normalize() }));
    check('nothing is remembered for a fresh site', audio.remembered('example.com') === null, 'found a level');

    // the site key
    check('the site key drops www and the port', audio.siteKey('https://www.Example.com:8443/x') === 'example.com', audio.siteKey('https://www.Example.com:8443/x'));
    check('the site key is empty for a page with no host', audio.siteKey('gb://start/') === '', audio.siteKey('gb://start/'));

    // the gain
    check('a muted tab plays at zero', audio.gainFor({ volume: 1, muted: true }, 1) === 0, 'not zero');
    check('the gain is the tab level times the master', audio.gainFor({ volume: 0.5, muted: false }, 0.5) === 0.25, audio.gainFor({ volume: 0.5, muted: false }, 0.5));
    check('a level above one is clamped', audio.gainFor({ volume: 4, muted: false }, 1) === 1, audio.gainFor({ volume: 4, muted: false }, 1));
    check('a negative level is clamped to zero', audio.gainFor({ volume: -2, muted: false }, 1) === 0, audio.gainFor({ volume: -2, muted: false }, 1));
    check('clamp01 rounds to two places', audio.clamp01(0.456) === 0.46, String(audio.clamp01(0.456)));

    // per-site memory
    audio.remember('example.com', 0.4);
    check('a level is remembered for the site', audio.remembered('example.com') === 0.4, String(audio.remembered('example.com')));
    audio.remember('example.com', 0);
    check('a remembered zero means muted', audio.remembered('example.com') === 0, String(audio.remembered('example.com')));
    audio.forget('example.com');
    check('forgetting a site clears its level', audio.remembered('example.com') === null, 'still remembered');

    // the master is stored
    audio.setMaster(0.35);
    check('the master level is stored', audio.master() === 0.35, String(audio.master()));
    audio.setMaster(2);
    check('the master is clamped to one', audio.master() === 1, String(audio.master()));

    // the schema carries the mixer
    const stored = settings.all().audio;
    check('the settings file carries the mixer', stored && stored.master === 1 && stored.normalize === false && typeof stored.sites === 'object', JSON.stringify(stored));
    return results;
  } finally {
    restore();
  }
};
