# Handoff

Last updated: 2027-01-01. Current state + next steps only — history is in
`PROGRESS.md`; the board (https://github.com/users/chm-dev/projects/3)
is the source of truth. Read `AGENTS.md` first for workflow and rules.

## Current state

- **`main` is clean and pushed.** #89 and #90 were accepted after live WebView
  verification and landed: `3c22f24` (`chore(deps): patch zbus to 5.19.3…`,
  `fixes #89`) and `be41bb0` (`fix(menus): one reliable focus ring, guarded
  keys, type-to-filter`, `fixes #90`). Both cards are **Done**; both issues
  close on push.
- **#90 outcome** (so the design is not accidentally undone later): one focus
  ring in every menu, styled on `:focus` — WebKitGTK never matches
  `:focus-visible` for the script focus a mouse-opened menu sets, and a scroll
  box clips outlines, so the option list keeps a 4px ring gutter inside it.
  Each open menu installs one document-capture guard
  (`src/platform/menuKeyboard.js` + `src/hooks/useMenuKeyboard.js`) that owns
  Escape/Tab/Enter/Up/Down/Home/End, swallows ArrowLeft/ArrowRight while a menu
  is open (filter caret sacrificed by design), routes letters and Backspace
  into a filter when the menu passes `onType`/`onBackspace`, and survives focus
  drift. On close: dismissal → opener, activation → the component the action
  targeted (`focus()` on the editor status-bar controller; the guard restores
  the last element focused outside any `[role="menu"]`).
- Frontend 46 files / 660 tests; Rust fmt/clippy/check + 219 tests; `cargo
  audit` exit 0 (four allowed warnings); full `npm run build` produces the
  `.deb` + AppImage.

## Next steps

1. Check the CI run for this push: both OS jobs, including the Rust
   dependency-audit gate (#83) that the zbus bump was meant to clear.
2. Open frontend work: none. Pick the next board item — #82 (Windows
   foreground metadata) is in Backlog.
3. User-only `manual-test` items still open: #74–#79 (assigned to chm-dev).
4. Machine note: a stray `vite` may still be holding `:5173` (started from a
   sandboxed job whose PID namespace is unreachable) — kill it by PID before
   the next `npm run dev`, or the dev URL will mismatch.

## Preview / check

```sh
npm test -- --run          # 46 files / 660 tests
npm run build              # frontend + release binary + .deb + AppImage
```

Live-driving the running app (tauri-pilot on the WebKitGTK/X11 build, real key
events, window captures): see `DEBUGGING.md`.

## Parked / deferred

- #82 (Windows foreground metadata) remains in Backlog for later.
- Open user-only manual tests (`manual-test`, assigned to chm-dev): #74–#79.
  #71–#73 are Done.
- Pre-release gates: M3 B1/B2/B6, M4 perf battery, M5 packaging/updater.
- Deferred: flexlayout-react 0.7.15 → 0.11.2, @xterm/xterm 5.5 → 6.0.
