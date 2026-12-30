# Handoff

Last updated: 2026-12-30. Current state + next steps only — history is in
`PROGRESS.md`; the board (https://github.com/users/chm-dev/projects/3)
is the source of truth. Read `AGENTS.md` first for workflow and rules.

## Current state

- **Session S06 ready for user test** on branch
  `session/s06-terminal-metadata-topbar` (cut from `main` `c04d31e`).
  Implemented and lead-verified; **awaiting user acceptance — do not
  merge yet.** Issues #2, #3, #80, #81, #84 are In review, awaiting user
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
  (default off) names tabs `${shellBase}:${folder}` (no space, e.g.
  `bash:Documents`, `bash:~`) from cwd pushes; home shows `~` via
  Tauri `homeDir()`. Shell-less tabs resolve the real default shell
  (node `shellId`, then `settings.defaultShell`, then the first
  available shell) and the sweep re-runs when that fallback resolves,
  so legacy `Terminal: ~` auto names migrate to `bash:~`. User
  renames are sticky (tracked explicitly, and skipped while a
  rename textbox is open); genuine custom names are left alone.
  Tab titles ellipsize via `.flexlayout__tab_button_content`
  (`display: block; min-width: 0`, max-width 188px).
- **#80 — `flt <folder>`:** already worked; fixed bare `name:line`
  arguments (`sub:42`, `Makefile:12`).
- **#81 — top-bar border glow:** original halo
  animation restored (no halo spin). The `.top-bar__panel` border
  is a cyclic conic gradient (green/blue/white) whose angle
  animates via `@property --top-bar-angle` over 3 s linear
  infinite (user-tuned from 10 s); the `launcher-bar-in` entry
  animation is kept, and
  reduced motion leaves the static conic border. Visual acceptance
  is the user's.
- **#84 — top-bar close/settings:** no close X in the header; the
  settings gear (`Settings (Ctrl+,)`, `Open settings`) sits at the
  top-right of `.top-bar__head`, no longer in the lower rail, and
  still closes the bar and opens Settings. The bar still closes via
  Esc, Ctrl+T, outside click and action selection; the rail now
  contains only the shells row.

## How to test

- **#2:** focus a terminal — status bar shows path then PID (hover
  PID for its tooltip, click the copy icon to copy the digits); run
  a command → bold accent child name (e.g. `cargo`), prompt → normal
  `idle`; focus an editor or workspace → metadata disappears.
- **#3:** Settings → Terminal → enable *Name tabs by current folder*;
  `cd` between folders (`bash:Documents`, home → `bash:~`);
  pre-existing `Terminal: ~` tabs migrate on startup; rename a tab
  by hand (including mid-edit) and `cd` again — the rename must
  survive; long names ellipsize; toggle off — applied names stay.
- **#80:** from any shell, `flt <folder>` opens a terminal there;
  `flt sub:42` (bare folder with line suffix) opens it too.
- **#81:** Ctrl+T — the top-bar border glow rotates (3 s);
  the halo itself no longer spins.
- **#84:** Ctrl+T — no close X in the header; the settings gear is
  at the top-right and opens Settings (closing the bar); Esc or an
  outside click still closes the bar.
- Windows live paths (ConPTY, PID display, `flt` hooks) are
  user-only manual tests; CI builds the Windows target on push.

## Verification (lead, final tree)

`npm test` 612/612 (42 files); `cargo test --locked` 219 passed;
`cargo fmt --check` and `cargo clippy --locked --all-targets -- -D
warnings` clean; `npm run build` exit 0 (deb 9.79 MiB, AppImage
91.99 MiB), rerun after the #3/#81 review fixes and again after
the #84/user 3 s tweak; built CSS verified for the #2 busy style,
the #81 `@property --top-bar-angle`/conic border at 3 s (no
`top-bar__close`), and the tab-content ellipsis rule.
Windows `foreground.rs` checked standalone under
`x86_64-pc-windows-msvc` (`-D warnings` clean); full Windows build
runs in CI (no `llvm-rc` locally; branch CI run queued). No live
app launched.

## Known residuals

- The 500 ms poll may miss short-lived commands; shells without job
  control read as idle.
- Windows is PID-only — best-effort foreground heuristic is #82.
- A persisted (pre-session) user rename that exactly matches an
  auto shape (e.g. `bash: other`) is indistinguishable from a
  machine name and may be migrated; live renames are protected.
  Toggle-off keeps applied names; shape fallback if `homeDir()`
  fails. Shell-less tabs use the current default/first available
  shell at naming time.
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
