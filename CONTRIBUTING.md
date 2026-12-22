# Contributing to GB

Thanks for looking. This is a small desktop browser built on Electron, and the most useful contributions are bug reports with a clear reproduction, small focused fixes, and translations.

## Before you start

- Read the [README](README.md) and the known limits there. Some things look like bugs and are decisions: no extension support in this version, no reading cross-origin iframes, no fetching of extra images.
- Open an issue before a large change, so we can agree on the shape of it first.
- Security problems do not go in an issue. See [SECURITY.md](SECURITY.md).

## Setting up

You need Node.js LTS and a desktop session (Windows is the supported target; Linux and macOS work for development with `npm start`).

```
npm install
npm start
npm run check
```

`npm run check` parses every JavaScript file and must pass before a pull request.

## What a good change looks like

- **Small and focused.** One concern per pull request. A fix and a refactor in the same change are two changes.
- **Matches the code around it.** Plain CommonJS, `'use strict'`, two-space indentation, single quotes, `const` unless reassignment is needed. There is no bundler and no transpiler, and the renderer is plain HTML, CSS and JavaScript.
- **Keeps the security model.** `contextIsolation` stays on, `nodeIntegration` stays off, and every renderer reaches the main process through the narrow API in `src/preload/`. Do not add a new channel that takes an arbitrary path or URL from a page.
- **Keeps both languages.** Every user-visible string lives in `src/locales/ar.json` and `src/locales/en.json`, with the same keys in both. A pull request that adds a string in one file only will be sent back.
- **No new network calls.** Apart from the update check against GitHub Releases, GB makes no request of its own: no telemetry, no analytics, no fonts or scripts from a CDN. The rest of the traffic is what the user's pages and their downloads make.
- **No new dependencies without a reason.** A dependency has to earn its place, and its licence has to be compatible with MIT.

## Builds and releases

- `npm run package` builds the portable folder with electron-packager.
- `npm run dist` builds the installer and the portable exe into `release/` with electron-builder, and publishes them to GitHub Releases when `GH_TOKEN` is set.
- `.github/workflows/build.yml` does the second one on every push to `main`. Do not bump the version in a pull request unless the change is meant to ship.

## Commits and pull requests

- Write the commit subject in the imperative: "Fix tab strip overflow on narrow windows", not "fixed tabs".
- Explain the why in the body when it is not obvious.
- In the pull request, say what you changed, how you tested it, and what you could not test. Screenshots help for anything visual.

## What not to commit

- `node_modules/`, `dist/`, `release/`, and the binaries in `bin/` (`yt-dlp.exe`, `ffmpeg.exe`, `ffprobe.exe`). They are already in `.gitignore`.
- Large generated files, personal paths, or anything from your own machine's Downloads folder.

## Licence of your contribution

By opening a pull request you agree that your contribution is licensed under the MIT licence, the same as the project.
