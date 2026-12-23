# GB - desktop browser 1.0

An Electron browser with tabs, themes, ad blocking, private windows, video and audio downloading, a floating video window and a voice-note converter. Arabic (RTL) and English (LTR).

## Download
The ready-built Windows installer is at https://github.com/gbsameh/GB/releases/latest. Download `GB-Setup-1.1.0.exe`, run it, and GB is installed with a desktop icon. There is also a portable `GB-Portable-1.1.0.exe` that runs without installing.

Installed copies update themselves: GB checks GitHub Releases quietly a few seconds after launch and then every few hours, downloads an update in the background, and shows one small notice with a "Restart GB" button. It never restarts on its own and never interrupts browsing. A copy run from source or from the portable folder does not check for updates.

## Requirements
- Windows 10 or 11 (64-bit)
- Node.js LTS from https://nodejs.org

## Setup (one time, then double-click)
1. Install Node.js LTS from https://nodejs.org, then close old command windows.
2. Unzip `gb-browser-1.0.0.zip` into a stable folder such as `C:\GB`.
3. Open `cmd` in that folder.
4. Run `npm install` (needs internet once).
5. Run `npm run package`. This builds a portable copy in `dist\GB-win32-x64` with `GB.exe` inside, named GB, with the GB icon and version 1.0.0. It takes a few minutes and needs internet once, to fetch the Windows Electron runtime.
6. Double-click `Create Shortcut.bat` once to put a GB icon on your desktop.
7. From then on: double-click the desktop icon or `dist\GB-win32-x64\GB.exe`. No commands, no terminal.
8. Nothing else. GB fetches yt-dlp and ffmpeg itself on first run (see the tools note below).

Before packaging, `GB.bat` in the project root also starts the app with one double-click, using the local Electron.

## Code signing (not purchased yet)

The build is unsigned today, so Windows SmartScreen warns on the first run of the installer. Removing that warning needs a code signing certificate, and the pipeline is already wired for it.

- What to buy: an OV (organisation validation) code signing certificate from a public CA such as Sectigo, DigiCert or Certum, usually 200-400 USD a year, or an Azure Trusted Signing subscription at roughly 10 USD a month, which is the cheapest route for a one-person project. EV certificates cost more and no longer skip SmartScreen instantly. Since June 2023 the private key must live on a hardware token or in a cloud HSM, so most CAs no longer issue a plain .pfx from a file; Azure Trusted Signing avoids the token entirely.
- Which secrets to add in GitHub under Settings, Secrets and variables, Actions:
  - `WINDOWS_CERT_PFX_BASE64`: the certificate as base64 (`base64 -w0 cert.pfx`), or whatever a cloud signing service documents.
  - `WINDOWS_CERT_PASSWORD`: the password for that certificate.
- Nothing else changes. The workflow already passes both to `npm run dist`; when they are empty the build stays unsigned and still succeeds. When they are present, electron-builder signs the installer and the portable exe with SHA-256 and a DigiCert timestamp.

## Developer path
- `npm start` runs the app from source without packaging.
- `npm run check` parses every JavaScript file.
- `npm run dist` builds the Windows installer and portable build into `release/` and, with a GitHub token in `GH_TOKEN`, publishes them as a GitHub Release.
- `.github/workflows/build.yml` does that on every push to `main`, on `windows-latest`, with Node 20: `npm ci`, then `npm run dist`. The installer is named `GB-Setup-<version>.exe` and it is uploaded both as a release asset and as a workflow artifact.
   yt-dlp: https://github.com/yt-dlp/yt-dlp/releases
   ffmpeg: https://www.gyan.dev/ffmpeg/builds (bin files from the essentials build)

Without those binaries the browser still runs and shows a clear message telling you where to put them.

## What is in it
- Tabs on WebContentsView, back/forward/reload, address and search bar, a visible and persisted language toggle, and direction that follows the language.
- Accent themes Mint, Blue, Amber and Pearl crossed with Light, Dark and System; every surface follows them.
- Start page with the GB wordmark, a search box, shortcut tiles (can be hidden) and five built-in wallpapers in `assets/wallpapers`, or your own image.
- Shields: EasyList for ads, EasyPrivacy for trackers, per-site overrides from the shield icon, a blocked count, third-party cookie blocking, fingerprinting reduction and HTTPS-only.
- Private windows on an in-memory session, clearly marked.
- Optional Tor windows (off by default) over socks5://127.0.0.1:9050, isolated, with downloads disabled inside them.
- Downloads through yt-dlp and ffmpeg: best/1080p/720p/audio-only, progress, cancel, and a download button on each real video with ad and preview filtering.
- Split view: two tabs side by side in one window with a draggable divider (drag it, or double-click it to go back to half and half), a toolbar button that pairs the current tab with another one, and Ctrl+Shift+\ to toggle it. The two paired tabs are outlined in the tab strip, each side keeps its own history and its own zoom (Ctrl+=, Ctrl+-, Ctrl+0), and closing one side gives the other the full width again. The menu can move either side out into its own window.
- Reader mode: on article-like pages a reader button appears in the address bar. It shows the article alone, taken from the page's own content, with the title, the site's main image and the original address, and lets you change the font size, the column width and a light or dark reading theme. Closing it returns to the page exactly as it was.
- Motion: short eased transitions on tabs, panels, banners and icons (120-220ms), with a Reduce motion setting and support for the operating system's own reduced-motion preference.
- App lock: optional and off by default, and it only turns on when you set a password yourself. Once on, a lock screen comes up before the browser opens, it locks itself after an idle time you choose (1, 5, 15, 30 or 60 minutes, or off), and Ctrl+Shift+L locks it immediately. The password is stored as a salted scrypt hash in lock.json inside the GB data folder, never the password itself, and wrong attempts are delayed progressively (no delay for the first two, then 2, 5, 15, 30 and 60 seconds, capped at five minutes).
- Sidebar assistant: a panel that opens from a toolbar button and narrows the page instead of covering it, with "Summarise this page", "Ask about this page" and "Translate selection". There is no model inside GB: you set an OpenAI-compatible endpoint, a model name and your own key, and the key is encrypted with the operating system vault and never written to disk unencrypted. Nothing is sent until you press a button, and what is sent is the text of the page you are on, clipped at 12,000 characters. Where the OS vault is unavailable the assistant stays off and says why.
- A full download manager at `gb://downloads/`, reachable from the downloads panel: active, queued, failed and finished lists with speed, size, time remaining and the source page; pause, resume, cancel, retry and reorder per item; a concurrency limit (1-5, default 2); open the file, show it in the folder, copy the source link, and clear completed. The queue is saved, and after a restart it offers to resume what was interrupted. yt-dlp runs with --continue, so a resumed download carries on from where it stopped instead of starting over.
- Download tools that install themselves: on first run, or whenever a file is missing, GB downloads yt-dlp and ffmpeg in the background with a small progress line in the chrome, verifies them, and the downloader and the per-video button start working without a restart. A failed download shows one message with a retry action and never retries in a loop.
- Always-on-top floating video window plus the browser's native picture-in-picture.
- Voice-note converter to mono 48 kHz Ogg Opus in Downloads/GB Voice Notes.
- yt-dlp refreshes itself: every two weeks GB compares the newest published yt-dlp version with the one it has and replaces an outdated copy, so it keeps working as sites change.
- Bookmarks with folders: a star in the address bar that opens a folder menu, a manager page at `gb://bookmarks/` with rename, reorder, delete, and import or export of a standard Netscape bookmarks HTML file. The start page shows your bookmarks and the sites you visited recently.
- History: recorded for normal windows only (never incognito, never the Tor window), a page at `gb://history/` with search, entries grouped by day, delete one entry, delete a date range, clear all, and an optional "clear history when GB closes" setting.
- Translation: a translate button in the toolbar translates the visible text of the page in place, keeping the layout, with a "restore the original" action. The provider is pluggable: a free Lingva-style public instance by default, or a LibreTranslate-compatible server with an optional API key for a paid one. Translation can be turned off entirely in settings.
- Password manager: detects login forms, fills a saved login on return (same origin only), offers to save after you submit, and offers a generated strong password on sign-up forms. Saved logins live in one file encrypted by the operating system vault (Electron safeStorage), and are managed in Settings, where you can show, edit and delete them.
- Image saver: pick the images on a page, see them in a grid with size and type, tick the ones you want, filter by size and type, sort by size or order, save all or save the selection into Downloads/GB Images. Nothing is downloaded until you press save, and the grid only reuses images the page already loaded.
- Tab sleeping: a background tab nobody has looked at for a while gives its memory back and shows a small sleep mark in the tab strip; clicking it reloads the same page and returns to where you were. The idle time is set in settings.
- Data saver: holds images and media back until you ask, shows a data-saver icon in the toolbar, and a banner with one action that loads the images on that page only.
- Performance readout in settings: memory in use, live and sleeping tab counts, and bytes this session downloaded.
- A full settings window with search: appearance, shields and per-site overrides, data and data saver, downloads, Tor, language, performance, about.

## Known limits
- No Chrome extension support in this version.
- The voice-note converter writes a correct file; whether a site shows it as a voice note is decided by the site, not the browser.
- Cross-origin iframes cannot be read, so the per-video button does not appear inside them; use the toolbar download control.
- Tor is blocked in Egypt, using circumvention tools carries legal risk there, and .onion sites carry real risk. That is why the feature ships disabled.
- GB's own network traffic is limited to three named sources and nothing else: yt-dlp.exe from the yt-dlp GitHub releases, and ffmpeg.exe plus ffprobe.exe from the BtbN FFmpeg-Builds release, each checked against the publisher's own SHA-256 checksums before use, plus the GitHub Releases update check described above. No telemetry, no analytics, no ads, no prefetching.
- The tools land in `%APPDATA%\GB\tools`, not next to the program, because an installed copy lives in Program Files and cannot write there. If you prefer to place the files yourself, put `yt-dlp.exe`, `ffmpeg.exe` and `ffprobe.exe` in the `bin` folder inside the GB folder and GB uses those instead.
- Translation sends the page text to the provider you chose. Free public instances are rate-limited, sometimes down, and their availability is not in our hands; when one does not answer GB says so and leaves the page untouched. Nothing is translated, and nothing is sent, unless you press translate. Turn it off completely in Settings.
- The password store is a convenience store protected by the operating system, not a replacement for a dedicated password manager such as Bitwarden or 1Password. If the OS cannot encrypt (for example a Linux machine with no keyring), GB refuses to save passwords and says so in both languages rather than writing them unencrypted.
- Passwords are only filled on the exact origin they were saved for, never inside a cross-origin iframe, and never in incognito or Tor windows.
- The image grid and the per-video button read only what the page has already loaded. Images inside cross-origin iframes are not seen, and nothing is fetched to fill a gap.
- Waking a sleeping tab is a fresh load of the same address, so a half-filled form is lost. Scroll position comes back.
- Data saver blocks image and media requests; a site that draws its images with scripts may look broken until you press the banner action.
- The assistant needs a provider and a key of your own; GB ships neither a model nor a key. The page text goes to the provider you configured, and only when you press a button.
- The app lock is a screen lock over the browser, not encryption of the browsing profile: anyone with access to the files on the machine can read the data, and the lock only stops the app from opening. If you forget the password, close GB and delete lock.json from its data folder; that removes the lock and does not decrypt or delete any browsing data.
- See REMAINING.md for what is still open in v1.

See [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md). MIT licensed.
