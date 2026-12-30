# Handoff

Last updated: 2026-12-30. Current state + next steps only — history is in
`PROGRESS.md`; the board (https://github.com/users/chm-dev/projects/3)
is the source of truth. Read `AGENTS.md` first for workflow and rules.

## Current state

- **#17 logo final — Done:** **Folded Prompt** + **Geist Sans SemiBold**
  wordmark; lifted `#151517` page, lime→blue rim, optional ambient glow. The
  kit in `docs/icons/` (research note, design language, brand board, tokens,
  web exports) is committed to `main`; A/B/D, the Geist Mono lockups and the
  old board are in `archive/`. No Tauri/OS icon or top-level README yet.
- **Session S06 accepted and merged to `main` at `22b8a3a` (`--no-ff`,
  `fixes #2 #3 #80 #81 #84`) on 2026-12-30** — user accepted ("all tests are green");
  the session branch is deleted. Issues #2, #3, #80, #81, #84 are closed
  → Done. #14 was closed as stale → Done (user decision), not on this
  branch; #82 (Backlog/M), #83 (Backlog/S) and #85 (Backlog/S, linked
  from #2) are future work.
- Known outside S06: CI on `main` currently fails at the Rust dependency audit step (both OSes) — #83; the current main run is queued as this is written.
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
- **#81 — top-bar border glow:** halo
  removed entirely in the final user `app.scss` tweaks (`518ef11`:
  `.top-bar::before` and `@keyframes top-bar-glow-in` gone, glow
  leftovers cleaned). The `.top-bar__panel` border is a cyclic conic
  gradient (green/blue/white) whose angle animates via `@property
  --top-bar-angle` over 3 s linear infinite; panel `box-shadow` is
  tuned (green 0.15, inset highlight 0.145) and the `launcher-bar-in`
  entry animation is 1.5 s with a 15% stage and a `box-shadow` end.
  Reduced motion leaves the static conic border.
- **#84 — top-bar close/settings:** no close X in the header; the
  settings gear (`Settings (Ctrl+,)`, `Open settings`) sits at the
  top-right of `.top-bar__head`, no longer in the lower rail, and
  still closes the bar and opens Settings. The bar still closes via
  Esc, Ctrl+T, outside click and action selection; the rail now
  contains only the shells row.

## User-visible notes (for regression checks)

- **#2:** status bar shows path then PID (hover PID for tooltip, click
  copy icon); a running command shows a bold accent child name,
  prompt shows normal `idle`; editor/workspace focus hides metadata.
- **#3:** Settings → Terminal → *Name tabs by current folder* names
  tabs `shell:folder` (`bash:~` at home); hand renames survive `cd`.
- **#80:** `flt <folder>` and `flt sub:42` open a terminal there.
- **#81/#84:** Ctrl+T — 3 s rotating border glow, no halo, no close
  X; settings gear at top-right opens Settings; Esc/outside click
  closes the bar.
- Windows live paths (ConPTY, PID display, `flt` hooks) remain
  user-only manual tests; CI builds the Windows target on push.

## Verification (lead, final tree)

`npm test` 612/612 (42 files); `cargo test --locked` 219 passed;
`cargo fmt --check` and `cargo clippy --locked --all-targets -- -D
warnings` clean; `npm run build` exit 0 (deb 9.79 MiB, AppImage
91.99 MiB) on the accepted tree, including the final `518ef11`
`app.scss` tweaks; built CSS verified for the #2 busy style, the
#81 `@property --top-bar-angle`/conic border at 3 s (no halo, no
`top-bar__close`), and the tab-content ellipsis rule.
Windows `foreground.rs` checked standalone under
`x86_64-pc-windows-msvc` (`-D warnings` clean); full Windows build
runs in CI (no `llvm-rc` locally; the current main run is queued). Rust is
unchanged since that check. No live app launched.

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
- #85 (future, Backlog/S): status bar — remove PID copy icon, add
  right-click copy menus for PID / terminal pwd / editor path.

## Parked / deferred (unchanged)

- Parked, user-only (`manual-test`, assigned to chm-dev): #71,
  #74–#79 (screen reader, multi-monitor DPI, Windows ConPTY/quake,
  `cmd` `flt`/clipboard, NSIS, quake fatal path).
- Pre-release gates: M3 B1/B2/B6, M4 perf battery, M5 packaging/updater.
- Deferred: flexlayout-react 0.7.15 → 0.11.2, @xterm/xterm 5.5 → 6.0.

## Next steps

1. **#17 follow-up:** generate the Tauri/OS icon set and build the top-level
   README/landing from `docs/icons/` (separate from the closed research issue).
2. No other active session; pick the next backlog item (e.g. #85, #82, #83,
   or a parked item) and cut a session branch.
3. #82/#83/#85 remain Backlog; Parked #71/#74–#79 and deferred items
   unchanged.
