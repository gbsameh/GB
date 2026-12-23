'use strict';

// Applies the element-hiding stylesheet to each tab, once the page has loaded,
// and takes it off again when shields are turned off for that site.
//
// It runs after did-finish-load on purpose: nothing about the page's own
// loading waits for it, and a page that never finishes loading simply never
// gets the extra stylesheet.

const adblock = require('./adblock');
const cosmetic = require('./cosmetic');

const keys = new WeakMap();

function mapFor(tabs) {
  let map = keys.get(tabs);
  if (!map) {
    map = new Map();
    keys.set(tabs, map);
  }
  return map;
}

function hostOf(url) {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch (err) {
    return '';
  }
}

module.exports = function attachCosmetic(TabManager) {
  const proto = TabManager.prototype;

  proto.applyCosmetic = function applyCosmetic(tab) {
    const target = tab || this.active();
    if (!target || !target.webContents || target.webContents.isDestroyed()) return { ok: false };
    const wc = target.webContents;
    const url = target.url || '';
    const host = hostOf(url);
    const shields = adblock.shieldsFor(host);
    const map = mapFor(this);
    const previous = map.get(wc.id);

    const remove = async () => {
      if (!previous) return;
      await wc.removeInsertedCSS(previous).catch(() => {});
      map.delete(wc.id);
    };

    if (!shields.ads || !/^https?:/i.test(url)) {
      remove();
      return { ok: true, applied: false };
    }
    const css = cosmetic.stylesFor(url);
    if (!css) {
      remove();
      return { ok: true, applied: false };
    }
    (async () => {
      const started = Date.now();
      try {
        await remove();
        const key = await wc.insertCSS(css);
        map.set(wc.id, key);
        if (process.env.GB_COSMETIC_LOG) {
          console.log('[cosmetic] applied', css.length, 'bytes to', host, 'in', Date.now() - started, 'ms');
        }
      } catch (err) {
        /* the tab may have gone */
      }
    })();
    return { ok: true, applied: true, bytes: css.length };
  };

  const create = proto.create;
  proto.create = function createWithCosmetic(options) {
    const tab = create.call(this, options);
    if (!tab) return tab;
    const tabs = this;
    const once = () => tabs.applyCosmetic(tab);
    try {
      tab.webContents.once('did-finish-load', once);
    } catch (err) {
      /* the tab may have gone */
    }
    return tab;
  };

  // A navigation inside an existing tab gets the same treatment.
  const load = proto.load;
  proto.load = function loadWithCosmetic(tab, url) {
    const tabs = this;
    if (tab && tab.webContents && !tab.webContents.isDestroyed()) {
      tab.webContents.once('did-finish-load', () => tabs.applyCosmetic(tab));
    }
    return load.call(this, tab, url);
  };
};
