'use strict';

// The command palette: the shortcut it answers to, and the matching it does.
// Arabic is checked with the spellings a reader treats as the same word, because
// that is the difference between a palette that works and one that does not.

const path = require('path');

exports.run = function run(harness) {
  const dir = harness.tempDir('palette');
  const restore = harness.installElectronStub(dir);
  try {
    const palette = require(path.join(__dirname, '..', '..', '..', 'src', 'main', 'palette.js'));
    const match = require(path.join(__dirname, '..', '..', '..', 'src', 'renderer', 'palette.js'));
    const results = [];
    const check = (name, ok, error) => results.push({ name, ok, error: error || '' });

    // The shortcut.
    const parsed = palette.parse('Ctrl+Shift+P');
    check('a plain accelerator parses', parsed && parsed.control && parsed.shift && parsed.key === 'p', JSON.stringify(parsed));
    check('a shortcut without a modifier is refused', palette.parse('P') === null, 'accepted');
    check('a shortcut with no key is refused', palette.parse('Ctrl+Shift') === null, 'accepted');
    check('nonsense is refused', palette.parse('Ctrl+Banana') === null, 'accepted');
    check('the default is valid', palette.parse(palette.DEFAULT) !== null, palette.DEFAULT);
    check('the label reads like a keyboard', palette.label('Ctrl+Shift+P') === 'Ctrl+Shift+P', palette.label('Ctrl+Shift+P'));

    const key = { type: 'keyDown', key: 'p', control: true, shift: true, alt: false, meta: false };
    check('the shortcut matches its own key press', palette.matches(key, 'Ctrl+Shift+P') === true, 'no match');
    check('the wrong key does not match', palette.matches(Object.assign({}, key, { key: 'q' }), 'Ctrl+Shift+P') === false, 'matched');
    check('a missing modifier does not match', palette.matches(Object.assign({}, key, { shift: false }), 'Ctrl+Shift+P') === false, 'matched');
    check('an extra modifier does not match', palette.matches(Object.assign({}, key, { alt: true }), 'Ctrl+Shift+P') === false, 'matched');

    check('the default does not clash with another GB shortcut', palette.taken(palette.DEFAULT) === null, String(palette.taken(palette.DEFAULT)));
    check('a shortcut GB already uses is refused', palette.set('Ctrl+Shift+P').error === 'clash', JSON.stringify(palette.set('Ctrl+Shift+P')));

    palette.set('Ctrl+Alt+K');
    check('a new shortcut is stored', palette.current() === 'Ctrl+Alt+K', palette.current());
    check('a bad shortcut is not stored', palette.set('Banana').ok === false && palette.current() === 'Ctrl+Alt+K', palette.current());

    // The matching.
    const items = [
      { title: 'WhatsApp', subtitle: 'web.whatsapp.com' },
      { title: 'WhatsApp Business', subtitle: 'business.whatsapp.com' },
      { title: 'Downloads panel', subtitle: '' },
      { title: 'أحمد', subtitle: 'https://example.com/ahmed' },
      { title: 'مكالمة', subtitle: '' },
    ];
    check('a latin prefix finds it', match.rank(items, 'whats')[0].title === 'WhatsApp', JSON.stringify(match.rank(items, 'whats').map((i) => i.title)));
    check('an exact title wins', match.rank(items, 'whatsapp')[0].title === 'WhatsApp', JSON.stringify(match.rank(items, 'whatsapp').map((i) => i.title)));
    check('the address is searched too', match.rank(items, 'business').length === 1, JSON.stringify(match.rank(items, 'business').map((i) => i.title)));
    check('an arabic word matches without its hamza', match.rank(items, 'احمد').length === 1, JSON.stringify(match.rank(items, 'احمد')));
    check('an arabic word matches with its hamza', match.rank(items, 'أحمد').length === 1, JSON.stringify(match.rank(items, 'أحمد')));
    check('taa marbuta matches haa', match.rank(items, 'مكالمه')[0].title === 'مكالمة', JSON.stringify(match.rank(items, 'مكالمه').map((i) => i.title)));
    check('nothing matches nothing', match.rank(items, 'zzzz').length === 0, JSON.stringify(match.rank(items, 'zzzz')));

    // Enter must not fire on nothing.
    check('enter on an empty list does nothing', match.runnable([], 0) === null, 'ran something');
    check('enter past the end does nothing', match.runnable([{ title: 'a', run: () => {} }], 3) === null, 'ran something');
    check('enter on an item without an action does nothing', match.runnable([{ title: 'a' }], 0) === null, 'ran something');
    check('enter on a real item runs it', typeof match.runnable([{ title: 'a', run: () => {} }], 0) === 'object', 'refused');

    // The fallback row.
    check('an address is treated as an address', match.looksLikeAddress('example.com') === true, 'no');
    check('a full url is an address', match.looksLikeAddress('https://example.com/a') === true, 'no');
    check('words are a search', match.looksLikeAddress('how to cook rice') === false, 'yes');
    check('an arabic sentence is a search', match.looksLikeAddress('ازاي اطبخ رز') === false, 'yes');

    return results;
  } finally {
    restore();
  }
};
