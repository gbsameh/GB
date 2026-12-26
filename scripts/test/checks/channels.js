'use strict';

// The IPC contract, checked statically:
//   - one feature module per feature, each declaring the channels it registers
//   - every channel declared is registered, every channel registered is declared
//   - no channel is owned by two features
//   - every channel a preload reaches for belongs to a feature
// One check per feature, plus the cross-cutting rules.

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..', '..');
const FEATURES = path.join(ROOT, 'src', 'main', 'features');

function featureFiles() {
  return fs
    .readdirSync(FEATURES)
    .filter((f) => f.endsWith('.js') && f !== 'index.js' && f !== 'shared.js')
    .sort();
}

function parseFeature(file) {
  const source = fs.readFileSync(path.join(FEATURES, file), 'utf8');
  const block = /const CHANNELS = \[([\s\S]*?)\];/.exec(source);
  const declared = block ? (block[1].match(/'[^']+'/g) || []).map((s) => s.slice(1, -1)) : [];
  const registered = (source.match(/^\s*(?:handle|on)\('([^']+)'/gm) || []).map((line) => /'([^']+)'/.exec(line)[1]);
  const id = (/id: '([^']+)'/.exec(source) || [])[1] || file.replace(/\.js$/, '');
  return { file, id, declared, registered, source };
}

function preloadChannels() {
  const dir = path.join(ROOT, 'src', 'preload');
  const used = new Set();
  for (const file of fs.readdirSync(dir)) {
    const source = fs.readFileSync(path.join(dir, file), 'utf8');
    for (const match of source.matchAll(/(?:invoke|send)\('([a-zA-Z0-9:_-]+)'/g)) used.add(match[1]);
    for (const match of source.matchAll(/ipcRenderer\.(?:invoke|send)\('([a-zA-Z0-9:_-]+)'/g)) used.add(match[1]);
  }
  return used;
}

exports.run = function run(harness) {
  const results = [];
  const features = featureFiles().map(parseFeature);
  const owner = new Map();
  const duplicates = [];

  for (const feature of features) {
    const declared = new Set(feature.declared);
    const registered = new Set(feature.registered);
    const missing = [...registered].filter((c) => !declared.has(c));
    const unused = [...declared].filter((c) => !registered.has(c));
    for (const channel of feature.declared) {
      if (owner.has(channel)) duplicates.push(channel + ' (' + owner.get(channel) + ' + ' + feature.id + ')');
      else owner.set(channel, feature.id);
    }
    results.push({
      name: 'feature ' + feature.id,
      ok: missing.length === 0 && unused.length === 0 && feature.declared.length > 0,
      error:
        feature.declared.length === 0
          ? 'declares no channels'
          : (missing.length ? 'registers undeclared ' + missing.join(', ') + '; ' : '') +
            (unused.length ? 'declares unregistered ' + unused.join(', ') : ''),
    });
  }

  results.push({ name: 'no channel owned twice', ok: duplicates.length === 0, error: duplicates.join(', ') });

  const fromPreload = preloadChannels();
  const orphans = [...fromPreload].filter((c) => !owner.has(c));
  results.push({
    name: 'every preload channel has an owner (' + fromPreload.size + ' channels)',
    ok: orphans.length === 0,
    error: orphans.length ? 'unowned: ' + orphans.join(', ') : '',
  });

  // rule 4: no feature imports another feature
  const crossImports = [];
  for (const feature of features) {
    for (const match of feature.source.matchAll(/require\('\.\/([^']+)'\)/g)) {
      if (match[1] !== 'shared' && features.some((f) => f.id === match[1])) {
        crossImports.push(feature.id + ' -> ' + match[1]);
      }
    }
  }
  results.push({ name: 'no feature imports another feature', ok: crossImports.length === 0, error: crossImports.join(', ') });

  const index = fs.readFileSync(path.join(FEATURES, 'index.js'), 'utf8');
  const listed = [...index.matchAll(/require\('\.\/([^']+)'\)/g)].map((m) => m[1]);
  const unlisted = features.filter((f) => !listed.includes(f.id)).map((f) => f.id);
  results.push({ name: 'every feature module is registered in index.js', ok: unlisted.length === 0, error: unlisted.join(', ') });

  return results;
};
