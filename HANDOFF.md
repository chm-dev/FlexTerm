# Handoff

Last updated: 2026-12-30. Current state + next steps only — history is in
`PROGRESS.md`; the board (https://github.com/users/chm-dev/projects/3)
is the source of truth. Read `AGENTS.md` first for workflow and rules.

## Current state

- **Session S06 ready for user test** on branch
  `session/s06-terminal-metadata-topbar` (cut from `main` `c04d31e`).
  Implemented and lead-verified; **awaiting user acceptance — do not
  merge yet.** Issues #2, #3, #80, #81 are In review, awaiting user
  acceptance. #14 was closed as stale → Done (user decision), not on
  this branch; #82 was created Backlog/M.
- Known outside S06: CI on `main` currently fails at the Rust dependency audit step (both OSes) — #83; the branch CI hits the same step after its compile/test gates.
- **#2 — status-bar terminal metadata:** focused terminal shows, left
  to right, history • folder icon + path • PID (copy-icon button +
  bare digits, `PID 1234` tooltip; clicking copies the PID, Copy→Check
  for ~1 s) • active subprocess (busy child name/`busy`: bold 700,
  accent colour, monospace, 110% size; `idle` normal, not uppercased).
  Dot dividers appear only between two present modules (history
  divider only when a following module exists); Windows is PID-only;
  hidden for editor/workspace and unknown PID. Linux busy + child name
  reuse the existing 500 ms watcher; new `terminal-metadata-changed`
  event and `get_terminal_metadata` command.
- **#3 — dynamic terminal tab names:** `dynamicTabNames` setting
  (default off) names tabs `<shell>: <folder>` from cwd pushes; home
  shows `~` via Tauri `homeDir()`; user renames are never clobbered.
- **#80 — `flt <folder>`:** already worked; fixed bare `name:line`
  arguments (`sub:42`, `Makefile:12`).
- **#81 — top-bar glow:** 30 s linear rotation, independent of the
  existing scale/opacity fade-in.

## How to test

- **#2:** focus a terminal — status bar shows path then PID (hover
  PID for its tooltip, click the copy icon to copy the digits); run
  a command → bold accent child name (e.g. `cargo`), prompt → normal
  `idle`; focus an editor or workspace → metadata disappears.
- **#3:** Settings → Terminal → enable *Name tabs by current folder*;
  `cd` between folders (home → `~`); rename a tab by hand and `cd`
  again — the rename must survive; toggle off — applied names stay.
- **#80:** from any shell, `flt <folder>` opens a terminal there;
  `flt sub:42` (bare folder with line suffix) opens it too.
- **#81:** Ctrl+T — the top-bar glow slowly rotates.
- Windows live paths (ConPTY, PID display, `flt` hooks) are
  user-only manual tests; CI builds the Windows target on push.

## Verification (lead, final tree)

`npm test` 607/607 (41 files); `cargo test --locked` 219 passed;
`cargo fmt --check` and `cargo clippy --locked --all-targets -- -D
warnings` clean; `npm run build` exit 0 (deb 9.79 MiB, AppImage
91.99 MiB), rerun after the #2 review revision. Windows
`foreground.rs` checked standalone under
`x86_64-pc-windows-msvc` (`-D warnings` clean); full Windows build
runs in CI (no `llvm-rc` locally). No live app launched.

## Known residuals

- The 500 ms poll may miss short-lived commands; shells without job
  control read as idle.
- Windows is PID-only — best-effort foreground heuristic is #82.
- #3 prefix falls back to `Terminal` when a tab has no explicit
  `shellId`; toggle-off keeps applied names; shape fallback if
  `homeDir()` fails.
- #80 WSL `flt` path handling and bare `flt` (no args) unverified.

## Parked / deferred (unchanged)

- Parked, user-only (`manual-test`, assigned to chm-dev): #71,
  #74–#79 (screen reader, multi-monitor DPI, Windows ConPTY/quake,
  `cmd` `flt`/clipboard, NSIS, quake fatal path).
- Pre-release gates: M3 B1/B2/B6, M4 perf battery, M5 packaging/updater.
- Deferred: flexlayout-react 0.7.15 → 0.11.2, @xterm/xterm 5.5 → 6.0.

## Next steps

1. User tests S06 on the branch (see above).
2. On acceptance: merge `--no-ff` with `fixes #2 #3 #80 #81`, close
   the issues / board Done, delete the branch. On rejection: return
   issues to In progress with a comment.
3. #82 remains Backlog; Parked #71/#74–#79 and deferred items
   unchanged.
