# Handoff

Last updated: 2026-12-29. Current state + next steps only — history is in
`PROGRESS.md`; the board (https://github.com/users/chm-dev/projects/3)
is the source of truth. Read `AGENTS.md` first for workflow and rules.

## Current state

- **Windows compile fix — committed and pushed (`c405784`).** The user
  reported the app does not compile on Windows (Linux fine). All
  failures were in Windows-only code paths that had never compiled:
  wrong `GlobalFree` import (lives in `Win32::Foundation`, not
  `System::Memory`), a moved-value borrow in the `quake.rs`
  spawn-failure path, clippy `-D warnings` violations and an
  `unused_mut` warning in Windows-only code, and a config test that
  hardcoded `bash` as the reserved shell id (Windows built-ins are
  `cmd`/`powershell`/`wps`/`wsl`). Every fix is `cfg(windows)`-gated
  or platform-neutral. Details: `PROGRESS.md` (2026-12-29 entries).
- **CI fully green — run #50 (`e56ad2a`), both OSes.** Every gate
  passed, including the first build-bundles run (NSIS + deb/AppImage
  artifacts uploaded). Three follow-up commits got there (`5ea7837`
  toolchain components + explorer-gate test, `145935f` clippy
  `collapsible_match`, `e56ad2a` zbus 5.19.1 for RUSTSEC-2026-0724);
  full history in `PROGRESS.md` (2026-12-29 entries).
- **CR #59 remediation — checkpoint `c859e4a` + the Windows/CI fix
  commits above.**
  Branch `fix/cr-59-remediation` off `main` (`fda1ec7`); do **not**
  switch branches. Issue #59 stays **open**, board **In Review** —
  merging to `main` and closing #59 are gated by the user's live test
  round. Durable context:
  `docs/CodeReview/CodeReview_2026-12-28_post_fixes_summary.md`
  (scope: consolidated-review ED/LT/CF/ST/PT/WN/FS/UI/QA remediation,
  comment-trim pass, CSP regression fix — full list in `PROGRESS.md`,
  2026-12-28 entry).
- A built NSIS installer from the final tree (`e56ad2a`) sits at the
  repo root: `FlexTerm_1.0.0_x64-setup.exe` (untracked test artifact —
  do not commit; delete after testing).

## Verification

- **Windows (2026-12-29, Rust 1.100.1, Node 26.15.1):** fmt/check/clippy
  /test all green (159 passed / 5 ignored, incl. the Win32 clipboard
  round-trips); full `npm run build` exit 0 (NSIS 6.07 MiB); `npm test`
  539/539 green **after** the explorer-gate test fix. Sandbox notes:
  cargo needs `CARGO_TARGET_DIR` pointed at a writable dir (the existing
  `src-tauri/target` is access-denied under the DSH sandbox), and
  vite/esbuild child-process spawn fails with EPERM under the sandbox —
  run `npm run build` unsandboxed.
- **Linux (confirmed 2026-12-29, after CSP fix):** 539 frontend tests,
  203 cargo tests, fmt/clippy/check clean on Rust 1.101.0; full
  `npm run build` exit 0 (deb + AppImage). The Windows fixes do not
  touch Linux-compiled code.
- **CI:** run #50 fully green on both OSes — every gate, including the
  first build + audit executions. 1.95 clippy still can't run locally
  (the Windows toolchain lacks the components); cargo-audit now can
  (installed locally, exit 0 on the current lock).

## Residual risks / not live-checked

- Windows **live** paths unverified: ConPTY/PEB cwd, quake slide +
  bounds, `cmd` `ft` hook, clipboard copy/paste, NSIS
  install/uninstall.
- Live-verified (release, Linux): editor rendering + context menu after
  the CSP fix. Still untested live: close-guard prompts (WM close, tray
  quit, palette quit, preset apply), quake hide/show + bounds, Linux
  activation, and CSP in **dev** mode (`npm run dev`).
- `pilot` capability is inert in release (no Tauri debug gate, so it
  relies on the debug-only plugin registration in `lib.rs`).
- Prior open items unchanged: scrollbar/CLI/`ft` live checks from
  `main`, spreadsheet formula bar/name box, parked M3/M4/M5.

## Next steps

1. User verifies the Windows build: run the kept installer
   `FlexTerm_1.0.0_x64-setup.exe` (built from `e56ad2a`), or download
   the run #50 artifacts.
2. User runs the tester checklist in `docs/cr59-regression-test-plan.md`,
   highest-sensitivity sections first (editor dirty guards, CLI/tab IDs,
   PTY, config, CSP). Back up `%APPDATA%\com.flexterm.app\` first; quit
   any running `flexterm` (quake hotkey is fatal on double-launch).
3. On acceptance: `fixes #59`, merge to `main`, close #59, move the
   board item to Done.
