# Handoff

Last updated: 2026-12-27. Health snapshot only — the board
(https://github.com/users/chm-dev/projects/3) is the source of truth;
see `AGENTS.md` § Board workflow for how to pick up work.

## Current state — S01 / #55, awaiting user acceptance

- **#55 "Tauri perf: push-based cwd and file-mtime tracking (remove
  polling IPC)" is implemented on `session/s01-push-cwd-mtime` (cut from
  `main` `0b7e70c`) — do NOT merge to `main` until the user accepts.**
  Commits: `b5f2807` feat(tauri) backend push; `2148a1e` docs decision
  record; `68b0557` fix backend stale mtime observation + cwd post-poll
  guard; `99d4b99` feat(renderer) push subscriptions; `64e473f` fix
  (renderer) focus refresh, watch cleanup leak, failed-save pending;
  plus this docs commit. History/detail: top `PROGRESS.md` entry.
- **What changed:** backend watchers replace polling IPC — per-terminal
  500 ms cwd watcher (same source as `Terminal::cwd`) emitting
  change-only `terminal-cwd-changed`, and a refcounted 3 s
  `FileMtimeWatcher` emitting `file-mtime-changed` (plus
  `watch_file_mtime`/`unwatch_file_mtime`; `write_text_file` re-baselines
  on Save). Renderer: StatusBar and EditorComponent subscribe instead of
  polling; one-shot `get_terminal_cwd`/`get_file_mtime` kept for initial
  reads. Windows watcher path is code-reviewed only — no Windows runtime.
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
  Caveats: profile ran with `WEBKIT_DISABLE_DMABUF_RENDERER=1`
  (llama-server held ~22 GiB VRAM); active per-minute rates are not
  apples-to-apples (raf span 20.55 s vs 35.61 s) — compare raw deltas.
  #52 stop rule: no further perf work without a new measured issue.

## How to test

1. `git checkout session/s01-push-cwd-mtime`; run the built artifacts
   from `npm run build` (or `tauri dev`) with an isolated config — do
   not touch the live `~/.config/com.flexterm.app/config.json`.
2. `cd` in a terminal → status bar updates instantly; `cd` in a
   background terminal → focused path unchanged.
3. Edit a file externally → editor shows the modified flag; own Save →
   no false flag; Save As / closing the editor → no stale events.
4. Alt+arrow and click-into-component → status bar refreshes.
5. Typing echo unchanged.

## Next steps

1. User tests/accepts. On acceptance: merge `session/s01-push-cwd-mtime`
   into `main` with `fixes #55`, board → Done. On rejection: return to
   In progress with a comment.
2. Then **#53** (fresh-install defaults, S, Backlog).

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
  process left running. Untracked `experiments/tauri-profile` +
  `layout-fixtures` (left by the lead) to be removed after handover;
  `experiments/electron-return/app` is pre-existing. Untracked
  `experiments/` is not part of this change.
- Other open items: #44 stay-on-Tauri decision context in
  `docs/research/electron-return/`; Wayland refused; updater/signing
  parked. Deferred: flexlayout-react 0.7.15 → 0.11.2 and @xterm/xterm
  5.5 → 6.0 (reasons in `PROGRESS.md`).
