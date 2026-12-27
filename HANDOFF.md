# Handoff

Last updated: 2026-12-27. Health snapshot only — the board
(https://github.com/users/chm-dev/projects/3) is the source of truth;
see `AGENTS.md` § Board workflow for how to pick up work.

## Current state

- **#58 PTY flood fix — accepted and merged.** Merged into `main`
  via `--no-ff` with `fixes #58`; branch deleted; issue closed;
  board Done. User acceptance 2026-12-27 included the live
  exit-under-flood test (tab closed, exit toast shown). `MAX_BATCH` 64 KiB → 6000 with
  `flush()` slicing (all payloads stay under Tauri's 8192-byte
  direct-`eval` threshold, so the unbounded `__TAURI_CHANNEL__|fetch`
  queue is never used) + a bounded ack credit window (`DataGate`,
  16 slices ≈ 96 KiB; renderer acks `"<seq>:<base64>"` slices after
  `terminal.write` parses them; global seqs, exit/reattach bypass,
  draining wake on reader disconnect). Lead-verified: `cargo test`
  159, `npm test` 425/27, full `npm run build` ✓; live 2M-line flood
  on the release binary: `channelFetch` 0 throughout, rAF 61.7 fps /
  p95 20 ms, post-flood marker write OK, clean quit. History/detail:
  top `PROGRESS.md` entry. Windows/ConPTY compile-audited only.
- **S01 / #55 accepted and merged** (push-based cwd + file-mtime;
  `main` via `--no-ff` with `fixes #55`). Windows watcher path is
  code-reviewed only — no Windows runtime.

## Next steps

- **Next roadmap session: S02 — Config & shell options (#53, #56, #34,
  #57).** Do not start unprompted. S02 has USER WORK gates that need
  the user's decisions first: fresh-install defaults (#53), scrollback
  scope/behaviour (#56), and confirm script name (#57).

## Environment / cleanup state

- Linux Mint 27 / Ubuntu 26.04, glibc 2.43, X11/Cinnamon, RTX 3090.
  Live config `~/.config/com.flexterm.app/config.json`; old Tauri /
  Electron dirs are read-only migration sources. Alt+` belongs to the
  running `flexterm` — quit it before launching another; identify
  windows by PID, never by title. Build deps: build-essential pkg-config
  libwebkit2gtk-4.1-dev libxkbcommon-dev libsoup-3.0-dev
  libayatana-appindicator3-dev libxdo-dev libssl-dev librsvg2-dev
  patchelf.
- Cleanup: #58 live verification used isolated
  `/tmp/flexterm-prof-58-fix` config; live config untouched; no
  `flexterm` process left running. Other open items: #44 stay-on-Tauri
  decision context in `docs/research/electron-return/`; Wayland
  refused; updater/signing parked. Deferred: flexlayout-react
  0.7.15 → 0.11.2 and @xterm/xterm 5.5 → 6.0 (reasons in
  `PROGRESS.md`).
