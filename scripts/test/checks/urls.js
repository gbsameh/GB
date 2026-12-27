'use strict';

// Address bar input: a typed address becomes a URL, anything else becomes a
// search, and a dangerous scheme is never followed.

const path = require('path');

exports.run = function run(harness) {
  const urls = require(path.join(__dirname, '..', '..', '..', 'src', 'main', 'urls.js'));
  const resolve = urls.resolveInput;
  const results = [];
  function check(name, actual, expected) {
    results.push({ name, ok: JSON.stringify(actual) === JSON.stringify(expected), error: 'expected ' + JSON.stringify(expected) + ', got ' + JSON.stringify(actual) });
  }

  check('bare host becomes https', resolve('example.com').url, 'https://example.com');
  check('host with path keeps the path', resolve('example.com/a?b=1').url, 'https://example.com/a?b=1');
  check('a pasted https address is used as-is', resolve('https://a.example/b').url, 'https://a.example/b');
  check('localhost is an address', resolve('localhost:3000').url, 'https://localhost:3000');
  check('an IPv4 host is an address', resolve('192.168.1.1').url, 'https://192.168.1.1');
  check('plain words become a search', resolve('how to boil an egg').isSearch, true);
  check('javascript: is never followed', resolve('javascript:alert(1)').isSearch, true);
  check('data: is never followed', resolve('data:text/html,<b>x</b>').isSearch, true);
  check('empty input does nothing', resolve('   '), null);
  check('hostnameOf strips the port', urls.hostnameOf('https://example.com:8443/x'), 'example.com');
  // An extension page is an address, not a search: it used to go to the search
  // engine, which is how chrome-extension://... ended up on DuckDuckGo.
  check(
    'an extension page is an address',
    resolve('chrome-extension://abcdefghijklmnopabcdefghijklmnop/popup.html').url,
    'chrome-extension://abcdefghijklmnopabcdefghijklmnop/popup.html',
  );
  check('an extension page is not a search', resolve('chrome-extension://abcdefghijklmnopabcdefghijklmnop/popup.html').isSearch, false);
  return results;
};
