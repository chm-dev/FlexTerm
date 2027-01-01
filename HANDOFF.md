# Handoff

Last updated: 2027-01-01. Current state + next steps only — history is in
`PROGRESS.md`; the board (https://github.com/users/chm-dev/projects/3)
is the source of truth. Read `AGENTS.md` first for workflow and rules.

## Current state

- **Batch #85/#88/#87 is implemented on `batch/85-88-87` and is In Review
  awaiting user testing.** The branch came from clean `main` at `9a2bbab`;
  #82 remains Backlog/later. No commit, push, or merge has been made.
- **#85:** the PID copy icon is gone; right-click menus copy PID digits, raw
  terminal cwd, and raw editor path, with keyboard/outside dismissal.
- **#87:** the focused editor's File actions and language selector now live in
  the status bar through a per-editor controller registry; floating controls
  were removed, the language menu is keyboard accessible, and #85 copy menus
  remain intact.
- **Monaco paste:** Ctrl+V and the context-menu Paste command use the existing
  native clipboard IPC and Monaco's paste handler; the configured shortcut is
  handled before terminal capture, with browser fallback unchanged.
- **#88:** Linux-only 1×1 initial sizing plus a WebKitGTK 1×1 request suppress
  Tao's 800×600/GTK implicit floor before saved-bounds restoration. Quake,
  settings, `.resizable(false)`, and Windows paths are unchanged.
- **Verification:** 43 frontend files / 634 tests and 219 Rust tests passed;
  Rust fmt/check passed. `npm run build` completed with exit 0 and produced
  both Linux `.deb` and AppImage bundles.
- **Live check:** an isolated dev instance verified Ctrl+V and the actual
  Monaco context-menu Paste item; the WebView had native clipboard support and
  no `EditContext`. Live config was not modified.
- **App facts:** Windows x64 + Linux X11 only; Wayland refused (exit 1);
  no macOS; Linux CI bundles require glibc ≥ 2.39; no GitHub
  releases/tags yet; quake is the default and only presentation; default
  toggle `Alt+\``; shortcuts configurable; config dir `com.flexterm.app`.

## Preview / check

```sh
python3 -m http.server 4173 -d site --bind 127.0.0.1   # local page
# live: https://chm-dev.github.io/FlexTerm/
npm test -- --run
```

To redeploy after a site change on `main`, let the `Pages` workflow run
(or trigger it from Actions with `workflow_dispatch`). Use the command
above for local preview.

## Next steps

1. User-test #85/#87/#88 and paste in the WebView: copy targets/raw values,
   File actions, language/minimap changes, focus switching, menu clipping, and
   native dialogs; editor Ctrl+V/context-menu Paste, Ctrl+Shift+V, and terminal
   Ctrl+V. For #88 on Linux, verify repeated shrink/grow, quake heights 30%,
   40%, and 50%, and saved-bounds restore. Windows behavior remains manual.
2. After acceptance, commit the batch with the appropriate `fixes #85`,
   `fixes #88`, and `fixes #87` references, merge, and close the board items
   as Done. #82 stays for later.

## Parked / deferred

- #82 (Windows foreground metadata) remains in Backlog for later.
- Open user-only manual tests (`manual-test`, assigned to chm-dev): #74–#79
  (screen reader, multi-monitor DPI, Windows ConPTY/quake, `cmd` `flt`/
  clipboard, NSIS, quake fatal path). #71–#73 are Done.
- Pre-release gates: M3 B1/B2/B6, M4 perf battery, M5 packaging/updater.
- Deferred: flexlayout-react 0.7.15 → 0.11.2, @xterm/xterm 5.5 → 6.0.
