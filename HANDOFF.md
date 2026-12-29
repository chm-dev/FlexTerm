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
- Repo root is clean (no local build artifacts): for the live test,
  download the run #50 NSIS artifact or rebuild with `npm run build`.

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

## CR #59 test round — results (2026-12-29)

Orchestrated subagent run (one agent per test) over
`docs/cr59-regression-test-plan.md` — full results table + sign-off
summary in that file's Results section. Outcome: **44 PASS · 8 FAIL ·
1 split · 1 partial · 2 user-only · 1 N/A**. Linux acceptance bar is
**not** met; 12 findings docs in `docs/CodeReview/` (`cr59-*.md`):
WM-close dirty-guard bypass (§1.1/1.4), Save As after failed read
writes 0 bytes (§1.8), Ctrl+S clobbers external changes (§1.10),
spreadsheet close discards data (§1.11), cold-start CLI drain drops
args (§2.1/2.8), corrupt layout silently overwritten on clean quit
(§3.1), idle reattach `seq=0` duplicates scrollback (§4.4), Electron
migration on existing config (§5.4), UI Save As dialog trims spaces
(§6.6), Shift+Tab escapes modals (§7.1). No source changes or commits
were made during the run; tree holds only the plan + findings docs.

## Next steps

1. Fix the §1–§7 FAILs above (each `docs/CodeReview/cr59-*.md` has
   repro + suspected root cause), then re-run the affected tests.
2. User side, in parallel: Windows live test (run #50 NSIS artifact
   or local `npm run build`), tray checks (§1.2, §6.2 tray half),
   screen-reader announcement (§7.3), multi-monitor (§6.3).
3. Only then: `fixes #59`, merge to `main`, close #59, board → Done.
