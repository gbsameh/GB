'use strict';

// The mark's assembly: the dash pattern has to paint each path as one piece.
//
// Both paths in brand.js declare pathLength="120", so a stroke-dasharray of
// 120 draws the whole path once. Anything shorter repeats along the path: a
// dasharray of 30 on the bar paints two blocks with a gap between them and the
// offset animation slides the pair instead of drawing the bar in. This check
// exists because the suite passed while that was shipping.

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..', '..');

function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

function rules(css) {
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const out = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m = re.exec(clean);
  while (m) {
    out.push({ selectors: m[1].split(',').map((s) => s.trim()), body: m[2] });
    m = re.exec(clean);
  }
  return out;
}

function value(body, prop) {
  const m = new RegExp('(?:^|;)\\s*' + prop + '\\s*:\\s*([^;]+)').exec(body);
  return m ? m[1].trim() : null;
}

function ruleFor(list, selectorPart, statePart, needsAnimation) {
  return list.find(
    (r) =>
      r.selectors.some((s) => s.indexOf(statePart) !== -1 && s.indexOf(selectorPart) !== -1) &&
      (!needsAnimation || /(?:^|;)\s*animation\s*:/.test(r.body)),
  );
}

exports.run = function run(harness) {
  const results = [];
  const check = (name, ok, error) => results.push({ name, ok, error: error || '' });

  const brand = read(path.join('src', 'renderer', 'brand.js'));
  const css = rules(read(path.join('src', 'start', 'start.css')));

  // The declared path length is the contract both sides rely on.
  const lengths = (brand.match(/pathLength="(\d+)"/g) || []).map((s) => Number(s.replace(/\D/g, '')));
  check('both paths declare a path length', lengths.length === 2, JSON.stringify(lengths));
  check('the two paths declare the same length', lengths[0] === lengths[1], JSON.stringify(lengths));
  const pathLength = lengths[0];

  const bar = ruleFor(css, 'gb-bar', '.brand.assembling');
  const ring = ruleFor(css, 'gb-ring', '.brand.assembling');
  check('the assembling bar has a rule', !!bar, 'missing');
  check('the assembling ring has a rule', !!ring, 'missing');

  const barDash = bar ? Number(String(value(bar.body, 'stroke-dasharray')).split(/\s+/)[0]) : NaN;
  const ringDash = ring ? Number(String(value(ring.body, 'stroke-dasharray')).split(/\s+/)[0]) : NaN;

  const segments = (dash) => (Number.isFinite(dash) && dash > 0 ? Math.ceil(pathLength / dash) : NaN);
  check('the bar paints as one continuous piece', segments(barDash) === 1, 'dash ' + barDash + ' gives ' + segments(barDash) + ' pieces over ' + pathLength);
  check('the ring paints as one continuous piece', segments(ringDash) === 1, 'dash ' + ringDash + ' gives ' + segments(ringDash) + ' pieces over ' + pathLength);
  check('the bar dash is the whole path', barDash === pathLength, String(barDash));
  check('the ring dash is the whole path', ringDash === pathLength, String(ringDash));

  const barOffset = bar ? Number(value(bar.body, 'stroke-dashoffset')) : NaN;
  const ringOffset = ring ? Number(value(ring.body, 'stroke-dashoffset')) : NaN;
  check('the bar starts fully hidden', barOffset === pathLength, String(barOffset));
  check('the ring starts fully hidden', ringOffset === pathLength, String(ringOffset));

  // The timing the parent set: bar 240 ms, landing after the 800 ms ring.
  const barAnim = ruleFor(css, 'gb-bar', '.brand.assembling', true);
  const ringAnim = ruleFor(css, 'gb-ring', '.brand.assembling', true);
  const barRule = barAnim ? String(value(barAnim.body, 'animation')) : null;
  const ringRule = ringAnim ? String(value(ringAnim.body, 'animation')) : null;
  check('the bar keeps its 240 ms', /\b240ms\b/.test(barRule || ''), String(barRule));
  check('the bar lands after the ring', /\b800ms\b/.test(barRule || ''), String(barRule));
  check('the ring keeps its 800 ms', /\b800ms\b/.test(ringRule || '') && !/\b240ms\b/.test(ringRule || ''), String(ringRule));

  // At rest nothing may keep a dash pattern, or the drawn mark stays broken
  // when the depth image is absent.
  const settled = css.find((r) => r.selectors.some((s) => s.indexOf('.brand:not(.assembling)') !== -1 && s.indexOf('gb-bar') !== -1));
  check('there is a settled rule for the mark', !!settled, 'missing');
  check('the settled bar has no dash', settled ? value(settled.body, 'stroke-dasharray') === 'none' : false, settled ? String(value(settled.body, 'stroke-dasharray')) : 'missing');
  const settledRing = css.find((r) => r.selectors.some((s) => s.indexOf('.brand:not(.assembling)') !== -1 && s.indexOf('gb-ring') !== -1));
  check('the settled ring has no dash', settledRing ? value(settledRing.body, 'stroke-dasharray') === 'none' : false, settledRing ? String(value(settledRing.body, 'stroke-dasharray')) : 'missing');

  return results;
};
