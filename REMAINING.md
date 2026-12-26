# Remaining work (v1)

## Added in 1.8.0: import from another browser, sidebar tab panel

Built and run here on Linux under Xvfb with xfwm4, driven with real X input
(xdotool) and photographed from the X screen.

1. Import. `test/import-probe.js` runs the real discovery and import path
   against a fake Chrome profile: discovery found 4 bookmarks, 5 history rows
   and 1 password; the import wrote 3 bookmarks plus 1 folder and skipped the
   duplicate, added 3 history rows and dropped the chrome:// entries, and a
   second run added nothing. The page renders in Arabic and English with counts
   before anything is written.
2. Sidebar. Verified on the running app: right-side placement in Arabic and
   left-side in English, groups with counts and a collapsible heading, the
   filter narrowing the list as you type, mute and close from a row, collapse
   to the rail with the tab count and the page reflowing to full width, expand
   from the rail, clicking a row to switch tab, and dragging a row to reorder
   (GitHub moved from fourth to second and the panel order changed to match).
   The three layout settings (strip, panel, both) were each captured.
3. Bug found and fixed during that testing: the panel rebuilt its rows on every
   tab-state event, so a rebuild between press and release swallowed clicks
   (the click landed on the list, not the row) and killed drags mid-way. Rows
   are now handled by delegation on the list, the row action strip no longer
   takes the pointer except on its buttons, no rebuild happens during a drag,
   and the list only rebuilds when something visible changed.
4. Not verified here, and only a Windows machine can confirm it: that a second
   window keeps its own collapse state (the app has no New Window command yet,
   so a second window could not be opened in the harness), drag reorder with a
   real mouse at high DPI, and the panel against a real Chrome, Edge or Brave
   profile on Windows (this machine has none; the importer was exercised
   against a synthetic profile).
5. Import limits, stated in the page: passwords come from a CSV export, not
   from Chrome's encrypted store, and only profiles reachable on the same
   machine are found.

## Added in 1.7.0: virtual camera through OBS

Built and run here on Linux under Xvfb. What was proven and what was not:

1. The obs-websocket v5 client (src/main/obs.js) was exercised against a stub
   server (test/stub-obs.js) that speaks the real handshake: Hello with salt and
   challenge, the password answer, Identified, then 16 requests - GetVersion,
   GetSceneList, GetInputList, CreateInput, SetInputSettings, SetInputVolume,
   SetInputMute, GetVideoSettings, GetSceneItemId, SetSceneItemTransform,
   StartVirtualCam, GetVirtualCamStatus, GetMediaInputStatus,
   TriggerMediaInputAction, StopVirtualCam. Wrong password, no password and no
   server at all were checked too (obs-auth-failed, obs-auth-required,
   obs-not-running). Run it with `node scripts/obs-client-test.js`.
2. The page itself was driven in the running app: it renders in Arabic and
   English, shows the OBS-not-installed card on this machine (no OBS here), and
   its Test connection button reaches the stub through the real IPC path and
   shows "Connected to OBS 30.1.2".
3. Not verified here, and only a Windows machine with real OBS can confirm it:
   that OBS Virtual Camera appears as a device, that the source plays and loops
   in a real OBS, that fit and fill look right at the user's canvas size, that
   StartVirtualCam succeeds on a real install, and that the installer detection
   finds a normal OBS install path.
4. The preview thumbnail is served from the app itself over
   gb://camera/file?path=... with byte ranges, and only for files the user
   actually chose for the camera. A file moved or renamed after choosing it is
   reported as missing when Start is pressed.
5. Password storage uses the same rule as the password manager: if the system
   cannot encrypt (this Linux machine has no keyring), GB refuses to store it
   and the page says so. The connection then has to be password-less or typed
   each time.
6. A folder playlist is sent to OBS as the source's own playlist. A single file
   is the one-file case of the same setting.

## Added in 1.6.0: right-click menus, find in page, incremental updates

Built and run here on Linux under Xvfb with xfwm4, driven with real X input
events (xdotool), with the native menus photographed from the X screen because
a native menu is not part of any page capture. Open items:

1. The menus are Electron's native menus. That is what makes copy and paste go
   through the real system clipboard, and what makes them look like Windows
   menus on Windows. The price is that the panel itself is drawn by the
   platform: in Arabic the labels read right to left and are right aligned, but
   the panel is not mirrored the way the HTML interface is. Electron exposes no
   API for mirroring a native menu.
2. Read aloud appears only where the machine reports voices. This machine has
   none, so the entry was verified absent; that it speaks on a Windows machine
   with SAPI voices was not verified here.
3. Print and Save as PDF open the system dialogs, which were not automated in
   this run. The code path is the same one the share menu already used.
4. View page source opens Chromium's own viewer. It was verified that this
   Electron build renders view-source: (a probe loaded example.com and read the
   source text back); the address bar still treats a typed view-source: string
   as a search, which is unchanged from before.
5. Incremental updates depend on two things being true at release time: the
   release publishes GB-Setup-<version>.exe.blockmap (all releases so far do)
   and the running install has its own installer at
   %LOCALAPPDATA%\gb-browser-updater\installer.exe. electron-builder's
   installer writes that copy itself (installer.nsh copies $EXEPATH there), so
   an install made by hand from the setup file still has a base to patch
   against. The real 1.4.0 -> 1.5.0 pair measured 6.90 MB of changed blocks out
   of 120.24 MB, about 7.15 MB with both blockmaps. The 1.5.0 -> 1.6.0 number
   cannot be measured until 1.6.0 is published; the app now reports the mode and
   the size it actually used.
6. The updater's own choice between differential and full is read from the
   library's log lines (scripts/test-update-log.js checks the parsing against
   the exact strings electron-updater 6.6.2 writes). A real differential
   download over GitHub was not run here: that needs a Windows install with a
   published newer release.

## Added in 1.5.0: auto-minimize when idle

Built and run here on Linux under Xvfb with a real window manager. Open items:

1. Idle is the operating system's own idle time (which sees the mouse anywhere
   on the machine) combined with GB's key events, whichever is larger. On
   Windows the OS clock is the reliable one; on a Linux desktop with no
   screensaver extension it can stay at zero, and then only GB's own key events
   count. It was verified here on Linux with both clocks present.
2. Pausing walks the page's own <video> and <audio> elements. A site that plays
   through a custom player of its own (canvas, Web Audio, a plugin) may keep
   playing, and so may media inside a cross-origin frame, which GB cannot
   script. The README says so.
3. Only the window the user is actually in minimizes itself. A window behind
   another one is left alone rather than minimized out from under the user.
4. The minimize is real on Windows and on Linux with a window manager; under a
   bare X server with no window manager it is a no-op. This was checked with
   xfwm4 running.
5. A video left playing with no input pauses when the time is up, by design.
   Whether that is what a user wants is a taste call, so the feature ships off.

## Added in 1.4.0, and what is still open in it

Shields, workspaces, read later and focus mode are built and were run here on
Linux. Each one has limits that are real and are stated in the READMEs too.

1. Element hiding applies plain CSS rules only. Procedural rules (has-text,
   xpath), scriptlet rules (+js) and exception rules (#@#) are not applied.
2. The two filter lists are fetched from easylist.to over HTTPS and checked to
   be a real filter list, but there is no signature check, so a replaced file
   would be accepted. A failed download keeps the copy shipped in the app.
3. The blocked list on the shields page is the recent requests for the page
   you are on, kept in memory; it is not a long-term log and it does not
   survive a restart.
4. A workspace stores the titles and addresses of its tabs. Opening a group
   loads each address fresh, so form state and scroll position are not part of
   a group.
5. Read later saves the page as Chromium writes it (HTML plus the resources it
   needs). A page that builds itself with scripts after load, or that streams
   its video, can be incomplete, and nothing is fetched to fill the gap.
6. Focus mode compares against the machine's local clock in the app's own time
   zone. A page that is already open when a window starts is not closed; it is
   blocked the next time it is loaded or the tab is reloaded.
7. The whole 1.4.0 work was run on Linux. Nothing here was run on Windows, so
   the Windows-only paths (Acrylic on Windows 11, the OS keychain, the native
   print and save dialogs) are still unverified.

Everything in the v1 scope is built and wired. What is left is listed below,
with the honest reason each item is still open.

## Verified in this build
- The app starts on Linux under xvfb: chrome renders RTL Arabic, the start page loads, a page navigates, the image picker window opens with the page's images, tab sleeping puts a background tab to sleep and waking it reloads it, and the data-saver banner and toolbar icon appear.
- `npm run check` parses all 72 JavaScript files.
- Not yet run: a Windows machine. The Windows steps in the README are written from the project layout, not from a run on Windows.

## Open items
1. Image saver: the grid reads images the page already loaded (DOM, current `src`, `srcset`, CSS background images, `<picture>`). Lazy images that have not been scrolled into view, and anything inside a cross-origin iframe, are not in the list. Filling those gaps would mean fetching, which the data rules forbid.
2. Per-video overlay: appears over same-page `<video>` elements; inside a cross-origin iframe only the toolbar download control works.
3. Tab sleeping restores a tab by loading its address again, so form state is lost (scroll position is kept). Tabs playing audio are never put to sleep.
4. Data saver blocks image and media requests for the whole page. There is no per-image allow list, and pages that draw images from scripts may need the banner action.
5. Watch mode in the picker re-reads the loaded DOM on a timer; a MutationObserver push is not wired.
6. Voice notes: the converter writes a correct mono 48 kHz Ogg Opus file. Whether a site shows it as a voice note is the site's decision.
7. Tor: the feature ships off. It needs a local Tor process on socks5://127.0.0.1:9050 that this project does not bundle or install.
9. Tool bootstrap: yt-dlp and ffmpeg are downloaded and checksum-verified on first run, but only on Windows can the app start them to read a version string, so that version check has never run here. The download, the SHA-256 check and the zip extraction were run on Linux against the real published files.
10. An update from 1.0.0 to a published 1.0.1 has not been seen end to end; it needs a real release on GitHub.
8. No Chrome extension support, no built-in updater, no sync, no telemetry by design.
