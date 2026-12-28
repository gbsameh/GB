'use strict';

// The loading mark: it must always be able to go away.
//
// The mark is drawn by the page (tab-preload.js) from phases the tab sends
// (tabs.js). A page can finish with a subresource still hanging - a long poll,
// an image that never answers - and then the page's own load event never fires.
// The tab's did-stop-loading does fire, so the end signal has to come from
// there and the page has to honour it. This check holds that contract.

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..', '..');

function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

// The body of one `wc.on('<event>', ...)` handler, brace-matched.
function handler(source, event) {
  const at = source.indexOf("wc.on('" + event + "'");
  if (at === -1) return null;
  const open = source.indexOf('{', source.indexOf('(', at));
  let depth = 0;
  for (let i = open; i < source.length; i += 1) {
    if (source[i] === '{') depth += 1;
    else if (source[i] === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(open, i + 1);
    }
  }
  return null;
}

exports.run = function run(harness) {
  const results = [];
  const check = (name, ok, error) => results.push({ name, ok, error: error || '' });

  const tabs = read(path.join('src', 'main', 'tabs.js'));
  const preload = read(path.join('src', 'preload', 'tab-preload.js'));

  const stop = handler(tabs, 'did-stop-loading');
  const finish = handler(tabs, 'did-finish-load');
  check('the tab listens for did-stop-loading', !!stop, 'missing');
  check('the tab listens for did-finish-load', !!finish, 'missing');
  check('did-stop-loading ends the loading mark', stop ? /tell\('done'\)/.test(stop) : false, stop ? 'no done' : 'missing');
  check('did-finish-load ends the loading mark', finish ? /tell\('done'\)/.test(finish) : false, finish ? 'no done' : 'missing');
  check('a failure still ends it', /did-fail-load/.test(tabs) && /'failed'/.test(tabs), 'no failed phase');

  // The page has to treat 'done' as the end, not only 'failed'.
  const setPhase = preload.slice(preload.indexOf('function setLoadPhase'), preload.indexOf('function setLoadPhase') + 700);
  check('the page has a phase handler', setPhase.length > 0, 'missing');
  check('the page drops the mark on done', /phase === 'done'/.test(setPhase), setPhase.slice(0, 120));
  check('the page drops the mark on failed', /phase === 'failed'/.test(setPhase), setPhase.slice(0, 120));

  // Anchoring: the overlay is the viewport, not the document or a container.
  const css = preload.slice(preload.indexOf('const LOAD_CSS'), preload.indexOf('const LOAD_SVG'));
  check('the overlay is fixed', /#gb-load\s*\{[^}]*position:\s*fixed/.test(css), 'not fixed');
  check('the overlay is the viewport wide', /width:\s*100vw/.test(css), 'no 100vw');
  check('the overlay is the viewport tall', /height:\s*100vh/.test(css), 'no 100vh');
  check('the overlay is centred', /place-items:\s*center/.test(css), 'not centred');

  return results;
};
