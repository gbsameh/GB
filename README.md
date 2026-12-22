# GB

GB is a desktop web browser for Windows, built on Electron. It has its own tab strip, an Arabic-first interface that switches to English, ad and tracker blocking, private windows, a video and audio downloader, a floating video window and an image saver. It is a real desktop application, not a website in a wrapper: no account, no telemetry, and no service of its own.

[العربية](README.ar.md)

![The GB start page](docs/screenshots/start-page.png)

## Download

The ready-built Windows installer is at <https://github.com/gbsameh/GB/releases/latest>. Download `GB-Setup-1.0.0.exe`, run it, and GB is installed with a desktop icon. There is also a portable `GB-Portable-1.0.0.exe` that runs without installing.

Installed copies update themselves: GB checks GitHub Releases quietly a few seconds after launch and then every few hours, downloads an update in the background, and shows one small notice with a "Restart GB" button. It never restarts on its own and never interrupts browsing. A copy run from source or from the portable folder does not check for updates.

## Features

- **Tabs and chrome.** Tabs on `WebContentsView` (one view per tab), back, forward, reload, an address-and-search bar, and correct resizing on window resize and on tab switch.
- **Two languages.** Arabic (RTL) and English (LTR), with a language toggle that is remembered, and layout direction that follows it.
- **Themes.** Accent themes (Mint, Blue, Amber, Pearl, Graphite) crossed with Light, Dark and System, applied to the toolbar, start page, video window and settings.
- **Start page.** Wordmark, search box, shortcut tiles you can hide, and five built-in wallpapers, or an image of your own.
- **Shields.** EasyList for ads and EasyPrivacy for trackers, a per-site on/off switch from the shield icon, a blocked-request counter, third-party cookie blocking, fingerprinting reduction and HTTPS-only.
- **Private windows.** An in-memory session that writes no history, cookies or cache to disk, marked in the interface.
- **Optional Tor window.** Off by default, over `socks5://127.0.0.1:9050`, with an isolated session and downloads disabled inside it.
- **Downloads.** yt-dlp with ffmpeg for merging: best video, 1080p, 720p or audio only, with a progress bar, cancel, and a download button over each real video on the page.
- **Self-installing download tools.** yt-dlp and ffmpeg arrive on first run, verified against the publisher's checksums, with a progress line in the toolbar; a failed fetch offers one retry. yt-dlp updates itself every couple of weeks so downloads keep working as sites change.
- **Floating video.** An always-on-top, resizable window that keeps the video playing, plus the browser's own picture-in-picture where the page supports it.
- **Voice notes.** Converts an audio or video file to a mono 48 kHz Ogg Opus file that sites accept as a voice note.
- **Image saver.** Collects the images a page has already loaded, shows them in a grid with size and type, and saves the ones you tick.
- **Tab sleeping.** A background tab nobody has looked at for a while gives its memory back, and comes back on click.
- **Data saver.** Holds images and media back until you ask for them, with one action that loads them for that page only.
- **Updates.** A quiet check against GitHub Releases, a background download, and one notice with a restart button.
- **Settings.** A searchable settings window: appearance, shields and per-site overrides, data, downloads, tools, Tor, language, performance, about.

![Browsing a page](docs/screenshots/browsing.png)

![The settings window](docs/screenshots/settings.png)

## Install from source (Windows 10 or 11, 64-bit)

1. Install **Node.js LTS** from <https://nodejs.org>, then close any command windows you already had open.
2. Put the project in a stable folder, for example `C:\GB`.
3. Open a command prompt in that folder and run:

   ```
   npm install
   ```

   This needs internet once.

4. Build the portable app:

   ```
   npm run package
   ```

   This produces `dist\GB-win32-x64\GB.exe`. It takes a few minutes and needs internet once, to fetch the Windows Electron runtime.

5. Double-click **`Create Shortcut.bat`** once. It puts a GB icon on your desktop.
6. Nothing else. GB fetches yt-dlp and ffmpeg itself on first run (see [Download tools](#download-tools)).

From then on, start GB from that icon or from `dist\GB-win32-x64\GB.exe`. No commands, no terminal.

`GB.bat` in the project root also starts GB with one double-click: it runs the packaged build if it exists, otherwise the local Electron.

### Download tools

GB fetches the three programs its downloader needs by itself: `yt-dlp.exe` from the yt-dlp GitHub releases, and `ffmpeg.exe` plus `ffprobe.exe` from the BtbN FFmpeg-Builds release. They are downloaded on first run, or whenever a file is missing, with a small progress line in the toolbar. Each file is checked against the publisher's own SHA-256 checksums before it is used, and a download that fails shows one message with a retry action instead of retrying in a loop.

They land in `%APPDATA%\GB\tools`, not next to the program, because an installed copy lives in Program Files and cannot write there. yt-dlp is refreshed about every two weeks: GB compares the newest published version with the copy it has and replaces an outdated one, so downloads keep working as sites change.

If you would rather manage the files yourself, put `yt-dlp.exe`, `ffmpeg.exe` and `ffprobe.exe` in the `bin` folder inside the GB folder and GB uses those copies instead. That also works on a machine where the only way out is a proxy you control. `bin/` is empty in the repository on purpose: those binaries are large, and their licences are their own.

## Developer path

```
npm install       # once
npm start         # run from source, without packaging
npm run check     # parse every JavaScript file
npm run package   # portable Windows build into dist/
npm run dist      # installer and portable build into release/, published when GH_TOKEN is set
npm run dist:dir  # unpacked build only, no installer
```

`npm run dist` uses electron-builder: it produces `release/GB-Setup-1.0.0.exe` (NSIS installer, desktop and Start menu shortcuts) and `release/GB-Portable-1.0.0.exe`. With `GH_TOKEN` in the environment it also publishes both to GitHub Releases, which is what the installed copies update from.

### Releases

`.github/workflows/build.yml` runs on every push to `main` (and on demand) on `windows-latest` with Node 20: `npm ci`, then `npm run dist` with the workflow's `GITHUB_TOKEN`, then it keeps both installers as workflow artifacts. A push to `main` is therefore a release: the version in `package.json` decides the name of the assets, so bump it before a release commit.

Layout:

| Path | What lives there |
| --- | --- |
| `src/main/` | Main process: window and tabs, IPC, shields, downloads, media sniffing, image saver, settings, themes, i18n, Tor, updates |
| `src/preload/` | Preload scripts, one per surface, with `contextIsolation` on and `nodeIntegration` off |
| `src/renderer/` | The browser chrome: tab strip, toolbar, address bar |
| `src/start/` | The start page |
| `src/settings/` | The settings window |
| `src/picker/` | The image picker window |
| `src/floating/` | The floating video window |
| `src/locales/` | `ar.json` and `en.json`; both must carry the same keys |
| `src/themes/` | One JSON file per accent theme |
| `assets/` | Icon, filter lists, wallpapers |
| `bin/` | Where `yt-dlp.exe`, `ffmpeg.exe` and `ffprobe.exe` go |
| `.github/workflows/` | The Windows build and release workflow |

Notes for contributors:

- `npm run check` must pass before a pull request.
- The interface strings live in `src/locales/`. A new string needs an Arabic entry and an English one.
- There is no build step for the renderer: plain HTML, CSS and JavaScript.

See [CONTRIBUTING.md](CONTRIBUTING.md) for the longer version, and [SECURITY.md](SECURITY.md) to report a vulnerability privately.

## Known limits

- No Chrome extension support in this version.
- Windows only for the packaged build. The source runs on Linux and macOS with `npm start`, but that is not tested and not supported.
- Updates only work for an installed build. A portable copy and a copy run from source never check for updates.
- The voice-note converter writes a correct Ogg Opus file; whether a site accepts it as a voice note is the site's decision.
- Cross-origin iframes cannot be read, so the per-video download button does not appear inside them. Use the toolbar download control there.
- The image grid and the video button read only what the page has already loaded; nothing extra is fetched to fill a gap.
- Waking a sleeping tab is a fresh load of the same address, so a half-filled form is lost. Scroll position comes back.
- Data saver blocks image and media requests for the whole page; a site that draws its images from scripts may look broken until you use the banner action.
- Tor is blocked in some countries, using circumvention tools carries legal risk there, and `.onion` sites carry their own risks. That is why the feature ships off.
- GB's own network traffic is limited to named sources and nothing else: the GitHub Releases update check, and the three download tools from the yt-dlp and BtbN FFmpeg-Builds releases, each checked against the publisher's SHA-256 checksums. No telemetry, no analytics, no ads, no prefetching.
- The download tools live in `%APPDATA%\GB\tools`; the copies in `bin/`, if you put any there, win over them.

[REMAINING.md](REMAINING.md) lists the open items of this version with the honest reason each one is open.

## Bundled components and licensing

GB itself is MIT licensed (see [LICENSE](LICENSE)). It ships with, or depends on, these components:

| Component | Licence | Notes |
| --- | --- | --- |
| [EasyList](https://easylist.to/) | CC BY-SA 3.0 / GPLv3 | Bundled as `assets/filters/easylist.txt`, unmodified |
| [EasyPrivacy](https://easylist.to/) | GPLv3 / CC BY-SA 3.0 | Bundled as `assets/filters/easyprivacy.txt`, unmodified |
| [Electron](https://www.electronjs.org/) | MIT | The runtime the app is built on |
| [@ghostery/adblocker-electron](https://github.com/ghostery/adblocker) | MPL-2.0 | The blocking engine |
| [electron-builder](https://www.electron.build/) | MIT | Builds the installer and the portable exe |
| [electron-updater](https://www.electron.build/auto-update) | MIT | The update check, download and restart |
| [yt-dlp](https://github.com/yt-dlp/yt-dlp) | Unlicense | Not bundled; the user downloads it into `bin/` |
| [FFmpeg](https://ffmpeg.org/) | LGPL-2.1+ / GPLv2+ | Not bundled; the user downloads it into `bin/` |

The icon, the wallpapers in `assets/wallpapers/` and the screenshots in `docs/` are part of this project and carry the same MIT licence. The filter lists keep their own licences; if you redistribute a modified list, those licences apply.

See [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) for the short version.

## Not affiliated with Brave or Google

GB is an independent project. It is not affiliated with, endorsed by, or connected to Brave Software or Google LLC. "Brave" and "Google Chrome" are trademarks of their respective owners, and neither is used here as a product name. GB is a working title the owner can change.

## License

MIT. See [LICENSE](LICENSE).
