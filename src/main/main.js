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
