'use strict';

// Video quality: the display presets and the rule for picking the best source.
// The page side needs a real window and is covered by the launch checks.

const path = require('path');

exports.run = function run(harness) {
  const dir = harness.tempDir('quality');
  const restore = harness.installElectronStub(dir);
  try {
    const settings = require(path.join(__dirname, '..', '..', '..', 'src', 'main', 'settings.js'));
    // The source rule lives inside the tab preload (a sandboxed preload cannot
    // load a file of its own), so the test pulls it out and runs it here.
    const fs = require('fs');
    const preload = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'src', 'preload', 'tab-preload.js'), 'utf8');
    const block = /\/\/ <gb-quality-rules>([\s\S]*?)\/\/ <\/gb-quality-rules>/.exec(preload);
    if (!block) throw new Error('the quality rules block is missing from tab-preload.js');
    const rules = new Function(block[1] + '\nreturn { scoreOf, bestSource };')();
    const quality = require(path.join(__dirname, '..', '..', '..', 'src', 'main', 'video-quality.js'));
    const results = [];
    const check = (name, ok, error) => results.push({ name, ok, error: error || '' });

    check('the enhancement starts off', quality.state().preset === 'off' && quality.state().filter === '', JSON.stringify(quality.state()));
    check('asking for the best stream starts on', quality.state().preferHighest === true, 'off');

    const vivid = quality.set({ preset: 'vivid' });
    check('a preset is stored and becomes a filter', vivid.preset === 'vivid' && /saturate/.test(vivid.filter), JSON.stringify(vivid));
    const bad = quality.set({ preset: 'nonsense' });
    check('an unknown preset falls back to off', bad.preset === 'off', bad.preset);

    check('the connection hint is offered when asking for the best', !!quality.connectionHint(), 'no hint');
    quality.set({ preferHighest: false });
    check('no hint when the user stops asking', quality.connectionHint() === null, 'still offered');
    quality.set({ preferHighest: true });
    settings.set('dataSaver', true);
    check('no hint while data saving is on', quality.connectionHint() === null, 'offered anyway');
    settings.set('dataSaver', false);

    // the source rule
    const two = [
      { src: 'https://cdn.example/a-360p.mp4' },
      { src: 'https://cdn.example/a-1080p.mp4' },
    ];
    check('the highest marked source wins', rules.bestSource(two) === 'https://cdn.example/a-1080p.mp4', String(rules.bestSource(two)));
    check('a single source is left alone', rules.bestSource([two[1]]) === null, 'picked one');
    check('a blob is left to the player', rules.bestSource([{ src: 'blob:https://x/1' }, { src: 'https://cdn/a-1080p.mp4' }]) === null, 'picked one');
    check('no marker means no choice', rules.bestSource([{ src: 'https://cdn/a.mp4' }, { src: 'https://cdn/b.mp4' }]) === null, 'picked one');
    check('4k beats 1080p', rules.bestSource([{ src: 'https://cdn/a-1080p.mp4' }, { src: 'https://cdn/a-4k.mp4' }]) === 'https://cdn/a-4k.mp4', 'wrong pick');
    check('a label counts as a marker', rules.bestSource([{ src: 'https://cdn/a.mp4', label: '720p' }, { src: 'https://cdn/b.mp4', label: '1440p' }]) === 'https://cdn/b.mp4', 'wrong pick');
    return results;
  } finally {
    restore();
  }
};
