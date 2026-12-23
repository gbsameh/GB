'use strict';

// Element hiding, taken from the same shipped lists the network blocker uses.
//
// The lists carry two kinds of rule. Network rules are handled in adblock.js.
// Cosmetic rules look like "##.ad-banner" (generic, applies everywhere) or
// "example.com##.promo" (only on that domain). GB turns those into one
// stylesheet per page and inserts it, so an ad container is hidden instead of
// being left as an empty box.
//
// Honest limits, and the UI says so: only plain CSS selectors are used.
// Procedural rules (:has-text, :xpath, :-abp-has), scriptlet rules (+js) and
// exception rules (#@#) are skipped, so a few elements the full lists would
// hide stay visible. Nothing is executed in the page: it is a stylesheet.

const fs = require('fs');
const path = require('path');

const FILTERS_DIR = path.join(__dirname, '..', '..', 'assets', 'filters');
const LIST_KEYS = ['ads', 'trackers'];

const PROTOCOLS = /^(https?|wss?):\/\//i;

let generic = '';
let byDomain = new Map();
let ruleCount = 0;
let built = false;

function usableSelector(selector) {
  const value = String(selector || '').trim();
  if (!value) return false;
  if (/[{}<>]/.test(value)) return false;
  // Procedural and scriptlet rules need an engine, not a stylesheet.
  if (/:has\(|:has-text\(|:xpath\(|:-abp-|:matches-|:style\(|:remove\(/.test(value)) return false;
  if (value.indexOf('+js(') !== -1) return false;
  return true;
}

function addDomainRule(domain, selector) {
  const key = domain.replace(/^~/, '').toLowerCase();
  if (!key) return;
  const current = byDomain.get(key);
  byDomain.set(key, current ? current + ',' + selector : selector);
  ruleCount += 1;
}

function build() {
  if (built) return { generic: generic, byDomain: byDomain, count: ruleCount };
  built = true;
  const genericRules = [];
  const lists = require('./filter-lists');
  for (const key of LIST_KEYS) {
    const source = lists.sourceFor(key);
    const file = source ? source.file : path.join(FILTERS_DIR, key + '.txt');
    let text = '';
    try {
      text = fs.readFileSync(file, 'utf8');
    } catch (err) {
      continue;
    }
    for (const rawLine of text.split('\n')) {
      const line = rawLine.trim();
      if (!line || line[0] === '!' || line[0] === '[') continue;
      if (line.indexOf('#@#') !== -1) continue; // exceptions: not applied
      const marker = line.indexOf('##');
      if (marker === -1) continue;
      const domainPart = line.slice(0, marker);
      const selector = line.slice(marker + 2).trim();
      if (!usableSelector(selector)) continue;
      if (!domainPart) {
        genericRules.push(selector);
        ruleCount += 1;
        continue;
      }
      for (const domain of domainPart.split(',')) {
        const value = domain.trim();
        if (!value) continue;
        if (value[0] === '~') continue; // "everywhere except" is not expressible in plain CSS
        if (!/^[a-z0-9.*_-]+$/i.test(value)) continue;
        addDomainRule(value, selector);
      }
    }
  }
  generic = genericRules.join(',');
  return { generic: generic, byDomain: byDomain, count: ruleCount };
}

// The stylesheet for one page: the generic rules plus every rule that names
// this host or one of its parent domains.
function stylesFor(url) {
  if (!PROTOCOLS.test(String(url || ''))) return '';
  build();
  let host = '';
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch (err) {
    return '';
  }
  if (!host) return '';
  const parts = host.split('.');
  const pieces = [];
  if (generic) pieces.push(generic);
  for (let i = 0; i < parts.length - 1; i += 1) {
    const domain = parts.slice(i).join('.');
    const rules = byDomain.get(domain);
    if (rules) pieces.push(rules);
  }
  if (!pieces.length) return '';
  const selectors = pieces.join(',');
  // One rule, hidden from the page's own stylesheet by importance.
  return selectors + '{display:none !important;}';
}

function reset() {
  built = false;
  generic = '';
  byDomain = new Map();
  ruleCount = 0;
}

function status() {
  build();
  return { generic: generic ? generic.split(',').length : 0, domains: byDomain.size, rules: ruleCount };
}

module.exports = { stylesFor, status, build, reset };
