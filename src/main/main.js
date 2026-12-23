'use strict';

// Entry point: switches, app lifecycle, and the few things that must be set up
// once before any window exists.

const { app, Menu, nativeTheme } = require('electron');

const config = require('./config');
const themes = require('./themes');
const adblock = require('./adblock');
const downloads = require('./downloads');
const startPage = require('./start-page');
const ipc = require('./ipc');
const browserWindows = require('./browser-window');
const floating = require('./floating-video');
const debug = require('./debug');
const updater = require('./updater');
const tools = require('./tools');
const store = require('./store');
const downloadQueue = require('./download-queue');

// The name drives the user-data folder (%APPDATA%\GB on Windows).
app.setName(config.APP_NAME);
app.setAppUserModelId(config.APP_ID);

// Smooth scrolling and hardware video decode.
app.commandLine.appendSwitch('enable-smooth-scrolling');
app.commandLine.appendSwitch('enable-accelerated-video-decode');
app.commandLine.appendSwitch('ignore-gpu-blocklist');
// The floating window plays videos the user already started, so let them start.
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

startPage.registerScheme();

const gotLock = app.requestSingleInstanceLock();

if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    const entry = browserWindows.firstWindow();
    if (!entry) return;
    if (entry.win.isMinimized()) entry.win.restore();
    entry.win.focus();
  });

  app.whenReady().then(async () => {
    Menu.setApplicationMenu(null);

    // Light/dark/system for Chromium's own UI (menus, dialogs, form controls).
    themes.applyThemeSource();

    startPage.handle();

    // Ordinary page downloads are routed to the window that started them.
    downloads.setRouter((webContentsId, payload) => {
      browserWindows.sendToWindowOfWebContents(webContentsId, 'downloads:event', payload);
    });

    if (process.env.GB_SAVER) {
      const settings = require('./settings');
      settings.set('dataSaver', true);
    }

    ipc.register();

    // Auto-minimize when idle: the watcher runs from the first window on, and
    // does nothing at all while the setting is off.
    require('./auto-minimize').install();

    nativeTheme.on('updated', () => {
      if (themes.mode() !== 'system') return;
      const payload = browserWindows.broadcastTheme();
      floating.broadcastTheme(payload);
    });

    // The app lock, when the user has set a password: the lock screen comes up
    // instead of the browser, and every window stays hidden behind it.
    const lockWindow = require('./lock-window');
    const locked = lockWindow.start();
    const entry = locked ? null : await browserWindows.createBrowserWindow({ incognito: false });

    // After an update restart, the pages that were open come back. Only the
    // updater's own restart writes that list, so a normal launch is unaffected.
    if (entry) {
      try {
        const restore = updater.takeRestoredTabs();
        for (const url of restore) entry.tabs.create({ url, activate: false });
        if (restore.length) entry.tabs.activate(entry.tabs.order[0]);
      } catch (err) {
        console.error('[updater] could not reopen the tabs from the last update', err && err.message);
      }
    }

    if (debug.enabled() && entry) {
      const shotBase = process.env.GB_SHOT;
      const targetUrl = process.env.GB_URL;
      setTimeout(async () => {
        try {
          if (targetUrl) {
            const active = entry.tabs.active();
            if (active) entry.tabs.load(active, targetUrl);
            await new Promise((resolve) => setTimeout(resolve, 7000));
          }
          if (process.env.GB_IDLE_REAL_TEST) {
            // The same feature with the real clock: one minute, nothing forced.
            const autoMinimize = require('./auto-minimize');
            const win = entry.win;
            const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
            const tab = entry.tabs.active();
            const readVideo = () =>
              tab.webContents.executeJavaScript(
                "(function(){ var v = document.getElementById('v'); return v ? { paused: v.paused, time: Number(v.currentTime.toFixed(2)) } : { missing: true }; })()",
                true
              );
            autoMinimize.set({ enabled: true, minutes: 1 });
            console.log('[idle-real] setting', JSON.stringify(autoMinimize.status()));
            entry.tabs.load(tab, 'http://127.0.0.1:8765/test/idle.html');
            await sleep(6000);
            console.log('[idle-real] playing at start', JSON.stringify(await readVideo()));
            const started = Date.now();
            let minimizedAfter = 0;
            for (let i = 0; i < 25; i += 1) {
              await sleep(3000);
              if (win.isMinimized()) {
                minimizedAfter = Math.round((Date.now() - started) / 1000);
                break;
              }
            }
            console.log('[idle-real] minimized', win.isMinimized(), 'after', minimizedAfter, 's more');
            await sleep(800);
            console.log('[idle-real] video while minimized', JSON.stringify(await readVideo()));
            win.restore();
            await sleep(2000);
            console.log('[idle-real] video after restore', JSON.stringify(await readVideo()));
            await debug.capture(tab.webContents, shotBase + '-idle-real-resumed.png');
            autoMinimize.set({ enabled: false });
          }
          if (process.env.GB_IDLE_TEST) {
            const autoMinimize = require('./auto-minimize');
            const { powerMonitor } = require('electron');
            const settings = require('./settings');
            const win = entry.win;
            const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
            const tab = entry.tabs.active();
            const readVideo = () =>
              tab.webContents.executeJavaScript(
                "(function(){ var v = document.getElementById('v'); return v ? { paused: v.paused, time: Number(v.currentTime.toFixed(2)) } : { missing: true }; })()",
                true
              );

            settings.set('autoMinimize', { enabled: false, minutes: 5 });
            console.log('[idle] default', JSON.stringify(autoMinimize.status()));
            let systemIdle = -1;
            try {
              systemIdle = powerMonitor.getSystemIdleTime();
            } catch (err) {
              systemIdle = 'error: ' + (err && err.message);
            }
            console.log('[idle] system idle seconds', JSON.stringify(systemIdle));

            entry.tabs.load(tab, process.env.GB_IDLE_URL || 'http://127.0.0.1:8765/test/idle.html');
            await sleep(6000);
            console.log('[idle] focused', win.isFocused(), 'playing', JSON.stringify(await readVideo()));
            await debug.capture(tab.webContents, shotBase + '-idle-playing.png');

            // Off: an idle check must do nothing at all.
            const offCheck = await autoMinimize.tick(9999);
            console.log('[idle] check while off', JSON.stringify(offCheck), 'minimized', win.isMinimized());

            // The number the user types is respected, and clamped to 1-120.
            console.log('[idle] minutes 2 ->', JSON.stringify(autoMinimize.set({ minutes: 2 })));
            console.log('[idle] minutes 500 ->', JSON.stringify(autoMinimize.set({ minutes: 500 })));

            // On, but idle shorter than the chosen time: still nothing.
            autoMinimize.set({ enabled: true, minutes: 5 });
            const shortCheck = await autoMinimize.tick(60);
            console.log('[idle] 60s idle with 5 minutes set', JSON.stringify(shortCheck), 'minimized', win.isMinimized());

            // On and past the chosen time: minimize, and the video pauses.
            const fired = await autoMinimize.tick(400);
            await sleep(1200);
            console.log('[idle] 400s idle with 5 minutes set', JSON.stringify(fired), 'minimized now', win.isMinimized(), 'visible', win.isVisible());
            const afterMinimize = await readVideo();
            console.log('[idle] video after minimize', JSON.stringify(afterMinimize));
            await debug.capture(tab.webContents, shotBase + '-idle-minimized.png');

            // Back again: the same video carries on from where it stopped.
            win.restore();
            await sleep(2000);
            const afterRestore = await readVideo();
            console.log('[idle] video after restore', JSON.stringify(afterRestore), 'stopped at', JSON.stringify(afterMinimize.time));
            await debug.capture(tab.webContents, shotBase + '-idle-resumed.png');

            autoMinimize.set({ enabled: false });
            console.log('[idle] turned off again', JSON.stringify(autoMinimize.status()));

            const settingsWin = require('./settings-window').open(entry);
            await sleep(3500);
            if (settingsWin && !settingsWin.isDestroyed()) {
              const info = await settingsWin.webContents.executeJavaScript(
                "(function(){ var s = document.getElementById('section-autoMin'); if (!s) return { present: false }; s.scrollIntoView({ block: 'start' }); return { present: true, title: s.querySelector('h2').textContent, rows: [].slice.call(s.querySelectorAll('.row-label > div:first-child')).map(function(n){ return n.textContent; }), toggle: (s.querySelector('.toggle') || {}).textContent || '', value: (s.querySelector('input[type=number]') || {}).value || '' }; })()",
                true
              );
              console.log('[idle] settings', JSON.stringify(info));
              await sleep(700);
              await debug.capture(settingsWin.webContents, shotBase + '-idle-settings.png');

              // The same section in English, then back to Arabic.
              await settingsWin.webContents.executeJavaScript("window.gbSettings.set('language','en')", true);
              await sleep(1600);
              const english = await settingsWin.webContents.executeJavaScript(
                "(function(){ var s = document.getElementById('section-autoMin'); if (!s) return { present: false }; s.scrollIntoView({ block: 'start' }); return { present: true, title: s.querySelector('h2').textContent, rows: [].slice.call(s.querySelectorAll('.row-label > div:first-child')).map(function(n){ return n.textContent; }), toggle: (s.querySelector('.toggle') || {}).textContent || '' }; })()",
                true
              );
              console.log('[idle] settings english', JSON.stringify(english));
              await sleep(700);
              await debug.capture(settingsWin.webContents, shotBase + '-idle-settings-en.png');
              await settingsWin.webContents.executeJavaScript("window.gbSettings.set('language','ar')", true);
              await sleep(600);
            }
          }
          if (process.env.GB_FOCUS_TEST) {
            const focus = require('./focus');
            const settings = require('./settings');
            const now = new Date();
            const day = now.getDay();
            const minutes = now.getHours() * 60 + now.getMinutes();
            const from = Math.max(0, minutes - 30);
            const to = Math.min(1439, minutes + 60);
            const pad = (value) => (value < 10 ? '0' + value : String(value));
            const spec = day + ':' + pad(Math.floor(from / 60)) + ':' + pad(from % 60) + '-' + pad(Math.floor(to / 60)) + ':' + pad(to % 60);
            console.log('[focus] window spec', spec);

            settings.set('focus', { enabled: false, sites: [], windows: [] });
            console.log('[focus] off by default', JSON.stringify(focus.status().enabled));
            focus.setSites('example.com, youtube.com');
            const added = focus.addWindow(spec);
            console.log('[focus] add window', JSON.stringify(added.ok), 'status', JSON.stringify(focus.status()));
            focus.setEnabled(true);

            const blocked = focus.decide('https://example.com/page');
            const allowed = focus.decide('https://wikipedia.org/');
            console.log('[focus] decide blocked', JSON.stringify(blocked), 'other site', JSON.stringify(allowed));

            const tab = entry.tabs.active();
            entry.tabs.load(tab, 'https://example.com');
            await new Promise((resolve) => setTimeout(resolve, 3500));
            const landed = await tab.webContents.executeJavaScript(
              "(function(){ return { href: location.href, title: document.getElementById('title') ? document.getElementById('title').textContent : document.title, body: document.getElementById('body') ? document.getElementById('body').textContent : '', until: document.getElementById('until') ? document.getElementById('until').textContent : '', off: document.getElementById('off') ? document.getElementById('off').textContent : '' }; })()",
              true
            );
            console.log('[focus] landed on', JSON.stringify(landed));
            await debug.capture(tab.webContents, shotBase + '-focus-blocked.png');

            // the block page can turn the mode off, and then the site opens
            await tab.webContents.executeJavaScript("(function(){ document.getElementById('off').click(); return true; })()", true);
            await new Promise((resolve) => setTimeout(resolve, 4000));
            console.log('[focus] after turning off: enabled', focus.status().enabled, 'tab url', tab.url);
            await debug.capture(tab.webContents, shotBase + '-focus-off.png');

            const win = require('./settings-window').open(entry);
            await new Promise((resolve) => setTimeout(resolve, 3500));
            if (win && !win.isDestroyed()) {
              const info = await win.webContents.executeJavaScript(
                "(function(){ var s = document.getElementById('section-focus'); if (!s) return { present: false }; s.scrollIntoView({ block: 'start' }); return { present: true, title: s.querySelector('h2').textContent, rows: [].slice.call(s.querySelectorAll('.row-label > div:first-child')).map(function(n){ return n.textContent; }) }; })()",
                true
              );
              console.log('[focus] settings', JSON.stringify(info));
              await new Promise((resolve) => setTimeout(resolve, 700));
              await debug.capture(win.webContents, shotBase + '-focus-settings.png');
            }
          }
          if (process.env.GB_READLATER_TEST) {
            const readLater = require('./read-later');
            const store = require('./store');
            const tab = entry.tabs.active();
            entry.tabs.load(tab, process.env.GB_READLATER_URL || 'http://127.0.0.1:8765/test/article.html');
            await new Promise((resolve) => setTimeout(resolve, 4500));
            // Saved through the same code path the share menu uses.
            const saved = await readLater.save(entry, tab);
            console.log('[rl] save', JSON.stringify(saved && { ok: saved.ok, error: saved.error, title: saved.item && saved.item.title, path: saved.item && saved.item.path }));

            const page = entry.tabs.create({ url: 'gb://readlater/', activate: true });
            await new Promise((resolve) => setTimeout(resolve, 2500));
            const listed = await page.webContents.executeJavaScript(
              "(function(){ return { title: document.getElementById('title').textContent, subtitle: document.getElementById('subtitle').textContent, items: document.querySelectorAll('.item').length, first: (document.querySelector('.item h2') || {}).textContent || '' }; })()",
              true
            );
            console.log('[rl] page', JSON.stringify(listed));
            await debug.capture(page.webContents, shotBase + '-readlater.png');

            const searchHit = await page.webContents.executeJavaScript(
              "(function(){ var q = document.getElementById('query'); q.value = 'calm browser'; q.dispatchEvent(new Event('input', { bubbles: true })); return true; })()",
              true
            );
            await new Promise((resolve) => setTimeout(resolve, 900));
            const hit = await page.webContents.executeJavaScript("(function(){ return document.querySelectorAll('.item').length; })()", true);
            const miss = await page.webContents.executeJavaScript(
              "(function(){ var q = document.getElementById('query'); q.value = 'zzzznothing'; q.dispatchEvent(new Event('input', { bubbles: true })); return true; })()",
              true
            );
            await new Promise((resolve) => setTimeout(resolve, 900));
            const missCount = await page.webContents.executeJavaScript("(function(){ return { items: document.querySelectorAll('.item').length, empty: document.getElementById('empty').textContent }; })()", true);
            console.log('[rl] search', searchHit, 'hits', hit, 'miss', JSON.stringify(missCount));

            const item = store.readLaterList()[0];
            if (item) {
              const opened = readLater.open(entry, item.id);
              await new Promise((resolve) => setTimeout(resolve, 2500));
              const offline = await entry.tabs.active().webContents.executeJavaScript(
                "(function(){ return { url: location.href, title: document.title, text: (document.body.innerText || '').slice(0, 80) }; })()",
                true
              );
              console.log('[rl] opened offline copy', JSON.stringify(opened && opened.ok), JSON.stringify(offline));
              await debug.capture(entry.tabs.active().webContents, shotBase + '-readlater-open.png');
              const removed = readLater.remove(item.id);
              console.log('[rl] remove', JSON.stringify(removed), 'left', store.readLaterList().length);
            }
          }
          if (process.env.GB_WORKSPACE_TEST) {
            const store = require('./store');
            const tab = entry.tabs.active();
            entry.tabs.load(tab, 'https://example.com');
            await new Promise((resolve) => setTimeout(resolve, 4000));
            entry.tabs.create({ url: 'https://example.org', activate: false });
            entry.tabs.create({ url: 'gb://start/', activate: false });
            await new Promise((resolve) => setTimeout(resolve, 3000));
            const saved = store.saveWorkspace({ name: 'Morning reading', tabs: require('./ipc').openTabsForTest ? [] : undefined });
            console.log('[ws] direct save', JSON.stringify(saved && saved.ok), saved && saved.workspace ? saved.workspace.tabs.length : 'n/a');

            const page = entry.tabs.create({ url: 'gb://workspaces/', activate: true });
            await new Promise((resolve) => setTimeout(resolve, 3000));
            const listed = await page.webContents.executeJavaScript(
              "(function(){ return { title: document.getElementById('title').textContent, cards: document.querySelectorAll('.card').length, names: [].slice.call(document.querySelectorAll('.card h2')).map(function(n){ return n.textContent; }), rows: document.querySelectorAll('.tabs li').length }; })()",
              true
            );
            console.log('[ws] page', JSON.stringify(listed));

            // save the current window's tabs through the page button
            await page.webContents.executeJavaScript(
              "(function(){ document.getElementById('name').value = 'Work'; document.getElementById('save').click(); return true; })()",
              true
            );
            await new Promise((resolve) => setTimeout(resolve, 1500));
            const afterSave = await page.webContents.executeJavaScript(
              "(function(){ return { cards: document.querySelectorAll('.card').length, names: [].slice.call(document.querySelectorAll('.card h2')).map(function(n){ return n.textContent; }) }; })()",
              true
            );
            console.log('[ws] after save from page', JSON.stringify(afterSave));
            await debug.capture(page.webContents, shotBase + '-workspaces.png');

            const list = store.workspaces();
            const work = list.find((item) => item.name === 'Work');
            console.log('[ws] work group tabs', work ? JSON.stringify(work.tabs.map((t) => t.url)) : 'missing');

            if (work) {
              const before = entry.tabs.tabs.size;
              const opened = store.findWorkspace(work.id);
              let created = 0;
              for (const item of opened.tabs) {
                entry.tabs.create({ url: item.url, activate: false });
                created += 1;
              }
              await new Promise((resolve) => setTimeout(resolve, 2500));
              console.log('[ws] open all created', created, 'tabs before', before, 'after', entry.tabs.tabs.size);

              const added = store.addTabToWorkspace(work.id, { url: 'https://example.net', title: 'Example Net' });
              const removedTab = store.removeTabFromWorkspace(work.id, 'https://example.org');
              const renamed = store.renameWorkspace(work.id, 'Work and research');
              console.log('[ws] add', added.ok, 'remove', removedTab.ok, 'rename', renamed.ok, 'count now', store.findWorkspace(work.id).tabs.length);
              await page.webContents.reload();
              await new Promise((resolve) => setTimeout(resolve, 2000));
              const refreshed = await page.webContents.executeJavaScript(
                "(function(){ return { names: [].slice.call(document.querySelectorAll('.card h2')).map(function(n){ return n.textContent; }), rows: document.querySelectorAll('.tabs li').length }; })()",
                true
              );
              console.log('[ws] page after edits', JSON.stringify(refreshed));
              await debug.capture(page.webContents, shotBase + '-workspaces-edit.png');
              const deleted = store.removeWorkspace(work.id);
              console.log('[ws] delete', deleted.ok, 'left', store.workspaces().length);
            }
          }
          if (process.env.GB_SHIELD2_TEST) {
            const settings = require('./settings');
            settings.set('dataSaver', false);
            settings.set('shieldsAllow', []);
            const lists = require('./filter-lists');
            const adblock = require('./adblock');
            console.log('[lists] before', JSON.stringify(lists.status()));
            const updated = await lists.update();
            console.log('[lists] update', JSON.stringify(updated));
            console.log('[lists] after', JSON.stringify(lists.status()));
            await adblock.reload();
            require('./cosmetic').reset();
            console.log('[lists] engines reloaded, ready', adblock.isReady());

            const tab = entry.tabs.active();
            entry.tabs.load(tab, process.env.GB_SHIELD_URL || 'http://127.0.0.1:8765/test/ads.html');
            await new Promise((resolve) => setTimeout(resolve, 5000));
            const blocked = adblock.blockedFor({ webContentsId: tab.webContents.id, limit: 10 });
            console.log('[lists] blocked rows', blocked.length, JSON.stringify(blocked.slice(0, 3)));
            console.log('[lists] tab counts', JSON.stringify(adblock.tabCounts(tab.webContents.id)));

            const host = '127.0.0.1';
            const page = entry.tabs.create({ url: 'gb://shields/?site=' + encodeURIComponent(host) + '&tab=' + encodeURIComponent(String(tab.webContents.id)), activate: true });
            await new Promise((resolve) => setTimeout(resolve, 3000));
            const panel = await page.webContents.executeJavaScript(
              "(function(){ return { title: document.getElementById('title').textContent, lists: document.getElementById('lists').textContent, rows: document.querySelectorAll('#rows tr').length, firstUrl: (document.querySelector('#rows td.url') || {}).textContent || '' }; })()",
              true
            );
            console.log('[lists] panel', JSON.stringify(panel));
            await debug.capture(page.webContents, shotBase + '-shields.png');

            if (blocked.length) {
              const target = blocked[0].url;
              const allowed = adblock.allowRequest(target);
              console.log('[lists] allow', JSON.stringify(allowed), 'list', JSON.stringify(adblock.allowList()));
              const mark = Date.now();
              entry.tabs.load(tab, process.env.GB_SHIELD_URL || 'http://127.0.0.1:8765/test/ads.html');
              await new Promise((resolve) => setTimeout(resolve, 4000));
              const after = adblock.blockedFor({ webContentsId: tab.webContents.id, limit: 20 });
              const fresh = after.filter((row) => row.at >= mark);
              console.log('[lists] after allowing one: fresh blocked rows', fresh.length, 'same url still blocked', fresh.some((row) => row.url === target), 'urls', JSON.stringify(fresh.map((row) => row.url)));
            }
          }
          if (process.env.GB_COSMETIC_PERF) {
            const settings = require('./settings');
            const adblock = require('./adblock');
            settings.set('dataSaver', false);
            const url = process.env.GB_COSMETIC_URL || 'http://127.0.0.1:8765/test/ads2.html';
            const tab = entry.tabs.active();
            const once = () => new Promise((resolve) => tab.webContents.once('did-finish-load', resolve));
            const measure = async (label, iterations) => {
              const times = [];
              for (let i = 0; i < iterations; i += 1) {
                const finished = once();
                const started = Date.now();
                entry.tabs.load(tab, url);
                await finished;
                times.push(Date.now() - started);
                await new Promise((resolve) => setTimeout(resolve, 600));
              }
              times.sort((a, b) => a - b);
              const median = times[Math.floor(times.length / 2)];
              console.log('[cosmetic-perf]', label, 'median', median, 'ms', 'all', JSON.stringify(times));
              return median;
            };
            settings.set('shields.ads', true);
            settings.set('shields.trackers', true);
            const withShields = await measure('shields on (network + element hiding)', 6);
            settings.set('shields.ads', false);
            settings.set('shields.trackers', false);
            await new Promise((resolve) => setTimeout(resolve, 500));
            const withoutShields = await measure('shields off', 6);
            settings.set('shields.ads', true);
            settings.set('shields.trackers', true);
            console.log('[cosmetic-perf] difference', withShields - withoutShields, 'ms');
          }
          if (process.env.GB_COSMETIC_TEST) {
            const settings = require('./settings');
            settings.set('dataSaver', false);
            const tab = entry.tabs.active();
            entry.tabs.load(tab, process.env.GB_COSMETIC_URL || 'http://127.0.0.1:8765/test/ads2.html');
            await new Promise((resolve) => setTimeout(resolve, 5000));
            const before = await tab.webContents.executeJavaScript(
              "(function(){ function vis(id){ var n = document.getElementById(id); if (!n) return 'missing'; var s = getComputedStyle(n); return s.display + '/' + s.visibility; } var ads = document.querySelector('.adsbygoogle'); return { ad160: vis('AD_160'), adBanner: vis('ad-banner-top'), adsbygoogle: ads ? getComputedStyle(ads).display : 'missing', content: vis('content'), rules: document.styleSheets.length }; })()",
              true
            );
            console.log('[cosmetic] computed', JSON.stringify(before));
            const applied = entry.tabs.applyCosmetic(tab);
            await new Promise((resolve) => setTimeout(resolve, 1200));
            const after = await tab.webContents.executeJavaScript(
              "(function(){ function vis(id){ var n = document.getElementById(id); if (!n) return 'missing'; var s = getComputedStyle(n); return s.display + '/' + s.visibility; } var ads = document.querySelector('.adsbygoogle'); return { ad160: vis('AD_160'), adBanner: vis('ad-banner-top'), adsbygoogle: ads ? getComputedStyle(ads).display : 'missing', content: vis('content') }; })()",
              true
            );
            console.log('[cosmetic] applied', JSON.stringify(applied), 'now', JSON.stringify(after));
            const started = Date.now();
            const css = require('./cosmetic').stylesFor('https://www.example.com/x');
            console.log('[cosmetic] stylesheet bytes', css.length, 'built in', Date.now() - started, 'ms', 'status', JSON.stringify(require('./cosmetic').status()));
            await debug.capture(tab.webContents, shotBase + '-cosmetic.png');
          }
          if (process.env.GB_SHIELD_TEST) {
            const adblock = require('./adblock');
            const settings = require('./settings');
            settings.set('dataSaver', false);
            const tab = entry.tabs.active();
            const before = adblock.stateFor('127.0.0.1');
            console.log('[shield] dataSaver now', settings.get('dataSaver'));
            entry.tabs.load(tab, process.env.GB_SHIELD_URL || 'file:///workspace/sameh-browser/test/ads.html');
            await new Promise((resolve) => setTimeout(resolve, 5000));
            const after = adblock.stateFor('127.0.0.1');
            const totals = adblock.stats();
            console.log('[shield] before', JSON.stringify(before.blocked), 'after', JSON.stringify(after.blocked), 'total', totals.total);
            const site = adblock.stateFor('127.0.0.1', tab.webContents.id);
            console.log('[shield] site state', JSON.stringify({ ready: site.ready, ads: site.blocked, global: site.global }));
            await debug.capture(tab.webContents, shotBase + '-shield.png');
          }
          if (process.env.GB_EDIT_TEST) {
            const writer = require('./office-write');
            const officeParser = require('./office');
            const tab = entry.tabs.active();
            entry.tabs.load(tab, 'gb://office/?file=' + encodeURIComponent('/workspace/sameh-browser/test/sample.docx'));
            await new Promise((resolve) => setTimeout(resolve, 3500));
            await tab.webContents.executeJavaScript("(function(){ document.getElementById('edit').click(); return true; })()", true);
            await new Promise((resolve) => setTimeout(resolve, 900));
            const editState = await tab.webContents.executeJavaScript(
              "(function(){ var b = document.getElementById('banner').textContent; var nodes = document.querySelectorAll('[data-paragraph]'); if (nodes.length) { nodes[2].textContent = 'Edited inside GB.'; } return { banner: b.slice(0, 50), editable: nodes.length, saveVisible: !document.getElementById('save').hidden }; })()",
              true
            );
            console.log('[edit] docx state', JSON.stringify(editState));
            const docxEdits = await tab.webContents.executeJavaScript(
              "(function(){ var out = []; document.querySelectorAll('[data-paragraph]').forEach(function(n){ if (n.textContent !== n.dataset.original) out.push({ index: Number(n.dataset.paragraph), text: n.textContent }); }); return out; })()",
              true
            );
            console.log('[edit] docx edits', JSON.stringify(docxEdits));
            await debug.capture(tab.webContents, shotBase + '-edit-docx.png');
            const savedDocx = writer.saveCopy('/workspace/sameh-browser/test/sample.docx', '/tmp/edit-test.docx', docxEdits);
            const reread = officeParser.parseFile('/tmp/edit-test.docx');
            console.log('[edit] docx saved', JSON.stringify(savedDocx), 'text now', JSON.stringify(reread.blocks.filter((b) => b.type === 'paragraph' || b.type === 'heading').map((b) => b.text)));

            const sheet = entry.tabs.create({ url: 'gb://office/?file=' + encodeURIComponent('/workspace/sameh-browser/test/sample.xlsx'), activate: true });
            await new Promise((resolve) => setTimeout(resolve, 3000));
            await sheet.webContents.executeJavaScript("(function(){ document.getElementById('edit').click(); return true; })()", true);
            await new Promise((resolve) => setTimeout(resolve, 900));
            const cellCount = await sheet.webContents.executeJavaScript(
              "(function(){ var cells = document.querySelectorAll('td[data-ref]'); for (var i=0;i<cells.length;i++){ if (cells[i].dataset.ref === 'B2') cells[i].textContent = '4321'; } return [].slice.call(document.querySelectorAll('[contenteditable]')).length; })()",
              true
            );
            const xlsxEdits = await sheet.webContents.executeJavaScript(
              "(function(){ var out = []; document.querySelectorAll('td[data-ref]').forEach(function(c){ if (c.textContent !== c.dataset.original) out.push({ sheet: 0, ref: c.dataset.ref, value: c.textContent }); }); return out; })()",
              true
            );
            console.log('[edit] xlsx cells editable', cellCount, 'edits', JSON.stringify(xlsxEdits));
            await debug.capture(sheet.webContents, shotBase + '-edit-xlsx.png');
            const savedXlsx = writer.saveCopy('/workspace/sameh-browser/test/sample.xlsx', '/tmp/edit-test.xlsx', xlsxEdits);
            const rereadXlsx = officeParser.parseFile('/tmp/edit-test.xlsx');
            console.log('[edit] xlsx saved', JSON.stringify(savedXlsx), 'rows now', JSON.stringify(rereadXlsx.sheets[0].rows));
          }
          if (process.env.GB_OFFICE_TEST) {
            const tab = entry.tabs.active();
            if (tab) entry.tabs.load(tab, 'file:///workspace/sameh-browser/test/sample.docx');
            await new Promise((resolve) => setTimeout(resolve, 4000));
            console.log('[office] docx tab url', entry.tabs.active().url);
            const docx = await entry.tabs.active().webContents.executeJavaScript(
              "(function(){ return { name: document.getElementById('name').textContent, kind: document.getElementById('kind').textContent, banner: document.getElementById('banner').textContent.slice(0, 60), headings: [].slice.call(document.querySelectorAll('.doc-heading')).map(function(n){ return n.textContent; }), lists: document.querySelectorAll('.doc-list').length, rows: document.querySelectorAll('.doc-table tr').length }; })()",
              true
            );
            console.log('[office] docx', JSON.stringify(docx));
            await debug.capture(entry.tabs.active().webContents, shotBase + '-office-docx.png');
            const sheet = entry.tabs.create({ url: 'gb://office/?file=' + encodeURIComponent('/workspace/sameh-browser/test/sample.xlsx'), activate: true });
            await new Promise((resolve) => setTimeout(resolve, 3000));
            const xlsx = await sheet.webContents.executeJavaScript(
              "(function(){ return { name: document.getElementById('name').textContent, kind: document.getElementById('kind').textContent, tabs: [].slice.call(document.querySelectorAll('.sheet-tab')).map(function(n){ return n.textContent; }), cells: [].slice.call(document.querySelectorAll('.doc-table tr')).slice(0,3).map(function(r){ return [].slice.call(r.children).map(function(c){ return c.textContent; }).join(' | '); }) }; })()",
              true
            );
            console.log('[office] xlsx', JSON.stringify(xlsx));
            await debug.capture(sheet.webContents, shotBase + '-office-xlsx.png');
            const second = await sheet.webContents.executeJavaScript("(function(){ var t = document.querySelectorAll('.sheet-tab')[1]; if (t) t.click(); return true; })()", true);
            await new Promise((resolve) => setTimeout(resolve, 800));
            const after = await sheet.webContents.executeJavaScript("(function(){ return [].slice.call(document.querySelectorAll('.doc-table td')).map(function(c){ return c.textContent; }).slice(0,3); })()", true);
            console.log('[office] second sheet', second, JSON.stringify(after));
            await debug.capture(sheet.webContents, shotBase + '-office-xlsx-sheet2.png');
          }
          if (process.env.GB_SHARE_TEST) {
            const first = entry.tabs.active();
            if (first) entry.tabs.load(first, 'https://example.com');
            await new Promise((resolve) => setTimeout(resolve, 5000));
            const share = entry.tabs.create({ url: 'gb://share/?url=' + encodeURIComponent('https://example.com') + '&title=' + encodeURIComponent('Example Domain'), activate: true });
            await new Promise((resolve) => setTimeout(resolve, 3000));
            const info = await share.webContents.executeJavaScript(
              "(function(){ var c = document.getElementById('qr'); var ctx = c.getContext('2d'); var data = ctx.getImageData(0,0,c.width,c.height).data; var dark = 0; for (var i=0;i<data.length;i+=4){ if (data[i] < 128) dark++; } return { title: document.getElementById('title').textContent, url: document.getElementById('url').textContent, note: document.getElementById('qrNote').textContent, darkPixels: dark, hasQr: !!window.GBQR }; })()",
              true
            );
            console.log('[share] panel', JSON.stringify(info));
            await debug.capture(share.webContents, shotBase + '-share.png');
          }
          if (process.env.GB_PDF_TEST) {
            const tab = entry.tabs.active();
            const pdfUrl = 'file:///workspace/sameh-browser/test/sample.pdf';
            if (tab) entry.tabs.load(tab, pdfUrl);
            await new Promise((resolve) => setTimeout(resolve, 6000));
            const info = await tab.webContents.executeJavaScript(
              "(function(){ return { url: location.href, contentType: document.contentType, hasEmbed: !!document.querySelector('embed'), bodyChildren: document.body ? document.body.children.length : 0 }; })()",
              true
            ).catch((err) => ({ error: String(err && err.message) }));
            console.log('[pdf] tab', JSON.stringify(info));
            console.log('[pdf] plugins enabled', JSON.stringify(tab.webContents.getLastWebPreferences ? (tab.webContents.getLastWebPreferences() || {}).plugins : 'n/a'));
            await debug.capture(tab.webContents, shotBase + '-pdf-view.png');
            const printed = await tab.webContents.printToPDF({ printBackground: true, preferCSSPageSize: true });
            require('fs').writeFileSync('/tmp/pdf-saved.pdf', printed);
            console.log('[pdf] printToPDF bytes', printed.length);
            console.log('[pdf] active url for share', tab.url);
            await debug.capture(entry.win.webContents, shotBase + '-pdf-chrome.png');
          }
          if (process.env.GB_GLASS_TEST) {
            const transparency = require('./transparency');
            const settings = require('./settings');
            const perfProbe = require('./perf-probe');
            console.log('[glass] status', JSON.stringify(transparency.status()));

            settings.set('transparency.chromeAlpha', 55);
            let payload = browserWindows.broadcastTheme();
            floating.broadcastTheme(payload);
            require('./settings-window').broadcastTheme(payload);
            await new Promise((resolve) => setTimeout(resolve, 1800));
            const chrome = await entry.win.webContents.executeJavaScript(
              "(function(){ var cs = getComputedStyle(document.documentElement); return { bg: cs.getPropertyValue('--bg').trim(), surface: cs.getPropertyValue('--surface').trim(), glass: document.documentElement.dataset.glass }; })()",
              true
            );
            console.log('[glass] chrome tokens at 55%', JSON.stringify(chrome));
            await debug.capture(entry.win.webContents, shotBase + '-glass-chrome.png');

            settings.set('transparency.pageDim', 30);
            const dim = entry.tabs.applyPageDim();
            await new Promise((resolve) => setTimeout(resolve, 1500));
            console.log('[glass] page dim applied', JSON.stringify(dim));
            await debug.capture(entry.tabs.active().webContents, shotBase + '-glass-page.png');

            // Numbers: solid versus translucent chrome plus a dimmed page.
            settings.set('transparency.chromeAlpha', 100);
            settings.set('transparency.pageDim', 0);
            payload = browserWindows.broadcastTheme();
            entry.tabs.applyPageDim();
            await new Promise((resolve) => setTimeout(resolve, 900));
            const solid = await perfProbe.run(entry, { url: process.env.GB_PERF_URL || 'gb://start/', iterations: 8, switches: 8 });
            console.log('[glass] solid', JSON.stringify({ load: solid.loadMedian, dcl: solid.dclMedian, switch: solid.switchMedian }));

            settings.set('transparency.chromeAlpha', 55);
            settings.set('transparency.pageDim', 30);
            payload = browserWindows.broadcastTheme();
            floating.broadcastTheme(payload);
            require('./settings-window').broadcastTheme(payload);
            entry.tabs.applyPageDim();
            await new Promise((resolve) => setTimeout(resolve, 900));
            const glassy = await perfProbe.run(entry, { url: process.env.GB_PERF_URL || 'gb://start/', iterations: 8, switches: 8 });
            console.log('[glass] translucent', JSON.stringify({ load: glassy.loadMedian, dcl: glassy.dclMedian, switch: glassy.switchMedian }));

            const win = require('./settings-window').open(entry);
            await new Promise((resolve) => setTimeout(resolve, 3500));
            if (win && !win.isDestroyed()) {
              const info = await win.webContents.executeJavaScript(
                "(function(){ var s = document.getElementById('section-transparency'); if (!s) return { present: false }; s.scrollIntoView({ block: 'start' }); return { present: true, title: s.querySelector('h2').textContent, rows: [].slice.call(s.querySelectorAll('.row-label > div:first-child')).map(function(n){ return n.textContent; }), hints: [].slice.call(s.querySelectorAll('.row-hint')).map(function(n){ return n.textContent.slice(0, 70); }) }; })()",
                true
              );
              console.log('[glass] settings', JSON.stringify(info));
              await new Promise((resolve) => setTimeout(resolve, 800));
              await debug.capture(win.webContents, shotBase + '-glass-settings.png');
            }
            settings.set('transparency.chromeAlpha', 100);
            settings.set('transparency.pageDim', 0);
          }
          if (process.env.GB_THEME_TEST) {
            const themes = require('./themes');
            const tab = entry.tabs.active();
            if (tab) entry.tabs.load(tab, 'gb://start/');
            for (const theme of themes.list()) {
              themes.setActive(theme.id);
              const payload = browserWindows.broadcastTheme();
              floating.broadcastTheme(payload);
              require('./settings-window').broadcastTheme(payload);
              await new Promise((resolve) => setTimeout(resolve, 2200));
              const info = await entry.tabs.active().webContents.executeJavaScript(
                "(function(){ var cs = getComputedStyle(document.body); return { font: cs.fontFamily.slice(0, 40), bg: cs.backgroundColor, accent: getComputedStyle(document.documentElement).getPropertyValue('--accent').trim(), pattern: document.body.classList.contains('has-pattern'), dir: document.documentElement.dir }; })()",
                true
              );
              console.log('[theme]', theme.id, JSON.stringify(info));
              await debug.capture(entry.tabs.active().webContents, shotBase + '-theme-' + theme.id + '.png');
            }
            themes.setActive('modern');
            const back = browserWindows.broadcastTheme();
            floating.broadcastTheme(back);
            require('./settings-window').broadcastTheme(back);
            const win = require('./settings-window').open(entry);
            await new Promise((resolve) => setTimeout(resolve, 3500));
            if (win && !win.isDestroyed()) {
              const swatches = await win.webContents.executeJavaScript(
                "(function(){ var s = document.getElementById('section-appearance'); if (s) s.scrollIntoView({ block: 'start' }); return [].slice.call(document.querySelectorAll('.swatch')).map(function(b){ return b.textContent.trim(); }); })()",
                true
              );
              console.log('[theme] swatches', JSON.stringify(swatches));
              await new Promise((resolve) => setTimeout(resolve, 700));
              await debug.capture(win.webContents, shotBase + '-themes-settings.png');
            }
          }
          if (process.env.GB_PERF_TEST) {
            const perfProbe = require('./perf-probe');
            const themes = require('./themes');
            const ids = process.env.GB_PERF_THEMES ? process.env.GB_PERF_THEMES.split(',') : themes.list().map((t) => t.id);
            const iterations = Number(process.env.GB_PERF_ITERATIONS || 4);
            for (const id of ids) {
              themes.setActive(id);
              const payload = browserWindows.broadcastTheme();
              floating.broadcastTheme(payload);
              require('./settings-window').broadcastTheme(payload);
              await new Promise((resolve) => setTimeout(resolve, 800));
              const result = await perfProbe.run(entry, { url: process.env.GB_PERF_URL || 'gb://start/', iterations, switches: Number(process.env.GB_PERF_SWITCHES || 8) });
              console.log('[perf] theme=' + id, JSON.stringify(result));
            }
          }
          if (process.env.GB_LOCK_TEST) {
            const lock = require('./lock');
            const lockWindow = require('./lock-window');
            const { BrowserWindow, powerMonitor } = require('electron');
            const set = lock.setPassword('secret123', 1);
            console.log('[lock] setPassword', JSON.stringify(set));
            console.log('[lock] status', JSON.stringify(lock.status()));
            lockWindow.start();
            await new Promise((resolve) => setTimeout(resolve, 2500));
            const lockWin = lockWindow.current();
            console.log('[lock] lock window', !!lockWin, 'visible', lockWin ? lockWin.isVisible() : null);
            console.log('[lock] browser windows visible', BrowserWindow.getAllWindows().filter((w) => w !== lockWin).map((w) => w.isVisible()));
            console.log('[lock] system idle seconds', powerMonitor.getSystemIdleTime());
            if (lockWin) {
              const page = lockWin.webContents;
              const screen = await page.executeJavaScript(
                "(function(){ return { title: document.getElementById('title').textContent, subtitle: document.getElementById('subtitle').textContent, note: document.getElementById('note').textContent.slice(0, 80), reset: document.getElementById('reset').textContent.slice(0, 90), unlock: document.getElementById('unlock').textContent }; })()",
                true
              );
              console.log('[lock] screen text', JSON.stringify(screen));
              await debug.capture(page, shotBase + '-lock-screen.png');
              await page.executeJavaScript("(function(){ document.getElementById('password').value = 'wrong-one'; document.getElementById('form').dispatchEvent(new Event('submit', { cancelable: true })); return true; })()", true);
              await new Promise((resolve) => setTimeout(resolve, 1500));
              const wrong = await page.executeJavaScript(
                "(function(){ return { error: document.getElementById('error').textContent, hidden: document.getElementById('error').hidden, disabled: document.getElementById('unlock').disabled }; })()",
                true
              );
              console.log('[lock] wrong password', JSON.stringify(wrong), 'failures', lock.status().failures);
              await debug.capture(page, shotBase + '-lock-wrong.png');
              const unlock = await page.executeJavaScript(
                "(function(){ document.getElementById('password').value = 'secret123'; document.getElementById('form').dispatchEvent(new Event('submit', { cancelable: true })); return true; })()",
                true
              );
              console.log('[lock] submitted correct password', unlock);
              await new Promise((resolve) => setTimeout(resolve, 2500));
            }
            console.log('[lock] after unlock: lock window', !!lockWindow.current(), 'windows visible', BrowserWindow.getAllWindows().map((w) => ({ visible: w.isVisible(), title: w.getTitle() })));
            // Idle re-lock: a fifth of a minute, so the 15s watch has something
            // to catch without waiting a real minute.
            lock.setIdle(0.2);
            console.log('[lock] idle minutes now', lock.status().idleMinutes, 'system idle', powerMonitor.getSystemIdleTime());
            lockWindow.startIdleWatch();
            await new Promise((resolve) => setTimeout(resolve, 18000));
            console.log('[lock] after idle watch: locked', lock.status().locked, 'lock window', !!lockWindow.current());
            if (lockWindow.current()) await debug.capture(lockWindow.current().webContents, shotBase + '-lock-idle.png');
            const second = lockWindow.current() ? await lockWindow.current().webContents.executeJavaScript("(function(){ document.getElementById('password').value = 'secret123'; document.getElementById('form').dispatchEvent(new Event('submit', { cancelable: true })); return true; })()", true) : null;
            await new Promise((resolve) => setTimeout(resolve, 2000));
            console.log('[lock] second unlock', second, 'locked', lock.status().locked, 'lock window', !!lockWindow.current());
            const cleared = lock.disable('secret123');
            console.log('[lock] disable', JSON.stringify(cleared));
            const settingsWin = require('./settings-window').open(entry);
            await new Promise((resolve) => setTimeout(resolve, 3500));
            if (settingsWin && !settingsWin.isDestroyed()) {
              const info = await settingsWin.webContents.executeJavaScript(
                "(function(){ var s = document.getElementById('section-lock'); if (!s) return { present: false }; s.scrollIntoView({ block: 'start' }); return { present: true, title: s.querySelector('h2').textContent, rows: [].slice.call(s.querySelectorAll('.row-label > div:first-child')).map(function(n){ return n.textContent; }), note: s.querySelector('p.section-hint:last-of-type') ? s.querySelector('p.section-hint:last-of-type').textContent.slice(0, 60) : '' }; })()",
                true
              );
              console.log('[lock] settings section', JSON.stringify(info));
              await new Promise((resolve) => setTimeout(resolve, 800));
              await debug.capture(settingsWin.webContents, shotBase + '-lock-settings.png');
            }
          }
          if (process.env.GB_ASSIST_TEST) {
            const assistant = require('./assistant');
            const settings = require('./settings');
            settings.set('assistant', {
              endpoint: process.env.GB_ASSIST_ENDPOINT || 'http://127.0.0.1:8799/v1',
              model: process.env.GB_ASSIST_MODEL || 'stub-model',
              hidden: false,
            });
            const stored = assistant.setKey(process.env.GB_ASSIST_KEY || 'test-key-123');
            const memory = stored && stored.ok ? null : assistant.setKeyInMemory(process.env.GB_ASSIST_KEY || 'test-key-123');
            console.log('[assistant] status', JSON.stringify(assistant.status()), 'setKey', JSON.stringify(stored), 'memory', JSON.stringify(memory));
            const tab = entry.tabs.active();
            if (tab) entry.tabs.load(tab, 'file:///workspace/sameh-browser/test/article.html');
            await new Promise((resolve) => setTimeout(resolve, 6000));
            const opened = entry.tabs.openPanel();
            await new Promise((resolve) => setTimeout(resolve, 3000));
            console.log('[assistant] openPanel', JSON.stringify(opened), 'panelWidth', entry.tabs.panelWidth, 'bounds', JSON.stringify(entry.tabs.panelView && entry.tabs.panelView.getBounds()));
            const panel = entry.tabs.panelView.webContents;
            const panelState = await panel.executeJavaScript(
              "(function(){ return { title: document.getElementById('title').textContent, setupHidden: document.getElementById('setup').hidden, actionsHidden: document.getElementById('actions').hidden, summarize: document.getElementById('summarize').textContent, note: document.getElementById('note').textContent.slice(0, 60) }; })()",
              true
            );
            console.log('[assistant] panel state', JSON.stringify(panelState));
            await debug.capture(panel, shotBase + '-assistant-panel.png');
            const clickResult = await panel.executeJavaScript(
              "(function(){ document.getElementById('summarize').click(); return true; })()",
              true
            );
            console.log('[assistant] clicked summarize', clickResult);
            await new Promise((resolve) => setTimeout(resolve, 4000));
            const answer = await panel.executeJavaScript(
              "(function(){ return { label: document.getElementById('output-label').textContent, text: document.getElementById('answer').textContent.slice(0, 300), isError: document.getElementById('answer').classList.contains('error'), disabled: document.getElementById('summarize').disabled }; })()",
              true
            );
            console.log('[assistant] answer', JSON.stringify(answer));
            await debug.capture(panel, shotBase + '-assistant-answer.png');
            await panel.executeJavaScript("(function(){ document.getElementById('question').value = 'What is this page about?'; document.getElementById('ask').click(); return true; })()", true);
            await new Promise((resolve) => setTimeout(resolve, 4000));
            const asked = await panel.executeJavaScript(
              "(function(){ return { label: document.getElementById('output-label').textContent, text: document.getElementById('answer').textContent.slice(0, 200) }; })()",
              true
            );
            console.log('[assistant] ask', JSON.stringify(asked));
            await debug.capture(entry.win.webContents, shotBase + '-assistant-chrome.png');
            const pageBounds = entry.tabs.active().view.getBounds();
            console.log('[assistant] page bounds with panel', JSON.stringify(pageBounds));
            entry.tabs.closePanel();
            await new Promise((resolve) => setTimeout(resolve, 1200));
            console.log('[assistant] closed panelWidth', entry.tabs.panelWidth, 'page bounds', JSON.stringify(entry.tabs.active().view.getBounds()));
            const settingsWindow = require('./settings-window');
            const win = settingsWindow.open(entry);
            await new Promise((resolve) => setTimeout(resolve, 3500));
            if (win && !win.isDestroyed()) {
              const sectionInfo = await win.webContents.executeJavaScript(
                "(function(){ var s = document.getElementById('section-assistant'); if (!s) return { present: false }; s.scrollIntoView({ block: 'start' }); var rows = [].slice.call(s.querySelectorAll('.row-label > div:first-child')).map(function(n){ return n.textContent; }); return { present: true, title: s.querySelector('h2').textContent, rows: rows }; })()",
                true
              );
              console.log('[assistant] settings section', JSON.stringify(sectionInfo));
              await new Promise((resolve) => setTimeout(resolve, 900));
              await debug.capture(win.webContents, shotBase + '-assistant-settings.png');
            }
          }
          if (process.env.GB_READER_TEST) {
            const tab = entry.tabs.active();
            if (tab) entry.tabs.load(tab, 'file:///workspace/sameh-browser/test/article.html');
            await new Promise((resolve) => setTimeout(resolve, 6000));
            const state = entry.tabs.state();
            const info = state.tabs.find((item) => item.id === entry.tabs.activeId);
            console.log('[reader] available', info && info.readerAvailable);
            entry.tabs.active().webContents.send('reader:command', { action: 'toggle', settings: { fontSize: 20, width: 'normal', theme: 'light' } });
            await new Promise((resolve) => setTimeout(resolve, 2500));
            const open = await entry.tabs.active().webContents.executeJavaScript(
              "(function(){ const r = document.getElementById('gb-reader-root'); return r ? { present: true, title: r.querySelector('h1').textContent, paragraphs: r.querySelectorAll('p').length, img: !!r.querySelector('img'), url: r.querySelector('div span') ? '' : '' } : { present: false }; })()",
              true
            );
            console.log('[reader] overlay', JSON.stringify(open));
            await debug.capture(entry.tabs.active().webContents, shotBase + '-reader.png');
            entry.tabs.active().webContents.send('reader:command', { action: 'close' });
            await new Promise((resolve) => setTimeout(resolve, 1200));
            const closed = await entry.tabs.active().webContents.executeJavaScript("!document.getElementById('gb-reader-root')", true);
            console.log('[reader] closed cleanly', closed);
          }
          if (process.env.GB_SPLIT_TEST) {
            const first = entry.tabs.active();
            if (first) entry.tabs.load(first, 'https://example.com');
            await new Promise((resolve) => setTimeout(resolve, 5000));
            const second = entry.tabs.create({ url: 'gb://start/', activate: false });
            await new Promise((resolve) => setTimeout(resolve, 3000));
            const result = entry.tabs.setSplit(second.id);
            entry.tabs.setSplitRatio(0.62);
            await new Promise((resolve) => setTimeout(resolve, 2500));
            const a = entry.tabs.tabs.get(entry.tabs.activeId);
            const b = entry.tabs.tabs.get(entry.tabs.splitId);
            console.log('[split] setSplit', JSON.stringify(result), 'splitId', entry.tabs.splitId, 'ratio', entry.tabs.splitRatio);
            console.log('[split] bounds', JSON.stringify({ left: a && a.view.getBounds(), right: b && b.view.getBounds(), divider: entry.tabs.splitView && entry.tabs.splitView.getBounds() }));
            await debug.capture(entry.win.webContents, shotBase + '-split-chrome.png');
            if (a && a.webContents) await debug.capture(a.webContents, shotBase + '-split-left.png');
            if (b && b.webContents) await debug.capture(b.webContents, shotBase + '-split-right.png');
            if (entry.tabs.splitView) {
              await debug.capture(entry.tabs.splitView.webContents, shotBase + '-split-divider.png');
              await entry.tabs.splitView.webContents.executeJavaScript(
                "(function(){ const g = document.getElementById('gutter'); g.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, screenX: 794 })); window.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, screenX: 900 })); window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true })); return true; })()",
                true
              );
              await new Promise((resolve) => setTimeout(resolve, 700));
              console.log('[split] after drag ratio', entry.tabs.splitRatio, JSON.stringify(entry.tabs.tabs.get(entry.tabs.splitId).view.getBounds()));
            }
            entry.tabs.clearSplit();
            await new Promise((resolve) => setTimeout(resolve, 1500));
            const after = entry.tabs.tabs.get(entry.tabs.activeId);
            console.log('[split] after close', JSON.stringify({ splitId: entry.tabs.splitId, active: after && after.view.getBounds() }));
          }
          if (process.env.GB_SHOTS_TEST) {
            store.addBookmark({ url: 'https://github.com/gbsameh/GB', title: 'GB on GitHub' });
            store.addBookmark({ url: 'https://news.ycombinator.com', title: 'Hacker News' });
            store.addBookmark({ url: 'https://developer.mozilla.org', title: 'MDN Web Docs' });
            store.historyAdd({ url: 'https://example.com', title: 'Example Domain' });
            store.historyAdd({ url: 'https://www.wikipedia.org', title: 'Wikipedia' });
            downloadQueue.add({
              url: 'http://127.0.0.1:8765/test/site/clip.mp4',
              quality: 'best',
              title: 'clip.mp4',
              sourcePage: 'http://127.0.0.1:8765/test/site/',
            });
            await new Promise((resolve) => setTimeout(resolve, 7000));

            const shot = async (tab, name) => {
              await debug.capture(entry.win.webContents, shotBase + '-' + name + '-chrome.png');
              if (tab && tab.webContents) await debug.capture(tab.webContents, shotBase + '-' + name + '-page.png');
            };

            const startTab = entry.tabs.create({ url: 'gb://start/', activate: true });
            await new Promise((resolve) => setTimeout(resolve, 3000));
            await shot(startTab, '1start');

            const pageTab = entry.tabs.create({ url: 'https://example.com', activate: true });
            await new Promise((resolve) => setTimeout(resolve, 7000));
            await shot(pageTab, '2page');

            const dlTab = entry.tabs.create({ url: 'gb://downloads/', activate: true });
            await new Promise((resolve) => setTimeout(resolve, 3000));
            await shot(dlTab, '3downloads');
            console.log('[shots] queue', JSON.stringify(downloadQueue.state().items.map((i) => ({ t: i.title, s: i.status }))));

            require('./settings-window').open(entry);
            await new Promise((resolve) => setTimeout(resolve, 4000));
            const settingsWin = require('./settings-window').current();
            if (settingsWin) {
              settingsWin.setSize(1280, 840);
              await new Promise((resolve) => setTimeout(resolve, 1200));
              debug.attach(settingsWin.webContents, 'settings');
              await debug.capture(settingsWin.webContents, shotBase + '-4settings.png');
            } else {
              console.log('[shots] settings window missing');
            }
            console.log('[shots] done');
          }
          if (process.env.GB_QUEUE_TEST) {
            downloadQueue.add({ url: 'http://127.0.0.1:8765/test/site/clip.mp4', quality: 'best', title: 'clip.mp4', sourcePage: 'http://127.0.0.1:8765/test/site/' });
            downloadQueue.add({ url: 'http://127.0.0.1:8765/test/site/clip.mp4?second=1', quality: '720', title: 'second item', sourcePage: 'http://127.0.0.1:8765/test/site/' });
            const page = entry.tabs.create({ url: 'gb://downloads/', activate: true });
            await new Promise((resolve) => setTimeout(resolve, 9000));
            const snapshot = downloadQueue.state();
            console.log('[queue]', JSON.stringify({ active: snapshot.active, finished: snapshot.finished, failed: snapshot.failed, queued: snapshot.queued, items: snapshot.items.map((i) => ({ title: i.title, status: i.status, percent: i.percent })) }));
            if (page && page.webContents) await debug.capture(page.webContents, shotBase + '-downloads.png');
          }
          if (process.env.GB_TRANSLATE_TEST) {
            const tab = entry.tabs.active();
            await new Promise((resolve) => setTimeout(resolve, 1500));
            const before = await tab.webContents.executeJavaScript('document.body.innerText', true);
            tab.webContents.send('translate:command', { action: 'translate' });
            await new Promise((resolve) => setTimeout(resolve, 6000));
            const after = await tab.webContents.executeJavaScript('document.body.innerText', true);
            await debug.capture(tab.webContents, shotBase + '-translated.png');
            tab.webContents.send('translate:command', { action: 'restore' });
            await new Promise((resolve) => setTimeout(resolve, 1200));
            const restored = await tab.webContents.executeJavaScript('document.body.innerText', true);
            console.log('[translate] before', JSON.stringify(before.slice(0, 90)));
            console.log('[translate] after ', JSON.stringify(after.slice(0, 120)));
            console.log('[translate] restore same:', restored === before);
          }
          if (process.env.GB_VAULT_TEST) {
            await new Promise((resolve) => setTimeout(resolve, 1500));
            const tab = entry.tabs.active();
            const submitted = await tab.webContents.executeJavaScript(
              "(() => { const f = document.getElementById('f'); if (!f) return 'no-form'; const u = f.querySelector('input[type=text]'); const p = f.querySelector('input[type=password]'); u.value = 'sameh'; p.value = 'secret123'; f.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); return 'submitted'; })()",
              true
            );
            console.log('[vault] form', submitted);
            await new Promise((resolve) => setTimeout(resolve, 1500));
            const notice = await entry.win.webContents.executeJavaScript(
              "({hidden: document.getElementById('notice').hidden, text: document.getElementById('notice-text').textContent, action: document.getElementById('notice-action').textContent})",
              true
            );
            console.log('[vault] notice', JSON.stringify(notice));
            console.log('[vault] status', JSON.stringify(require('./vault').status()));
            await debug.capture(entry.win.webContents, shotBase + '-vault.png');
          }
          if (process.env.GB_STORE_TEST) {
            const active = entry.tabs.active();
            if (active) entry.tabs.load(active, 'file:///workspace/sameh-browser/test/images.html');
            await new Promise((resolve) => setTimeout(resolve, 3500));
            store.addBookmark({ url: 'https://example.com/', title: 'Example Domain' });
            store.addFolder('Work');
            const pages = ['gb://bookmarks/', 'gb://history/'];
            for (const page of pages) {
              const created = entry.tabs.create({ url: page, activate: true });
              await new Promise((resolve) => setTimeout(resolve, 2500));
              const shot = shotBase + '-' + (page.includes('bookmarks') ? 'bookmarks' : 'history') + '.png';
              if (created && created.webContents) await debug.capture(created.webContents, shot);
            }
            console.log('[store] stats', JSON.stringify(store.stats()));
            console.log('[store] history', JSON.stringify(store.historyList({ limit: 3 }).map((item) => ({ url: item.url, title: item.title }))));
          }
          if (process.env.GB_TOOLS_TEST) {
            const pending = tools.ensure();
            await new Promise((resolve) => setTimeout(resolve, 3000));
            await debug.capture(entry.win.webContents, shotBase + '-tools.png');
            const st = await pending;
            console.log('[tools] status', JSON.stringify({ status: st.status, source: st.source, ytdlp: st.versions.ytdlp, ffmpeg: st.versions.ffmpeg, missing: st.missing, error: st.error, dir: st.toolsDir }));
            for (const name of ['yt-dlp.exe', 'ffmpeg.exe', 'ffprobe.exe']) {
              try {
                console.log('[tools] file', name, require('fs').statSync(require('path').join(st.toolsDir, name)).size);
              } catch (err) {
                console.log('[tools] missing', name);
              }
            }
          }
          if (process.env.GB_UPDATE_TEST) {
            browserWindows.broadcast('update:state', { status: 'ready', version: '1.0.1', ready: true, packaged: true, canUpdate: true });
            await new Promise((resolve) => setTimeout(resolve, 800));
            await debug.capture(entry.win.webContents, shotBase + '-update.png');
            const shown = await entry.win.webContents.executeJavaScript("({hidden: document.getElementById('notice').hidden, text: document.getElementById('notice-text').textContent, action: document.getElementById('notice-action').textContent})", true);
            console.log('[update] notice', JSON.stringify(shown));
          }
          if (process.env.GB_NOTICE_TEST) {
            await entry.win.webContents.executeJavaScript("document.getElementById('saver') && document.getElementById('saver').click(); true", true);
            await new Promise((resolve) => setTimeout(resolve, 600));
            await debug.capture(entry.win.webContents, shotBase + '-notice.png');
            console.log('[notice] clicked saver, visible:', await entry.win.webContents.executeJavaScript("!document.getElementById('notice').hidden", true));
          }
          if (process.env.GB_SLEEP_TEST) {
            entry.tabs.create({ url: 'file:///workspace/sameh-browser/test/images.html', activate: false });
            await new Promise((resolve) => setTimeout(resolve, 9000));
            const summary = entry.tabs.state();
            await debug.capture(entry.win.webContents, shotBase + '-sleeping.png');
            console.log('[sleep] tabs', summary.tabs.length, 'live', summary.liveCount, 'sleeping', summary.sleepingCount, JSON.stringify(summary.tabs.map((t) => ({ id: t.id, sleeping: !!t.sleeping }))));
            entry.tabs.activate(2);
            await new Promise((resolve) => setTimeout(resolve, 3000));
            const after = entry.tabs.state();
            console.log('[sleep] after wake: live', after.liveCount, 'sleeping', after.sleepingCount, 'active', after.activeId, JSON.stringify(after.tabs.map((t) => ({ id: t.id, sleeping: !!t.sleeping, title: t.title }))));
          }
          await debug.capture(entry.win.webContents, shotBase + '-chrome.png');
          const tab = entry.tabs.active();
          if (tab) await debug.capture(tab.webContents, shotBase + '-page.png');
          if (process.env.GB_PICKER) {
            const picker = require('./picker-window');
            picker.open(entry);
            await new Promise((resolve) => setTimeout(resolve, 4000));
            const pickerWin = picker.current();
            if (pickerWin) {
              debug.attach(pickerWin.webContents, 'picker');
              await debug.capture(pickerWin.webContents, shotBase + '-picker.png');
            } else {
              console.error('[shot] picker window missing');
            }
          }
          console.log('[shot] done');
        } catch (err) {
          console.error('[shot] error', err && err.message);
        }
        app.quit();
      }, 4000);
    }

    require('./vault').prime().catch(() => {});

    // Download queue: one broadcast channel for the panel and the manager page.
    downloadQueue.onChange((snapshot) => {
      browserWindows.broadcast('queue:state', snapshot);
      browserWindows.broadcastToTabs('queue:state', snapshot);
    });

    // Updates: quiet check after launch, then on a long interval. Silent in a
    // source run, and it never restarts on its own.
    try {
      updater.start();
    } catch (err) {
      console.error('[updater] could not start', err && err.message);
    }

    // Tools: fetch yt-dlp/ffmpeg in the background if they are missing, and
    // refresh an aging yt-dlp. The chrome shows one small progress line.
    tools.onChange((info) => browserWindows.broadcast('tools:state', info));
    tools
      .ensure()
      .then(() => tools.refreshIfStale())
      .catch((err) => console.error('[tools] bootstrap failed', err && err.message));

    // Building the filter engine takes a moment; do it after the first paint.
    adblock
      .init()
      .then(() => browserWindows.broadcastAdblock())
      .catch((err) => console.error('[adblock] init failed', err));

    app.on('activate', () => {
      if (browserWindows.windowCount() === 0) browserWindows.createBrowserWindow({});
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });

  app.on('before-quit', () => {
    downloads.cancelAll();
    try {
      const settingsModule = require('./settings');
      if (settingsModule.get('clearHistoryOnExit') === true) store.historyClear();
      downloadQueue.flush();
      store.flush();
    } catch (err) {
      /* a failed write must never block quitting */
    }
  });
}
