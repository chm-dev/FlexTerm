# Handoff

Last updated: 2026-12-27. Health snapshot only — the board
(https://github.com/users/chm-dev/projects/3) is the source of truth;
see `AGENTS.md` § Board workflow for how to pick up work.

## Current state

- **S01 / #55 accepted and merged.** Push-based cwd + file-mtime
  tracking (backend watchers replacing 500 ms / 3 s polling IPC;
  `terminal-cwd-changed` / `file-mtime-changed` subscriptions) was
  accepted by the user 2026-12-27, merged into `main` via `--no-ff`
  with `fixes #55`, and the session branch
  `session/s01-push-cwd-mtime` was deleted. Issue #55 is closed and
  Done on the board. History/detail: top `PROGRESS.md` entry.
  Windows watcher path is code-reviewed only — no Windows runtime.
- **New issue #58 (Backlog)** — separate, NOT part of #55: pre-existing
  PTY output transport issue under a 2M-line flood (Tauri Channel
  fetch backlog), found during #55 acceptance testing. This is the new
  measured issue under the #52 stop rule; perf work beyond #55 now
  needs #58 (or another measured issue).
- **Verification (lead-run, 2026-12-27):** `cargo test` 150 passed,
  0 failed; `cargo check --all-targets` clean; `npm test` 421 passed /
  27 files (main baseline 384/26); `npm run build:react` ✓; full
  `npm run build` ✓ (deb 9.44 MiB, AppImage 91.65 MiB). Live #52
  profile (isolated `/tmp` configs, release binary before/after):
  idle 179.98 → **0.00 req/min** (settle 182.99 → 0.00); active has no
  cwd/mtime IPC (`write_terminal` 1384 both runs); CPU ≈ same
  (idle 2.76% → 2.52%; active 34.70% → 35.40%); rAF idle/settle
  identical (62.2 fps, p95 17 ms). Raw logs:
  `/tmp/flexterm-s01-profile/logs/s01-before|after`.

## Next steps

- **Next roadmap session: S02 — Config & shell options (#53, #56, #34,
  #57).** Do not start unprompted. S02 has USER WORK gates that need
  the user's decisions first: fresh-install defaults (#53), scrollback
  scope/behaviour (#56), and confirm script name (#57).
- #58 (PTY flood / fetch transport) is Backlog; pick it up separately
  only when scheduled — not part of S01/S02 config work.

## Environment / cleanup state

- Linux Mint 27 / Ubuntu 26.04, glibc 2.43, X11/Cinnamon, RTX 3090.
  Live config `~/.config/com.flexterm.app/config.json`; old Tauri /
  Electron dirs are read-only migration sources. Alt+` belongs to the
  running `flexterm` — quit it before launching another; identify
  windows by PID, never by title. Build deps: build-essential pkg-config
  libwebkit2gtk-4.1-dev libxkbcommon-dev libsoup-3.0-dev
  libayatana-appindicator3-dev libxdo-dev libssl-dev librsvg2-dev
  patchelf.
- Cleanup: live config untouched by #55 verification; no `flexterm`
  process left running; extracted `experiments/` removed. Other open
  items: #44 stay-on-Tauri decision context in
  `docs/research/electron-return/`; Wayland refused; updater/signing
  parked. Deferred: flexlayout-react 0.7.15 → 0.11.2 and @xterm/xterm
  5.5 → 6.0 (reasons in `PROGRESS.md`).
