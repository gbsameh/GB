/* GB brand mark - the shipped logo, one definition for every surface.
 *
 * This is the drawing in assets/brand/gb-mark.svg, typed out unchanged: a G
 * whose ring is a 288-degree arc broken at the lower left, with the bar stopping
 * short of the centre. The ring is currentColor so it follows the theme; the bar
 * keeps the GB red. Do not redraw it here - the SVG in assets/brand is the
 * source of truth.
 *
 * Size and spacing live in brand.css. A page sets --gb-mark-size once; the gap
 * between the mark and the wordmark is always a quarter of that, so every
 * lockup in the app is spaced the same way.
 *
 * Usage: <span data-gb-mark></span> then GBBrand.render(root),
 *        or GBBrand.markup() for a string.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.GBBrand = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var RED = '#D9432B';
  var RING =
    'M 214,128 A 86,86 0 0 1 85,202.48 M 60.23,180.95 A 86,86 0 0 1 154.58,46.21';
  var BAR = 'M 152,128 H 214';

  function markup() {
    return (
      '<svg class="gb-mark" viewBox="0 0 256 256" fill="none" aria-hidden="true" focusable="false">' +
      '<path d="' + BAR + '" stroke="' + RED + '" stroke-width="30" stroke-linecap="butt"/>' +
      '<path d="' + RING + '" stroke="currentColor" stroke-width="30" stroke-linecap="butt"/>' +
      '</svg>'
    );
  }

  function render(scope) {
    var root = scope || document;
    var slots = root.querySelectorAll('[data-gb-mark]');
    for (var i = 0; i < slots.length; i++) slots[i].innerHTML = markup();
  }

  return { markup: markup, render: render };
});
