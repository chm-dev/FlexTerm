# Handoff

Last updated: 2026-12-27. Health snapshot only — the board
(https://github.com/users/chm-dev/projects/3) is the source of truth;
see `AGENTS.md` § Board workflow for how to pick up work.

## Current state

- **S02 — Config & shell options: accepted and merged.** Merged into
  `main` via `--no-ff` with `fixes #34 #53 #56 #57`; session branch
  `session/s02-config-shell-options` deleted; issues #34/#53/#56/#57
  closed and board Done. User acceptance 2026-12-27 after tests were
  green. History detail: top `PROGRESS.md` entry.
- **What shipped.** #34: `disabledShells` setting (missing = all
  enabled), one order-preserving backend filter for pickers/actions,
  spawn falls back past disabled/stale shells, Settings Shell
  checkboxes; running terminals untouched. #57: `npm run
  build:unpackaged` = `tauri build --no-bundle`. #53: fresh-install
  default is a 50/50 Terminal/Editor row with a plaintext help buffer
  in the editor tab; generic new editor tabs open empty; saved
  layouts untouched. #56: opt-in history — global `saveHistoryAuto`
  (default off; Settings checkbox) seeds per-terminal `saveHistory`
  at creation; legacy tabs normalize OFF; HST status-bar toggle
  (focused terminals only, before current path; green filled ON /
  hollow bordered OFF) and the terminal right-click context-menu
  item share the same per-terminal state/handler — the menu item
  shows the action labels `Enable scrollback saving` (when OFF) /
  `Disable scrollback saving` (when ON), no checkmark. Toggling OFF
  deletes the history file, ON captures the buffer; no load/save
  when OFF.
- **Verification.** `npm test` 451/29 files; full `npm run build` ✓
  (deb 9.46 MiB, AppImage 91.69 MiB); `cargo test` 166 and `cargo
  check --all-targets` clean. No Windows runtime (compile-audited
  only); the lead launched no live app; live config untouched.
- **Known edges / residuals.** #34 UI is more conservative than the
  backend: it cannot uncheck the last built-in even when a usable
  custom profile exists (backend would allow it). A save already in
  flight when toggling #56 OFF could theoretically land after the
  delete (future flushes are gated OFF). HST focus fixed via
  `onMouseDown` prevention.

## Next steps

- **Next roadmap session: S03 — Hardware + Monaco research** (#37,
  #6 — list only). No pre-start user work; after research the user
  reviews #37 and decides Monaco bindings. Do not start unprompted.

## Environment / cleanup state

- Linux Mint 27 / Ubuntu 26.04, glibc 2.43, X11/Cinnamon, RTX 3090.
  Live config `~/.config/com.flexterm.app/config.json`; old Tauri /
  Electron dirs are read-only migration sources. Alt+` belongs to the
  running `flexterm` — quit it before launching another; identify
  windows by PID, never by title. Build deps: build-essential pkg-config
  libwebkit2gtk-4.1-dev libxkbcommon-dev libsoup-3.0-dev
  libayatana-appindicator3-dev libxdo-dev libssl-dev librsvg2-dev
  patchelf.
- Cleanup: S02 verification was build/test-only — live config
  untouched, no `flexterm` process left running; session branch
  deleted. Other open items: #44 stay-on-Tauri decision context in
  `docs/research/electron-return/`; Wayland refused; updater/signing
  parked. Deferred: flexlayout-react 0.7.15 → 0.11.2 and
  @xterm/xterm 5.5 → 6.0 (reasons in `PROGRESS.md`).
