# Release checklist

Run every line before a zip. A release is only done when all of it passes.

## 1. The tree

- [ ] `git status` is clean, and the last commit is the change being released.
- [ ] The version in `package.json`, `package-lock.json` and `src/main/config.js`
      is the same number, and it is higher than the published one.
- [ ] `build.publish[0].releaseType` is `release`.

## 2. The checks

- [ ] `npm run check` — every JavaScript file parses.
- [ ] `npm test` — the suite passes: channels, shortcuts, urls, i18n, settings,
      store, focus, one check per feature.
- [ ] `npm run smoke` on a packaged build of the same sources: it prints PASS
      and exits 0. The workflow runs this itself on the Windows build and stops
      the release when it fails, so a run here is a second look, not the gate.

## 3. A real launch

- [ ] Start the app on a clean profile and confirm the window opens, the start
      page loads, and the terminal shows no `[ipc]` errors.
- [ ] Open a page, open a second tab, close it, reopen with Ctrl+Shift+T.
- [ ] Ctrl+N opens a second window; its sidebar state is its own.
- [ ] Open every `gb://` page in a tab and confirm no renderer error appears in
      the log (`test/pages-smoke.sh`).
- [ ] Extensions: load a folder, see it listed, turn it off and on, open its
      page, remove it, and confirm the folder is still on disk afterwards.
- [ ] Identity: a normal tab reports a user agent with no Electron and no GB
      token (WhatsApp Web loads its sign-in page instead of a "use Chrome" wall).
- [ ] Apps: install the page in front of you, open it in a window with no tabs
      and no address bar, and the sign-in made inside it survives a restart.
- [ ] Notifications: a site asks once and the answer is remembered, a blocked
      site reads as denied in the page, and a test alert appears where the panel
      says it will.
- [ ] Nothing remembered: after a visit with the defaults, no history file is
      written at all; a cookie set before a restart is still there after it; and
      turning history on records the next visit.
- [ ] Memory panel: the numbers are sane (memory matches the process list, profile
      size matches the folder), and clearing the caches frees something without
      removing bookmarks or settings.
- [ ] Audio mixer: open the panel, set a tab's level and confirm the page's own
      media element takes the new volume, mute and unmute it, and confirm the
      level comes back on a fresh launch for the same site.
- [ ] Whole page: the whole-page shot on a short page, an ordinary article and a
      very long page. The picture's height must equal the page's scroll height,
      its top must be the top of the page, its bottom the footer, and it must not
      be blank or one flat colour.
- [ ] Screenshot: Ctrl+Shift+S opens the annotator over the page, the page is not
      clickable while it is open, pen, arrow, rectangle and text all draw, undo
      takes the last one back, copy puts the picture on the clipboard, save writes
      a png with the offered name, and closing leaves the page as it was. In
      Arabic the toolbar reads right to left and Arabic text on the picture is
      joined and right to left.
- [ ] Command palette: the shortcut opens it over the window, typing filters as
      you type, the arrows move and Enter runs the highlighted row, Escape closes
      it, an empty list fires nothing, a shortcut that clashes is refused, and in
      Arabic the box reads right to left and Arabic text matches.

## 4. Both languages, all three layouts

For each of `strip`, `sidebar`, `both`, in Arabic and in English:

- [ ] The tab strip draws the right number of tabs with `+` on the correct side.
- [ ] The sidebar panel lists every tab, grouped, with the active one marked.
- [ ] The address bar, toolbar and menus follow the language direction.

## 5. The zip

- [ ] Build with `NO_SYNC=1 /workspace/build-gb.sh`.
- [ ] The zip contains full `LICENSE`, full `THIRD-PARTY-NOTICES.md`, the repo
      `.gitignore`, and `releaseType: release` in `package.json`.
- [ ] Diff the zip against `main` in both directions; only the intended files
      differ, and the file count matches.
- [ ] Every file in the zip parses.
- [ ] Record the size and sha256 in the report.

## 6. The report

- [ ] What was built, and what was verified, with captures.
- [ ] What only a real Windows machine can confirm.
