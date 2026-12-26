'use strict';

// Release smoke test. `--smoke-test` on the command line makes the app open a
// page and the settings window, assert on what actually rendered, write a JSON
// report and exit 0 or 1. The release workflow runs it on the packaged build
// before anything is published, so a window that opens onto an error text can
// never reach the user. A normal launch never loads this file.
//
// It asserts the rendered result, not that a window exists: the failure this
// catches is a window that exists and shows "GB settings failed: ..." instead
// of the settings.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const PAGE_MARK = 'GB smoke page';
const TIMEOUT_MS = 90000;

function wants(argv) {
  return (Array.isArray(argv) ? argv : []).includes('--smoke-test');
}

function outPath() {
  return process.env.GB_SMOKE_OUT || path.join(os.tmpdir(), 'gb-smoke.json');
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Poll a reader until it returns something truthy or the budget runs out.
async function until(read, ms, step) {
  const end = Date.now() + ms;
  let last = null;
  while (Date.now() < end) {
    last = await read();
    if (last) return last;
    await sleep(step || 250);
  }
  return last;
}

function writePage() {
  const file = path.join(os.tmpdir(), 'gb-smoke-page.html');
  fs.writeFileSync(
    file,
    '<!doctype html><meta charset="utf-8"><title>GB smoke</title>' +
      '<body style="margin:0;background:#101418">' +
      '<h1 id="smoke-mark" style="color:#fff;font:32px sans-serif">' + PAGE_MARK + '</h1>' +
      '</body>',
  );
  return pathToFileURL(file).href;
}

async function run(entry) {
  const { app } = require('electron');
  const checks = [];
  const add = (name, ok, detail) => {
    checks.push({ name, ok: !!ok, detail: detail === undefined ? null : detail });
    console.log('[smoke] ' + (ok ? 'ok   ' : 'FAIL ') + name + (detail ? ' - ' + JSON.stringify(detail) : ''));
  };
  let done = false;
  const finish = (fatal) => {
    if (done) return;
    done = true;
    const ok = !fatal && checks.every((c) => c.ok);
    const report = {
      ok,
      fatal: fatal || null,
      at: new Date().toISOString(),
      version: app.getVersion(),
      packaged: app.isPackaged,
      platform: process.platform,
      electron: process.versions.electron,
      checks,
    };
    try {
      fs.writeFileSync(outPath(), JSON.stringify(report, null, 2));
      console.log('[smoke] report written to ' + outPath());
    } catch (err) {
      console.log('[smoke] could not write the report: ' + (err && err.message));
    }
    console.log('[smoke] ' + (ok ? 'PASS' : 'FAIL') + (fatal ? ': ' + fatal : ''));
    app.exit(ok ? 0 : 1);
  };

  const guard = setTimeout(() => finish('timed out after ' + TIMEOUT_MS + ' ms'), TIMEOUT_MS);
  guard.unref();

  try {
    // 1. The browser window itself has to have rendered its chrome.
    const chromeReady = await until(async () => {
      try {
        return await entry.win.webContents.executeJavaScript(
          'document.getElementById("chrome") ? Math.round(document.getElementById("chrome").getBoundingClientRect().height) : 0',
          true,
        );
      } catch (err) {
        return 0;
      }
    }, 30000);
    add('chrome renders', chromeReady > 40, { height: chromeReady });

    // 2. A page opens and paints.
    const tab = entry.tabs.create({ url: writePage(), activate: true });
    add('tab created', !!tab);
    const painted = await until(async () => {
      try {
        return await tab.webContents.executeJavaScript(
          `new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => {
             const mark = document.getElementById('smoke-mark');
             resolve({
               text: mark ? mark.textContent : null,
               height: Math.round(document.body.getBoundingClientRect().height),
               width: window.innerWidth,
             });
           })))`,
          true,
        );
      } catch (err) {
        return null;
      }
    }, 30000);
    add('page paints', !!painted && painted.text === PAGE_MARK && painted.height > 0 && painted.width > 0, painted);

    // 3. Settings opens through the same call the settings button makes, and
    //    what renders there is the settings, not an error.
    await entry.win.webContents.executeJavaScript('window.gb.openSettings()', true);
    const settingsWindow = require('./settings-window');
    const win = await until(async () => settingsWindow.current(), 20000);
    add('settings window opens', !!win);

    let lastSettings = null;
    const settings = win
      ? await until(async () => {
          try {
            const state = await win.webContents.executeJavaScript(
              `(() => {
                 const text = (document.body.innerText || '');
                 const nav = document.getElementById('nav');
                 const content = document.getElementById('content');
                 return {
                   ready: document.readyState,
                   failed: text.indexOf('GB settings failed') !== -1,
                   text: text.slice(0, 160),
                   navItems: nav ? nav.children.length : 0,
                   controls: content
                     ? content.querySelectorAll('input, select, button, textarea').length
                     : 0,
                 };
               })()`,
              true,
            );
            lastSettings = state;
            if (state.failed) return state;
            return state.controls >= 5 && state.navItems >= 5 ? state : null;
          } catch (err) {
            return null;
          }
        }, 30000)
      : null;
    add(
      'settings renders',
      !!settings && !settings.failed && settings.controls >= 5 && settings.navItems >= 5,
      settings || lastSettings,
    );

    finish(null);
  } catch (err) {
    add('smoke run', false, String((err && err.message) || err));
    finish(String((err && err.message) || err));
  }
}

module.exports = { wants, run };
