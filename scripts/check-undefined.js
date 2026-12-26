'use strict';

// A name that is used and never defined is a bug that only shows itself when
// the line runs, which can be weeks later and only in one panel. This walks the
// source and reports every identifier a file uses but never declares.
//
// It is a scanner, not a compiler: it strips comments and string bodies and
// then looks at the names left, so it cannot be fooled by a name inside a
// string and it does not care about scope nesting. It errs towards silence
// (a template expression or an arrow parameter written oddly may be missed);
// what it does report is a name that appears nowhere in the file at all.

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const DIRS = ['src', 'scripts'];
const GLOBALS = new Set([
  // language
  'undefined', 'NaN', 'Infinity', 'globalThis', 'arguments', 'this', 'super',
  'Object', 'Array', 'String', 'Number', 'Boolean', 'Symbol', 'BigInt', 'Math', 'JSON',
  'Date', 'RegExp', 'Error', 'TypeError', 'RangeError', 'SyntaxError', 'ReferenceError',
  'Map', 'Set', 'WeakMap', 'WeakSet', 'Promise', 'Proxy', 'Reflect', 'Intl',
  'parseInt', 'parseFloat', 'isNaN', 'isFinite', 'encodeURIComponent', 'decodeURIComponent',
  'encodeURI', 'decodeURI', 'structuredClone', 'queueMicrotask', 'eval',
  'ArrayBuffer', 'Uint8Array', 'Uint8ClampedArray', 'Uint16Array', 'Uint32Array',
  'Int8Array', 'Int16Array', 'Int32Array', 'Float32Array', 'Float64Array', 'DataView',
  'TextEncoder', 'TextDecoder', 'URL', 'URLSearchParams', 'Blob', 'File', 'FormData',
  'AbortController', 'AbortSignal', 'performance', 'crypto', 'fetch', 'atob', 'btoa',
  'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate',
  // node
  'require', 'module', 'exports', '__dirname', '__filename', 'process', 'console', 'Buffer',
  'global', 'Intl',
  // browser
  'window', 'document', 'navigator', 'location', 'history', 'screen', 'localStorage',
  'sessionStorage', 'alert', 'confirm', 'prompt', 'Image', 'Audio', 'FileReader', 'FileList',
  'requestAnimationFrame', 'cancelAnimationFrame', 'getComputedStyle', 'matchMedia',
  'CustomEvent', 'Event', 'KeyboardEvent', 'MouseEvent', 'PointerEvent', 'DragEvent',
  'MutationObserver', 'IntersectionObserver', 'ResizeObserver', 'DOMParser', 'XMLHttpRequest',
  'WebSocket', 'Worker', 'CSS', 'HTMLElement', 'Node', 'Element', 'Notification', 'ClipboardItem',
  'AudioContext', 'MediaRecorder', 'MediaStream', 'HTMLCanvasElement', 'HTMLImageElement',
  'ImageData', 'OffscreenCanvas', 'Path2D', 'DOMMatrix', 'CanvasRenderingContext2D',
]);

const KEYWORDS = new Set([
  'break', 'case', 'catch', 'class', 'const', 'continue', 'debugger', 'default', 'delete',
  'do', 'else', 'export', 'extends', 'finally', 'for', 'function', 'if', 'import', 'in',
  'instanceof', 'let', 'new', 'of', 'return', 'static', 'switch', 'throw', 'try', 'typeof',
  'var', 'void', 'while', 'with', 'yield', 'async', 'await', 'get', 'set', 'true', 'false', 'null',
]);

function strip(source) {
  let out = '';
  let i = 0;
  const n = source.length;
  while (i < n) {
    const ch = source[i];
    const next = source[i + 1];
    if (ch === '/' && next === '/') {
      while (i < n && source[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      i += 2;
      while (i < n && !(source[i] === '*' && source[i + 1] === '/')) i += 1;
      i += 2;
      continue;
    }
    if (ch === '/') {
      // A regular expression literal: a slash that cannot be a division, run to
      // its closing slash and its flags.
      const before = out.replace(/\s+$/, '').slice(-1);
      if (!before || '(,=:[!&|?{};+-*%<>~^'.includes(before) || /return$/.test(out.replace(/\s+$/, ''))) {
        i += 1;
        let closed = false;
        while (i < n) {
          if (source[i] === '\\') {
            i += 2;
            continue;
          }
          if (source[i] === '/') {
            i += 1;
            closed = true;
            break;
          }
          if (source[i] === '\n') break;
          i += 1;
        }
        if (closed) {
          while (i < n && /[a-z]/i.test(source[i])) i += 1;
          out += ' ';
          continue;
        }
      }
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch;
      i += 1;
      while (i < n) {
        if (source[i] === '\\') {
          i += 2;
          continue;
        }
        if (source[i] === quote) {
          i += 1;
          break;
        }
        if (quote !== '`' && source[i] === '\n') break;
        i += 1;
      }
      out += ' ';
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

function declaredNames(code) {
  const names = new Set();
  const add = (chunk) => {
    for (const match of String(chunk).matchAll(/[A-Za-z_$][\w$]*/g)) {
      if (!KEYWORDS.has(match[0])) names.add(match[0]);
    }
  };
  for (const match of code.matchAll(/\b(?:const|let|var)\s+([^;\n]*)/g)) add(match[1]);
  for (const match of code.matchAll(/\bfunction\s*\*?\s*([A-Za-z_$][\w$]*)/g)) add(match[1]);
  for (const match of code.matchAll(/\bclass\s+([A-Za-z_$][\w$]*)/g)) add(match[1]);
  for (const match of code.matchAll(/\bcatch\s*\(\s*([^)]*)\)/g)) add(match[1]);
  for (const match of code.matchAll(/\bfunction\s*\*?\s*[A-Za-z_$\w]*\s*\(([^)]*)\)/g)) add(match[1]);
  for (const match of code.matchAll(/\(([^)]*)\)\s*=>/g)) add(match[1]);
  for (const match of code.matchAll(/([A-Za-z_$][\w$]*)\s*=>/g)) add(match[1]);
  // Method definitions and accessors are names, not uses.
  for (const match of code.matchAll(/(?:^|\n)\s*(?:static\s+)?(?:get\s+|set\s+|async\s+)?([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*\{/g)) add(match[1]);
  // imports: const { a } = require(...) is covered above; add named imports too.
  for (const match of code.matchAll(/\bimport\s+([^;]*?)\s+from\b/g)) add(match[1]);
  return names;
}

function usedNames(code) {
  const used = new Map();
  const pattern = /(\.|\.\?|\?\.)?\s*([A-Za-z_$][\w$]*)\s*(:?)/g;
  for (const match of code.matchAll(pattern)) {
    const [, before, name, colon] = match;
    const prior = match.index > 0 ? code[match.index - 1] : '';
    if (prior && /[\w$0-9]/.test(prior)) continue; // the tail of a number or a longer name
    if (name === '$') continue;
    if (before) continue;
    if (KEYWORDS.has(name) || GLOBALS.has(name)) continue;
    if (colon === ':') continue; // an object key or a label, not a use
    if (name === 'constructor' || name === 'static' || name === 'async' || name === 'get' || name === 'set') continue;
    if (!used.has(name)) used.set(name, 0);
    used.set(name, used.get(name) + 1);
  }
  return used;
}

function files(dir, out) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === 'dist') continue;
      files(full, out);
    } else if (entry.name.endsWith('.js')) {
      out.push(full);
    }
  }
  return out;
}

function baseline() {
  const file = path.join(__dirname, 'undefined-baseline.txt');
  const known = new Set();
  if (!fs.existsSync(file)) return known;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const trimmed = line.trim();
    if (trimmed && !trimmed.startsWith('#')) known.add(trimmed);
  }
  return known;
}

function main() {
  const known = baseline();
  const problems = [];
  for (const dir of DIRS) {
    const base = path.join(ROOT, dir);
    if (!fs.existsSync(base)) continue;
    for (const file of files(base, [])) {
      const code = strip(fs.readFileSync(file, 'utf8'));
      const declared = declaredNames(code);
      for (const [name, count] of usedNames(code)) {
        if (declared.has(name)) continue;
        const relative = path.relative(ROOT, file);
        if (known.has(`${relative} ${name}`)) continue;
        problems.push({ file: relative, name, count });
      }
    }
  }
  if (!problems.length) {
    console.log(`undefined names: none (${known.size} known scanner false positives baselined)`);
    return 0;
  }
  for (const item of problems) {
    console.log(`undefined name: ${item.name} in ${item.file} (used ${item.count}x)`);
  }
  console.log(`${problems.length} undefined name(s). A real one belongs in the code, not in scripts/undefined-baseline.txt.`);
  return 1;
}

process.exitCode = main();
