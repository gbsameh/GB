'use strict';

// The optional page dimming layer.
//
// A web page paints its own background, so there is no such thing as a
// transparent page. What GB can honestly offer is a dimming layer over the
// page: one inserted CSS rule per tab, removed again when the setting goes back
// to zero. It never touches the DOM and never blocks a click.

const transparency = require('./transparency');

const inserted = new WeakMap();

function keysFor(tabs) {
  let map = inserted.get(tabs);
  if (!map) {
    map = new Map();
    inserted.set(tabs, map);
  }
  return map;
}

module.exports = function attachPageDim(TabManager) {
  const proto = TabManager.prototype;

  proto.applyPageDim = function applyPageDim() {
    const rule = transparency.pageRule();
    const map = keysFor(this);
    for (const tab of this.tabs.values()) {
      const wc = tab.webContents;
      if (!wc || wc.isDestroyed()) continue;
      const previous = map.get(wc.id);
      (async () => {
        try {
          if (previous) {
            await wc.removeInsertedCSS(previous).catch(() => {});
            map.delete(wc.id);
          }
          if (rule) {
            const key = await wc.insertCSS(rule);
            map.set(wc.id, key);
          }
        } catch (err) {
          /* the tab may have gone */
        }
      })();
    }
    return { ok: true, dim: !!rule };
  };

  // A tab that appears while dimming is on gets the same rule.
  const create = proto.create;
  proto.create = function createWithPageDim(options) {
    const tab = create.call(this, options);
    if (!tab) return tab;
    const rule = transparency.pageRule();
    if (!rule) return tab;
    const wc = tab.webContents;
    const map = keysFor(this);
    const once = () => {
      const current = transparency.pageRule();
      if (!current) return;
      wc.insertCSS(current)
        .then((key) => map.set(wc.id, key))
        .catch(() => {});
    };
    try {
      wc.once('did-finish-load', once);
    } catch (err) {
      /* the tab may have gone */
    }
    return tab;
  };
};
