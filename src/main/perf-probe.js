'use strict';

// A measurement probe for the performance claims.
//
// Two numbers per run:
//   page load    - from the moment GB starts a navigation to the moment the
//                  page reports did-finish-load, plus the page's own
//                  navigation timing (DOMContentLoaded and load).
//   tab switch   - from the moment the tab is activated to the first frame the
//                  newly shown page actually paints (requestAnimationFrame in
//                  that page), which is what a person sees.
//
// The same probe is used for the before and after builds, so the numbers are
// comparable. Nothing here ships to the user: it only runs from the debug hook.

function once(emitter, event) {
  return new Promise((resolve) => emitter.once(event, (...args) => resolve(args)));
}

function median(values) {
  const clean = values.filter((value) => typeof value === 'number' && Number.isFinite(value)).sort((a, b) => a - b);
  if (!clean.length) return null;
  const middle = Math.floor(clean.length / 2);
  return clean.length % 2 ? clean[middle] : (clean[middle - 1] + clean[middle]) / 2;
}

async function measureLoads(tabs, tab, url, iterations) {
  const rows = [];
  for (let i = 0; i < iterations; i += 1) {
    const started = Date.now();
    const finished = once(tab.webContents, 'did-finish-load');
    tabs.load(tab, url);
    await finished;
    const total = Date.now() - started;
    let nav = null;
    try {
      nav = await tab.webContents.executeJavaScript(
        "(function(){var n=performance.getEntriesByType('navigation')[0];return n?{dcl:Math.round(n.domContentLoadedEventEnd),load:Math.round(n.loadEventEnd)}:null;})()",
        true
      );
    } catch (err) {
      nav = null;
    }
    rows.push({ total: total, dcl: nav && nav.dcl, load: nav && nav.load });
  }
  return rows;
}

async function measureSwitches(tabs, iterations) {
  const first = tabs.active();
  const second = tabs.create({ url: 'gb://start/', activate: false });
  if (!second) return [];
  await new Promise((resolve) => setTimeout(resolve, 1500));
  const frame = (tab) =>
    tab.webContents
      .executeJavaScript('new Promise(function(r){ requestAnimationFrame(function(){ r(1); }); })', true)
      .catch(() => null);
  const rows = [];
  let target = second;
  for (let i = 0; i < iterations; i += 1) {
    const started = Date.now();
    tabs.activate(target.id);
    await frame(target);
    rows.push(Date.now() - started);
    target = target === second ? first : second;
  }
  tabs.close(second.id);
  return rows;
}

async function run(entry, options) {
  const tabs = entry.tabs;
  const url = (options && options.url) || 'gb://start/';
  const iterations = (options && options.iterations) || 5;
  const tab = tabs.active();
  if (!tab) return { ok: false, error: 'no-tab' };
  const loads = await measureLoads(tabs, tab, url, iterations);
  const switches = await measureSwitches(tabs, (options && options.switches) || 8);
  return {
    ok: true,
    url: url,
    loads: loads,
    loadMedian: median(loads.map((row) => row.total)),
    dclMedian: median(loads.map((row) => row.dcl)),
    navLoadMedian: median(loads.map((row) => row.load)),
    switchMedian: median(switches),
    switches: switches,
  };
}

module.exports = { run, median };
