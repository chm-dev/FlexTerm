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
- **CI green-up — three follow-up commits, all pushed.** Run #46 failed
  both jobs for reasons unrelated to the compile fix: the toolchain step
  lacked the `rustfmt, clippy` components (the new fmt/clippy gates
  errored "not installed"), and the explorer-gate context-menu test
  hardcoded POSIX cwd `/tmp` + Linux-only labels — both fixed (`5ea7837`;
  539 frontend tests green on Windows locally). Run #48 cleared
  fmt/tests/check but failed **clippy on both runners** (first-ever 1.95.0
  execution): two `collapsible_match` violations in the window-event
  handler — collapsed into match guards (`145935f`). Run #49 cleared
  clippy too but failed the **dependency audit** (first real run):
  zbus 5.19.0 / RUSTSEC-2026-0724 (published 2026-12-26) — bumped to
  5.19.1 in the lock (patch fix; local `cargo audit` exit 0,
  `cargo check --locked` green). Run #50 is the first candidate for a
  fully green CI.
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
- A built NSIS installer from the fixed tree sits at the repo root:
  `FlexTerm_1.0.0_x64-setup.exe` (untracked test artifact — do not
  commit; delete after testing).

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
- **CI:** run #46 → round-1 issues; run #48 → 1.95 clippy
  (`collapsible_match`); run #49 → dependency audit (zbus, now bumped).
  Each gate has now actually executed at least once; 1.95 clippy still
  can't run locally (the Windows toolchain lacks the components), but
  cargo-audit now can (installed locally, exit 0 on the current lock).
  Triage any red gate in run #50 before calling Windows green.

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

1. Check run #50 (the zbus lock bump) — triage any red gate before
   calling Windows green; the build/audit/upload steps run for the first
   time once the audit passes.
2. User verifies the Windows build: `npm run build` on the branch, or
   run the kept installer `FlexTerm_1.0.0_x64-setup.exe` (built from
   the fixed tree).
3. User runs the tester checklist in `docs/cr59-regression-test-plan.md`,
   highest-sensitivity sections first (editor dirty guards, CLI/tab IDs,
   PTY, config, CSP). Back up `%APPDATA%\com.flexterm.app\` first; quit
   any running `flexterm` (quake hotkey is fatal on double-launch).
4. On acceptance: `fixes #59`, merge to `main`, close #59, move the
   board item to Done.
