/* GB icon set - one family, one grid.
 *
 * Rules for every glyph in this file:
 *   - 24x24 viewBox, drawn on whole or half pixels
 *   - stroke 1.9 (the family weight), round caps and joins
 *   - never a fill colour: everything inherits currentColor
 *   - a "filled" variant exists where the UI shows an on/off state
 *   - detail strokes inside a filled glyph use class="cut" so the stylesheet
 *     can punch them out with the surface colour
 *
 * Usage: GBIcons.markup('shieldOn', { size: 18, filled: true })
 *        or put data-icon="back" on an element and call GBIcons.render(root).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.GBIcons = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var ICONS = {
    back: { outline: '<path d="M14.5 5.5 8 12l6.5 6.5"/>' },
    forward: { outline: '<path d="M9.5 5.5 16 12l-6.5 6.5"/>' },
    reload: {
      outline:
        '<path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3"/><path d="M19.5 4.6v4.7h-4.7"/>',
    },
    stop: { outline: '<path d="M7 7l10 10"/><path d="M17 7 7 17"/>' },
    home: {
      outline: '<path d="M4.5 11.5 12 5l7.5 6.5"/><path d="M6.8 10.6V19h10.4v-8.4"/>',
    },
    shieldOn: {
      outline:
        '<path d="M12 3.6 19 6.3v5.2c0 4.2-2.9 7.3-7 8.9-4.1-1.6-7-4.7-7-8.9V6.3z"/><path d="M9 12.1l2.1 2.1 4-4.2"/>',
      filled:
        '<path d="M12 3.6 19 6.3v5.2c0 4.2-2.9 7.3-7 8.9-4.1-1.6-7-4.7-7-8.9V6.3z" fill="currentColor" stroke="none"/><path class="cut" d="M9 12.1l2.1 2.1 4-4.2"/>',
    },
    shieldOff: {
      outline:
        '<path d="M12 3.6 19 6.3v5.2c0 4.2-2.9 7.3-7 8.9-4.1-1.6-7-4.7-7-8.9V6.3z"/><path d="M5.6 5.6l12.8 12.8"/>',
      filled:
        '<path d="M12 3.6 19 6.3v5.2c0 4.2-2.9 7.3-7 8.9-4.1-1.6-7-4.7-7-8.9V6.3z" fill="currentColor" stroke="none"/><path class="cut" d="M5.6 5.6l12.8 12.8"/>',
    },
    download: {
      outline: '<path d="M12 4.6v9.4"/><path d="M8.2 10.4 12 14.2l3.8-3.8"/><path d="M5 19h14"/>',
    },
    downloads: {
      outline:
        '<path d="M4.6 14.6v3.1c0 .9.7 1.6 1.6 1.6h11.6c.9 0 1.6-.7 1.6-1.6v-3.1"/><path d="M12 4.6v9"/><path d="M8.6 10.2 12 13.6l3.4-3.4"/>',
      filled:
        '<path d="M4.6 14.6v3.1c0 .9.7 1.6 1.6 1.6h11.6c.9 0 1.6-.7 1.6-1.6v-3.1" /><path d="M12 4.6v6.2"/><path d="M8.6 8.2 12 11.6l3.4-3.4"/><path d="M5 19h14"/>',
    },
    incognito: {
      outline:
        '<path d="M8 9.4 12 6l4 3.4"/><path d="M3.6 12.6h16.8"/><circle cx="7.6" cy="15" r="2.7"/><circle cx="16.4" cy="15" r="2.7"/><path d="M10.3 15h3.4"/>',
      filled:
        '<path d="M8 9.4 12 6l4 3.4" /><path d="M3.6 12.6h16.8"/><circle cx="7.6" cy="15" r="2.7" fill="currentColor"/><circle cx="16.4" cy="15" r="2.7" fill="currentColor"/><path d="M10.3 15h3.4"/>',
    },
    tabs: {
      outline:
        '<rect x="3.8" y="6.2" width="12" height="12" rx="2.4"/><path d="M8.6 4.6h8.2A2.4 2.4 0 0 1 19.2 7v8.2"/>',
    },
    newTab: { outline: '<path d="M12 5.8v12.4"/><path d="M5.8 12h12.4"/>' },
    close: { outline: '<path d="M6.6 6.6l10.8 10.8"/><path d="M17.4 6.6 6.6 17.4"/>' },
    menu: {
      outline:
        '<circle cx="6.2" cy="12" r="1.3" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.3" fill="currentColor" stroke="none"/><circle cx="17.8" cy="12" r="1.3" fill="currentColor" stroke="none"/>',
    },
    settings: {
      outline:
        '<path d="M4 8.2h8.6"/><path d="M17 8.2h3"/><path d="M4 15.8h3"/><path d="M11.4 15.8H20"/><circle cx="14.8" cy="8.2" r="2.4"/><circle cx="9.2" cy="15.8" r="2.4"/>',
    },
    globe: {
      outline:
        '<circle cx="12" cy="12" r="7.6"/><path d="M4.4 12h15.2"/><path d="M12 4.4c2.2 2.3 3.4 4.9 3.4 7.6s-1.2 5.3-3.4 7.6c-2.2-2.3-3.4-4.9-3.4-7.6S9.8 6.7 12 4.4Z"/>',
    },
    moon: {
      outline: '<path d="M19 14.6A7.6 7.6 0 0 1 9.4 5a7.6 7.6 0 1 0 9.6 9.6Z"/>',
      filled: '<path d="M19 14.6A7.6 7.6 0 0 1 9.4 5a7.6 7.6 0 1 0 9.6 9.6Z" fill="currentColor"/>',
    },
    sun: {
      outline:
        '<circle cx="12" cy="12" r="3.9"/><path d="M12 3.4v2.1"/><path d="M12 18.5v2.1"/><path d="M3.4 12h2.1"/><path d="M18.5 12h2.1"/><path d="M5.9 5.9 7.4 7.4"/><path d="M16.6 16.6 18.1 18.1"/><path d="M18.1 5.9 16.6 7.4"/><path d="M7.4 16.6 5.9 18.1"/>',
      filled:
        '<circle cx="12" cy="12" r="3.9" fill="currentColor"/><path d="M12 3.4v2.1"/><path d="M12 18.5v2.1"/><path d="M3.4 12h2.1"/><path d="M18.5 12h2.1"/><path d="M5.9 5.9 7.4 7.4"/><path d="M16.6 16.6 18.1 18.1"/><path d="M18.1 5.9 16.6 7.4"/><path d="M7.4 16.6 5.9 18.1"/>',
    },
    monitor: {
      outline:
        '<rect x="3.6" y="5.2" width="16.8" height="10.8" rx="2"/><path d="M9 19.4h6"/><path d="M12 16v3.4"/>',
      filled:
        '<rect x="3.6" y="5.2" width="16.8" height="10.8" rx="2" fill="currentColor" stroke="none"/><path d="M9 19.4h6"/><path d="M12 16v3.4"/>',
    },
    pin: {
      outline:
        '<path d="M8 4.6h8l-.9 4.1 3 3v1.4H5.9v-1.4l3-3z"/><path d="M12 13.1V20"/>',
      filled:
        '<path d="M8 4.6h8l-.9 4.1 3 3v1.4H5.9v-1.4l3-3z" fill="currentColor"/><path d="M12 13.1V20"/>',
    },
    play: {
      outline: '<path d="M9 6.6 17.4 12 9 17.4z" fill="currentColor" stroke="none"/>',
      filled: '<path d="M9 6.6 17.4 12 9 17.4z" fill="currentColor" stroke="none"/>',
    },
    pause: { outline: '<path d="M9.4 6.4v11.2"/><path d="M14.6 6.4v11.2"/>' },
    external: {
      outline:
        '<path d="M14 5h5v5"/><path d="M19 5l-7.4 7.4"/><path d="M18 13.6V18a1.6 1.6 0 0 1-1.6 1.6H6A1.6 1.6 0 0 1 4.4 18V7.6A1.6 1.6 0 0 1 6 6h4.4"/>',
    },
    search: { outline: '<circle cx="11" cy="11" r="6.1"/><path d="M15.5 15.5 20 20"/>' },
    check: { outline: '<path d="M5.6 12.4 9.9 16.7l8.5-9"/>' },
    trash: {
      outline:
        '<path d="M4.6 7h14.8"/><path d="M9.2 7V5.4h5.6V7"/><path d="M6.6 7l.8 11.9h9.2L17.4 7"/>',
    },
    minimize: { outline: '<path d="M5.5 12h13"/>' },
    maximize: { outline: '<rect x="5.6" y="5.6" width="12.8" height="12.8" rx="1.6"/>' },
    restore: {
      outline:
        '<rect x="4.6" y="8.6" width="10.8" height="10.8" rx="1.4"/><path d="M8.6 8.6V6.2A1.6 1.6 0 0 1 10.2 4.6h7.2A1.6 1.6 0 0 1 19 6.2v7.2a1.6 1.6 0 0 1-1.6 1.6h-2.4"/>',
    },
    grid: {
      outline:
        '<rect x="4" y="4" width="6.5" height="6.5" rx="1.4"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="1.4"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="1.4"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.4"/>',
    },
    share: {
      outline:
        '<path d="M8.5 13.5l7-4"/><path d="M8.5 10.5l7 4"/><circle cx="6" cy="12" r="2.2"/><circle cx="17.5" cy="6.5" r="2.2"/><circle cx="17.5" cy="17.5" r="2.2"/>',
    },
    sparkle: {
      outline:
        '<path d="M12 4.2l1.5 4.1 4.1 1.5-4.1 1.5L12 15.4l-1.5-4.1L6.4 9.8l4.1-1.5z"/><path d="M17.8 15.2l.7 1.8 1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7z"/>',
    },
    reader: {
      outline:
        '<path d="M4.4 5.4h6.2a2.6 2.6 0 0 1 2.6 2.6v10.6a2 2 0 0 0-2-2H4.4z"/><path d="M19.6 5.4h-3.2a2.6 2.6 0 0 0-2.6 2.6v10.6a2 2 0 0 1 2-2h3.8z"/>',
    },
    translate: {
      outline:
        '<path d="M3.6 6.2h8.2"/><path d="M7.7 4.4v1.8"/><path d="M9.6 6.2c-.5 2.6-2.2 4.7-4.9 5.9"/><path d="M5.2 6.2c.5 2.6 2.2 4.7 4.9 5.9"/><path d="M12.9 19.4l3.1-7.6 3.1 7.6"/><path d="M14 16.9h4.1"/>',
    },
    star: {
      outline:
        '<path d="M12 4.4l2.3 4.9 5.2.7-3.8 3.7 1 5.3-4.7-2.6-4.7 2.6 1-5.3L4.5 10l5.2-.7z"/>',
      filled:
        '<path d="M12 4.4l2.3 4.9 5.2.7-3.8 3.7 1 5.3-4.7-2.6-4.7 2.6 1-5.3L4.5 10l5.2-.7z" fill="currentColor" stroke="none"/>',
    },
    saver: {
      outline:
        '<path d="M12 4.2v8.2"/><path d="M8.7 9.1 12 12.4l3.3-3.3"/><path d="M5.4 16.2h13.2"/><path d="M5.4 19.2h13.2"/>',
    },
    privacy: {
      outline:
        '<path d="M3.6 12s3.2-5.4 8.4-5.4S20.4 12 20.4 12s-3.2 5.4-8.4 5.4S3.6 12 3.6 12z"/><circle cx="12" cy="12" r="2.6"/><path d="M4.6 19.4 19.4 4.6"/>',
    },
    puzzle: {
      outline:
        '<path d="M10 3.6a1.9 1.9 0 0 1 3.8 0c0 .5-.2.9-.2 1.3h3.1c.4 0 .7.3.7.7v3c.4 0 .8-.2 1.3-.2a1.9 1.9 0 0 1 0 3.8c-.5 0-.9-.2-1.3-.2v3.1c0 .4-.3.7-.7.7h-3.4c0 .4.2.8.2 1.3a1.9 1.9 0 0 1-3.8 0c0-.5.2-.9.2-1.3H6.5a.7.7 0 0 1-.7-.7v-3.1c-.4 0-.8.2-1.3.2a1.9 1.9 0 0 1 0-3.8c.5 0 .9.2 1.3.2v-3c0-.4.3-.7.7-.7h3.1c0-.4-.2-.8-.2-1.3z"/>',
    },
    apps: {
      outline:
        '<rect x="3.4" y="3.4" width="7.2" height="7.2" rx="2"/><rect x="13.4" y="3.4" width="7.2" height="7.2" rx="2"/><rect x="3.4" y="13.4" width="7.2" height="7.2" rx="2"/><rect x="13.4" y="13.4" width="7.2" height="7.2" rx="2"/>',
    },
    bell: {
      outline:
        '<path d="M12 3.4a5.6 5.6 0 0 0-5.6 5.6v3.1c0 .7-.2 1.4-.7 2l-.9 1.3h14.4l-.9-1.3c-.5-.6-.7-1.3-.7-2V9A5.6 5.6 0 0 0 12 3.4z"/><path d="M9.7 18.4a2.4 2.4 0 0 0 4.6 0"/>',
    },
    chip: {
      outline:
        '<rect x="7" y="7" width="10" height="10" rx="1.6"/><path d="M10 7V4.6M14 7V4.6M10 19.4V17M14 19.4V17M7 10H4.6M7 14H4.6M19.4 10H17M19.4 14H17"/>',
    },
    gauge: {
      outline:
        '<path d="M4.4 16.4a8 8 0 1 1 15.2 0"/><path d="M12 16.2l3.4-4.6"/><circle cx="12" cy="16.6" r="1.1"/>',
    },
    volume: {
      outline: '<path d="M4.6 9.6h3l4-3.2v11.2l-4-3.2h-3z"/><path d="M15.2 8.6a4.4 4.4 0 0 1 0 6.8"/><path d="M17.6 6.2a7.6 7.6 0 0 1 0 11.6"/>',
    },
    volumeOff: {
      outline: '<path d="M4.6 9.6h3l4-3.2v11.2l-4-3.2h-3z"/><path d="M15.4 9.6l4.6 4.6"/><path d="M20 9.6l-4.6 4.6"/>',
    },
    sleep: {
      outline: '<path d="M5.4 6.4h5.6L5.4 12.4h5.6"/><path d="M12.9 13.2h5.7l-5.7 6h5.7"/>',
    },
    image: {
      outline:
        '<rect x="3.8" y="5.4" width="16.4" height="13.2" rx="2"/><circle cx="8.9" cy="10.2" r="1.5"/><path d="M5.2 16.6l4.3-4.1 3.3 3 2.5-2.3 3.5 3.4"/>',
    },
    folder: {
      outline:
        '<path d="M3.6 7.6A1.6 1.6 0 0 1 5.2 6h3.9l2 2.2h7.7A1.6 1.6 0 0 1 20.4 9.8v7.6a1.6 1.6 0 0 1-1.6 1.6H5.2a1.6 1.6 0 0 1-1.6-1.6z"/>',
    },
  };

  function markup(name, options) {
    var opts = options || {};
    var entry = ICONS[name] || ICONS.globe;
    var body = opts.filled && entry.filled ? entry.filled : entry.outline;
    var size = opts.size || 24;
    var stroke = opts.stroke || 1.9;
    return (
      '<svg class="gb-icon' +
      (opts.className ? ' ' + opts.className : '') +
      '" viewBox="0 0 24 24" width="' +
      size +
      '" height="' +
      size +
      '" fill="none" stroke="currentColor" stroke-width="' +
      stroke +
      '" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' +
      body +
      '</svg>'
    );
  }

  // Fills every [data-icon] element under root with its glyph.
  function render(root, options) {
    var scope = root || document;
    var nodes = scope.querySelectorAll('[data-icon]');
    for (var i = 0; i < nodes.length; i += 1) {
      var node = nodes[i];
      var size = Number(node.getAttribute('data-icon-size')) || (options && options.size) || 18;
      var filled = node.hasAttribute('data-icon-filled') && node.getAttribute('data-icon-filled') !== 'false';
      node.innerHTML = markup(node.getAttribute('data-icon'), { size: size, filled: filled });
    }
  }

  // Swap one element between its outline and filled state.
  function setState(node, name, filled, size) {
    if (!node) return;
    node.setAttribute('data-icon', name);
    node.setAttribute('data-icon-filled', filled ? 'true' : 'false');
    node.innerHTML = markup(name, { size: size || Number(node.getAttribute('data-icon-size')) || 18, filled: !!filled });
  }

  return { ICONS: ICONS, markup: markup, render: render, setState: setState, names: Object.keys(ICONS) };
});
