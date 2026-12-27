# Handoff

Last updated: 2026-12-27. Health snapshot only — the board
(https://github.com/users/chm-dev/projects/3) is the source of truth;
see `AGENTS.md` § Board workflow for how to pick up work.

## Current state

- **S02 — Config & shell options: implemented, awaiting user
  acceptance.** Branch `session/s02-config-shell-options` cut from
  `main` `8ca8cc5` (S01/#55 and #58 already merged there). Commits:
  `8c7839f` (#34 shells), `6eb712a` (#57 `build:unpackaged`),
  `05db0b6` (#53/#56 defaults + history), `eae5d53` (#56 HST focus
  fix), `2454437` (#56 checkbox + context-menu rework), `edba851`
  (#56 context-menu action labels), plus a docs commit. **Not
  merged; no live app was launched; live config untouched.** Issues
  #34/#53/#56/#57 In review; #53/#56 decisions recorded on the
  issues.
- **Features.** #34: `disabledShells` setting (missing = all enabled),
  one order-preserving backend filter for pickers/actions, spawn
  falls back past disabled/stale shells, Settings Shell checkboxes;
  running terminals untouched. #57: `npm run build:unpackaged` =
  `tauri build --no-bundle`. #53: fresh-install default is a 50/50
  Terminal/Editor row with a plaintext help buffer in the editor tab;
  generic new editor tabs open empty; saved layouts untouched. #56:
  opt-in history — global `saveHistoryAuto` (default off; Settings
  checkbox) seeds per-terminal `saveHistory` at creation; legacy
  tabs normalize OFF; HST status-bar toggle (focused terminals
  only, before current path; green filled ON / hollow bordered OFF)
  and the terminal right-click context-menu item share the same
  per-terminal state/handler — the menu item shows the action
  labels `Enable scrollback saving` (when OFF) / `Disable
  scrollback saving` (when ON), no checkmark. Toggling OFF deletes
  the history file, ON captures the buffer; no load/save when OFF.
- **Verification (final, lead-run after the second rework).**
  `npm test` 451/29 files; full `npm run build` ✓ (deb 9.46 MiB,
  AppImage 91.69 MiB); `cargo test` 166 and `cargo check
  --all-targets` clean (unchanged — rework was JS/JSX/SCSS only);
  `build:unpackaged` verified earlier. No Windows runtime
  (compile-audited only). History detail: top `PROGRESS.md` entry.
- **Known edges / residuals.** #34 UI is more conservative than the
  backend: it cannot uncheck the last built-in even when a usable
  custom profile exists (backend would allow it). #56 toggle/state
  machine is unit-tested only — live-verify at acceptance,
  including the checkbox/context-menu wiring from the reworks; a
  save already in flight when toggling OFF could theoretically land
  after the delete (future flushes are gated OFF). HST focus fixed
  via `onMouseDown` prevention.

## Next steps

1. **User tests and accepts S02** (focus on #56 history toggle and
   #34 last-built-in guard behaviour).
2. **On acceptance:** merge `session/s02-config-shell-options` into
   `main` with `--no-ff` + `fixes #34 #53 #56 #57`; close the four
   issues; board → Done; delete the branch. On rejection: return to
   In progress with a comment.
3. **Then next roadmap session S03** (hardware + Monaco research:
   #37, #6 — list only) after acceptance. Do not start unprompted.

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
  untouched, no `flexterm` process left running. Other open items:
  #44 stay-on-Tauri decision context in `docs/research/electron-return/`;
  Wayland refused; updater/signing parked. Deferred: flexlayout-react
  0.7.15 → 0.11.2 and @xterm/xterm 5.5 → 6.0 (reasons in
  `PROGRESS.md`).
