# GB architecture

How the code is organised, what each part owns, and the rules that keep a new
feature from breaking an old one. The rules are checked by `npm test`, not by
memory.

## The four layers

| Layer | Lives in | Owns | May not |
| --- | --- | --- | --- |
| Main | `src/main/` | windows, tabs, sessions, disk, network, every privileged action | touch the DOM, or assume a renderer exists |
| Preload | `src/preload/` | one narrow bridge per surface, exposed with `contextBridge` | contain feature logic, or expose Node |
| Chrome | `src/renderer/` | the browser UI: tabs, address bar, toolbar, sidebar panel | call Electron APIs directly, or write files |
| Pages | `src/pages/`, `src/settings/`, `src/start/`, `src/lock/`, `src/floating/`, `src/picker/` | GB's own pages (`gb://…`), each a plain HTML page | reach the main process except through its preload |

A renderer never holds Node and never sees `ipcRenderer`. It calls the object
its preload exposes (`window.gb`, `window.gbSettings`, `window.gbSplit`,
`window.gbLock`, `window.gbPlayer`, `window.gbPicker`, `window.gbAssistant`,
`window.gbStore`, `window.gbDownloads`), and that object maps each call to one
named channel.

## Main process

`src/main/main.js` (147 lines) is the entry point only: switches, app lifecycle,
the first window, and starting the subsystems. It contains no feature logic.

`src/main/ipc.js` (77 lines) is the only place IPC is wired. It does not know
any channel by name. It loads the feature modules, gives each one a context,
and fails the launch if the declarations and the code disagree.

`src/main/features/` holds one module per feature. A feature module owns its
channels, its handlers, and any state only it reads:

```js
'use strict';
const settings = require('../settings');

const CHANNELS = ['sidebar:state', 'sidebar:set'];

function register(ctx) {
  const { handle, entryOf } = ctx;
  handle('sidebar:state', (event) => ({ ok: true, sidebar: entryOf(event).sidebar.state() }));
}

module.exports = { id: 'sidebar', channels: CHANNELS, register };
```

`src/main/features/shared.js` holds the few helpers more than one feature needs
(`entryOf`, `bootstrapFor`, `readActivePage`, …). They are pure reads: no
helper owns state or decides anything on its own.

`src/main/features/index.js` lists the feature modules in registration order.

The other modules in `src/main/` are domain modules, not features: they hold
the actual work and are required by the features that need them.

| Module | Owns |
| --- | --- |
| `settings.js` | the one settings schema, validation, the settings file |
| `store.js` | bookmarks, folders, workspaces, read later, history |
| `tabs.js` | tabs of one window: create, close, order, sleep, state |
| `browser-window.js` | windows, their chrome, their sidebar, per-window state |
| `adblock.js`, `cosmetic.js`, `filter-lists.js` | the filter engine and its lists |
| `downloads.js`, `download-queue.js` | downloads and the queue |
| `vault.js`, `lock.js`, `tor.js`, `focus.js`, `translate.js` | the feature's own engine |
| `audio.js` | per-tab volume and mute, the master level, the level remembered per site |
| `video-quality.js` | display presets and the connection hint; the source rule lives in the tab preload |
| `footprint.js` | measured memory and disk: the total and every process with its own memory and CPU, and clearing the caches that rebuild |
| `privacy.js` | what GB keeps between visits, and the gate every history write goes through |
| `notifications.js` | what a site may raise, and the two routes an alert can take |
| `apps.js` | a site in its own window: installing, launching, the two switches and the shortcuts |
| `user-agent.js` | the one identity every window reports to a site |
| `extensions.js` | experimental extensions: the list, the switch, removal and the folder picker |
| `extension-log.js` | what an extension reported to nobody: load-time warnings, console errors and crashes, kept per extension for the panel |
| `extension-downloads.js` | chrome.downloads for extension pages, on top of GB's own download path: items, progress, pause, resume, cancel, erase, remove, open, icon |
| `palette.js` | the command palette: the shortcut it answers to, what it lists, and the window space it borrows while open |
| `screenshot.js` | screenshots with annotation: the capture, and the annotator window that draws on it |
| `i18n.js`, `themes.js`, `urls.js`, `shortcuts.js`, `config.js` | shared, stateless services |
| `debug-hooks.js` | development-only hooks: they run only in an unpackaged build with `GB_SHOT` set |
| `smoke.js` | the release smoke test: `--smoke-test` opens a page and settings and asserts what rendered, then exits 0 or 1 |

## The boundaries, and how they are enforced

1. **One module per feature.** Every channel belongs to exactly one feature
   module. `npm test` fails if two features claim the same channel.
2. **Declared channels only.** A feature must list every channel it registers in
   `CHANNELS`. The registry throws at startup if a feature registers a channel
   it did not declare, or declares one it never registers.
3. **Every channel has an owner.** `npm test` reads every preload and fails if a
   channel used there is not owned by a feature.
4. **No feature reaches into another feature.** Feature modules require domain
   modules and `ctx` helpers, never another feature module. There is no import
   between two files in `src/main/features/`.
5. **No shared mutable state between features.** A module that needs state keeps
   it private (for example the pending vault login lives inside `vault.js`).
   Shared state belongs in `settings.js` or `store.js`, which own their files.
6. **Windows are not globals.** Handlers resolve their window from the event
   (`entryOf(event)`), so a second window never acts on the first one's tabs.

## Adding a feature

1. Create the domain module in `src/main/` if the work needs one.
2. Create `src/main/features/<name>.js` with `CHANNELS`, `register(ctx)` and
   `module.exports = { id, channels, register }`.
3. Add it to `src/main/features/index.js`.
4. Expose only what the UI needs in the right preload, one method per channel.
5. Add the strings to `src/locales/ar.json` **and** `src/locales/en.json`.
6. Add a check to `scripts/test/checks/` if the feature has logic that can run
   without a window; otherwise the channel check covers its wiring.
7. Run `npm test` and the release checklist in `RELEASE-CHECKLIST.md`.

## Tests

`npm test` runs everything headless, offline, in about two seconds:

- `parse` — every JavaScript file parses.
- `channels` — the five boundary rules above, one check per feature.
- `shortcuts` — which keys the browser takes and which it leaves to the page.
- `urls` — address bar input, search fallback, dangerous schemes.
- `i18n` — both languages carry the same strings, none empty.
- `settings` — defaults, validation, nested values, reset.
- `store` — bookmarks, workspaces, read later, history, persistence, recovery.
- `focus` — the block decision follows the schedule and the host match.

Electron-bound features are covered by their channel wiring plus the launch and
layout checks in `RELEASE-CHECKLIST.md`, which need a real window.

## What GB costs

The profile holds the browser's own data (bookmarks, history, settings, saved
tabs, read later) in `store.json` and `settings.json`, and nothing else large.
The download tools (`tools/`) are fetched the first time a download needs them,
not at launch. Chromium's caches are capped (128 MB disk, 64 MB media) and can be
cleared from the memory panel without touching anything the user keeps. The
memory panel reports GB's own processes, from Electron's metrics.

## What is remembered

`screenshot.js` is the one place that takes a picture of a page and the one
place that owns the annotator window. A whole-page shot goes through the
renderer's own path: `Page.captureScreenshot` with `captureBeyondViewport` and a
clip of the full content box, over the page's own debugger connection, which is
attached for the one call and detached again. Nothing resizes the window and
nothing scrolls the page. The result is checked before it is trusted: its height
has to match the page's scroll height and it must not be one flat colour or
fully transparent, or the visible page is used instead and the window says so.
The page height is capped at 16000 pixels, and a page past the cap says that
what is shown is its first 16000 pixels. The annotator is its own frameless window,
parented to the browser window and sized to its content, because the page is a
native view above the chrome document and nothing drawn in the chrome can cover
it. While it is open the page cannot be clicked; closing it changes nothing about
the page, because the picture lives in that window and nowhere else. The drawing
itself is in `src/annotator/`, which talks to the app through three channels
(copy, save, close) and nothing else. The picture crosses to that window as
bytes, not as a base64 string: a whole-page shot is megabytes, and the string
form did not survive the trip. One rule the annotator learned the hard way:
assigning a canvas's width or height clears it, so the fit-to-window helper only
assigns when the size actually changes, and anything that refits redraws. Text is drawn with its direction set per
run, so Arabic is shaped by the same text engine as the rest of the app.

`palette.js` is the one place that answers the palette shortcut and decides how
much of the window it takes while it is open. The page is a native view above
the chrome document, so the palette cannot simply float over it: while the
palette is open the chrome takes the whole window and the page view steps out of
the way, and closing puts the measured chrome height back. The window's 400px
chrome ceiling exists to keep a broken layout from eating the window; the
palette is the one caller allowed past it, and it asks through the same
`setChromeHeight` call with an explicit flag. The matching rules and the list
itself live in `src/renderer/palette.js`, which never touches IPC directly.

`privacy.js` is the one place that decides what survives a visit. Browsing
history and the download list are off by default; the store refuses a history
write unless history is on, so no caller can record a visit by accident.
Cookies, site storage and the caches stay on purpose: a site that does not stay
signed in and a second visit that is slow are both things the user asked for.
The address bar stores no typed text and offers no completions, and Chromium's
autofill is switched off, so no form data accumulates. The privacy panel shows
every item, whether it is kept, and the one-line reason.

## Notifications

`notifications.js` answers one question per site (allowed, blocked, or not asked
yet) and shows the alert. The answer is stored in settings keyed by origin, so
every page of one site shares it, and `browser-window.js` routes Chromium's
permission request and permission check through that one answer. The tab preload
patches the page's own `Notification` API: in "windows" mode the patch hands
every call straight to the real object, so Chromium shows the system toast as it
always did, and in "window" mode the call comes back to `notifications.js`,
which draws GB's own window at the chosen corner, width, sound and duration.
Alerts a service worker raises while the site is closed never reach the patch;
those go through Windows, which is why the panel says so rather than implying
otherwise.

## Apps

`apps.js` keeps one list (`apps.json` in the user-data folder) of the sites
installed as apps: a name, the site, the page it starts on, and two switches.
One site is one app, so installing the same site again renames it instead of
adding a second entry. An app window is an ordinary window on the browser's own
session, which is what makes a sign-in made in the browser work inside the app
and survive a restart; removing an app deletes the entry and closes the window
and touches nothing else. App windows answer sites with a plain Chrome user
agent, because several sites refuse an Electron identity outright - WhatsApp Web
is one of them, and it shows a "use Chrome" wall until the identity is clean.
`--gb-app=<id>` opens a single app (that is what a desktop shortcut runs) and
`--gb-apps-startup` opens the apps that asked to start with Windows.

## Identity

`user-agent.js` sets the app-wide user agent once, before any window exists, to
the same string with Electron's and GB's own tokens removed. The engine is
Chromium, so reporting Chromium is the truth, and several sites refuse an
Electron identity outright - WhatsApp Web shows a "use Chrome" wall instead of
its page. Because it is the fallback rather than a per-window override, tabs,
app windows, popups and service workers all report the same thing, and no window
can drift back to the Electron string.

## Extensions

`extensions.js` keeps a list (`extensions.json` in the user-data folder) of
folders the user loaded, and puts the enabled ones into the browser session with
Electron's own extension engine. Turning one off unloads it and remembers that;
removing it unloads it and forgets the folder without ever deleting it. Because
the engine is Electron's, a content script and an extension's own page work and
most of the rest does not: there is no toolbar button wired to GB's chrome, no
Chrome Web Store install, and only the `chrome.*` surface Electron implements.
The panel says this in one line rather than leaving him to discover it.
Electron's engine has no `chrome.downloads`, so an extension that calls it gets
`undefined` and throws where nobody sees it. `extension-downloads.js` provides
the namespace for extension **pages** (a popup, an options page) through
`extension-downloads-preload.js`, which installs it in the page itself before
the page's own scripts run. Every download goes through the session's normal
download path, so it lands in the same folder as the user's other downloads and
appears in the same list. Service workers are out of reach: Electron starts them
with no page to attach to, so an extension whose logic lives in its worker still
has no `chrome.downloads`. Request headers and `onDeterminingFilename` are not
implemented and fail with a message rather than pretending.

`extension-log.js` keeps what the engine reports and nobody sees otherwise: the
load-time warnings (a permission the engine does not know is dropped there), the
console output of extension pages, and a page that crashes. The panel shows the
count and the last line per extension, and the rest one click away. Manifest
v2 extensions load today but Chrome is retiring them, and v3 support is partial.

## The look of the thing

The tab strip carries the browser's one piece of identity: the loading line.
`tabs.js` records a real milestone for every load (start, `dom-ready`, the main
frame finished, stop) and freezes it on a failure; the renderer draws a 2px line
along the bottom edge of the tab whose width is that milestone. Nothing is timed
and nothing loops, so the line is only ever as long as the load actually is, and
a broken load keeps its gap until the tab reloads. The line grows from the inline
start, which means right to left in Arabic.

### The mark, and what the opening moment belongs to

The mark is drawn from one geometry, in `src/renderer/brand.js`: a ring with a
break at the upper right and a red bar in the gap. Every surface asks for
`[data-gb-mark]` and sets `--gb-mark-size`; nothing else draws the mark, so the
header, the About panel, the lock screen and the start page cannot drift apart.
The mark never sits beside the letters: there is no lockup, and where the name is
needed it is text (the window title, the version row in About).

Two renderings, one geometry. Below 112px the mark is flat, drawn as vector
`currentColor` plus the red accent. At 112px and above (the start page) the
rendered depth image `src/start/gb-mark-160.png` takes over, the 03 SOLID
treatment; it is swapped in only after the assembly settles and only in the dark
theme, because on paper the light cut would vanish. Icons and controls get their
depth from the `--icon-elev-*` tokens in `brand.css`: shadow on the icon, never
on the button surface, so a press moves nothing around it.

The opening moment belongs to the start page's assembly, not to the loading mark.
On the first launch of a session the ring draws itself from the break and the red
bar lands last (800 ms ring, 240 ms bar, ease-out, no overshoot), then the depth
image takes over. Both paths declare `pathLength="120"` and the assembling dash
is the whole 120, so each path paints once as one piece; a shorter dash repeats
along the path and the bar shows as two blocks sliding. At rest the dash pattern
is cleared, so the drawn G is whole even with the depth image absent, and
`scripts/test/checks/mark.js` holds that line. A `sessionStorage` flag keeps it
to once per launch and `prefers-reduced-motion` skips it. The start page is excluded from the loading
mark entirely (`IS_START_PAGE` in `tab-preload.js`), so the two never run at the
same time. Every other page gets the loading mark instead: the same G, drawn on
a veil by `tab-preload.js` from a phase that `tabs.js` reports
(`preparing` -> `connecting` -> `loading`, then `done` or `failed`), mounted only
after 260 ms so a fast load never sees it. It carries no words; the state is
carried by which part of the mark is drawn and how it moves.

The mark has a bounded life. `done` is what ends it, and `tabs.js` sends `done`
from both `did-finish-load` and `did-stop-loading`; a page can paint in full and
still never reach the success event when one subresource hangs, so a 2 s timer
started at `dom-ready` sends `done` itself if neither event arrives, and every
one of those paths clears the timer on `did-start-loading` so a new navigation
gets its own window. The page side ends the mark on the same `done` phase and, as
a backstop, on `window` load, `pageshow` and `readyState === 'complete'`, so a
missed message cannot leave it spinning. `scripts/test/checks/loading.js` holds
both ends.

The veil is pinned to the viewport with `!important` (`position: fixed`, `0/0`,
`100vw`, `100vh`): page CSS such as `html { height: ... }` was resizing the
overlay and dragging the mark off centre on real sites. Page CSS may not move it,
and `getComputedStyle` is not evidence here, because computed style omits the
`!important` that is doing the work.

Tabs move like paper: a new tab takes its space instead of appearing in it, a
closed one settles rather than snapping, a sleeping one desaturates and breathes
slowly. Every duration is 120 to 160 ms and all of it is off under
`prefers-reduced-motion`.

Two recordings ship as `src/renderer/sounds/` (a paper slide and a soft click,
both listed in THIRD-PARTY-NOTICES.md with their licence). They are off by
default with a switch in settings. The bytes reach the renderer over the
`sounds:bytes` channel and are decoded with Web Audio, because the chrome page is
a `file://` document and Chromium refuses to load media from that origin.

The downloads panel carries a shelf above its job list: the files that arrived,
as tiles with their size, read from the same history the downloads page keeps, so
it survives a restart. The list is work in flight, the shelf is what came out of
it, which is why one did not replace the other.

## Known weak spots

- `src/renderer/chrome.js` is still one module of about 1,300 lines. It is the
  next thing to split, one module per panel (tabs, toolbar, sidebar, notices).
- `src/main/features/settings.js` is the largest feature module (16 channels):
  it holds the settings page wiring and the clear-data actions. Splitting it
  would help.
- `src/main/debug-hooks.js` is development scaffolding. It still ships in the
  package, but it cannot run there: `debug.js` enables the hooks only in an
  unpackaged build, and `run()` refuses a packaged one on its own. The release
  smoke test (`smoke.js`, `--smoke-test`) is a separate path that does not use
  them.
- The pages under `src/pages/` each carry their own `page.js`. They are small,
  but there is no shared page framework, so common helpers are repeated.
