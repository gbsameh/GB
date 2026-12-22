# Remaining work (v1)

Everything in the v1 scope is built and wired. What is left is listed below,
with the honest reason each item is still open.

## Verified in this build
- The app starts on Linux under xvfb: chrome renders RTL Arabic, the start page loads, a page navigates, the image picker window opens with the page's images, tab sleeping puts a background tab to sleep and waking it reloads it, and the data-saver banner and toolbar icon appear.
- `npm run check` parses all 33 JavaScript files.
- The floating video window plays a local video: the player page loads the stream, shows the title and closes on its own button.
- The settings window renders its section titles in Arabic and English.
- Not yet run: a Windows machine. The Windows steps in the README are written from the project layout, not from a run on Windows.
- Not yet run: the GitHub workflow. `.github/workflows/build.yml` is written against electron-builder's documented flags; its first run will be the first push to `main`.

## Open items
1. Image saver: the grid reads images the page already loaded (DOM, current `src`, `srcset`, CSS background images, `<picture>`). Lazy images that have not been scrolled into view, and anything inside a cross-origin iframe, are not in the list. Filling those gaps would mean fetching, which the data rules forbid.
2. Per-video overlay: appears over same-page `<video>` elements; inside a cross-origin iframe only the toolbar download control works.
3. Tab sleeping restores a tab by loading its address again, so form state is lost (scroll position is kept). Tabs playing audio are never put to sleep.
4. Data saver blocks image and media requests for the whole page. There is no per-image allow list, and pages that draw images from scripts may need the banner action.
5. Watch mode in the picker re-reads the loaded DOM on a timer; a MutationObserver push is not wired.
6. Voice notes: the converter writes a correct mono 48 kHz Ogg Opus file. Whether a site shows it as a voice note is the site's decision.
7. Tor: the feature ships off. It needs a local Tor process on socks5://127.0.0.1:9050 that this project does not bundle or install.
8. No Chrome extension support, no sync, no telemetry by design. Updates are wired but only an installed build checks for them.
