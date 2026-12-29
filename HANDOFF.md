# Handoff

Last updated: 2026-12-29. Current state + next steps only — history is in
`PROGRESS.md`; the board (https://github.com/users/chm-dev/projects/3)
is the source of truth. Read `AGENTS.md` first for workflow and rules.

## Current state

- **Windows compile fix done — uncommitted, awaiting user Windows
  verification.** The user reported the app does not compile on Windows
  (Linux fine). All failures were in Windows-only code paths that had
  never compiled: wrong `GlobalFree` import (it lives in
  `Win32::Foundation`, not `System::Memory`), a moved-value borrow in
  the `quake.rs` spawn-failure path, three clippy `-D warnings`
  violations in Windows-only code, an `unused_mut` warning, and a config
  test that hardcoded `bash` as the reserved shell id (Windows built-ins
  are `cmd`/`powershell`/`wps`/`wsl`). Details and verification in
  `PROGRESS.md` (2026-12-29 Windows compile fix entry). 6 files changed;
  every fix is `cfg(windows)`-gated or platform-neutral, so the Linux
  state is untouched.
- **CR #59 remediation — safety checkpoint committed and pushed.**
  Branch `fix/cr-59-remediation` off `main` (`fda1ec7`), checkpoint
  commit `c859e4a`; do **not** switch branches. Issue #59 stays
  **open**, board **In Review** — merging to `main` and closing #59 are
  gated by the user's live test round. Durable context:
  `docs/CodeReview/CodeReview_2026-12-28_post_fixes_summary.md`
  (scope: consolidated-review ED/LT/CF/ST/PT/WN/FS/UI/QA remediation,
  comment-trim pass, CSP regression fix — full list in `PROGRESS.md`,
  2026-12-28 entry).
- A built NSIS installer from the fixed tree sits at the repo root:
  `FlexTerm_1.0.0_x64-setup.exe` (untracked test artifact — do not
  commit; delete after testing).

## Verification

- **Windows (2026-12-29, Rust 1.100.1):** `cargo fmt --check`,
  `cargo check --all-targets --locked`,
  `cargo clippy --all-targets --locked -- -D warnings`,
  `cargo test --locked` — all green (159 passed / 5 ignored, incl. the
  Win32 clipboard round-trip tests). Full `npm run build` exit 0:
  frontend + release binary + NSIS bundle (6.07 MiB). Sandbox notes for
  future sessions: cargo needs `CARGO_TARGET_DIR` pointed at a writable
  dir (the existing `src-tauri/target` is access-denied under the DSH
  sandbox), and vite/esbuild child-process spawn fails with EPERM under
  the sandbox — run `npm run build` unsandboxed.
- **Linux (confirmed 2026-12-29, after CSP fix):** 539 frontend tests,
  203 cargo tests, fmt/clippy/check clean on Rust 1.101.0; full
  `npm run build` exit 0 (deb + AppImage). The Windows fixes do not
  touch Linux-compiled code. 1.95 fmt/clippy/audit could not be run
  locally (toolchain lacks components) — CI on 1.95.0 is the first
  execution.

## Residual risks / not live-checked

- Windows **live** paths unverified: ConPTY/PEB cwd, quake slide +
  bounds, `cmd` `ft` hook, clipboard copy/paste, NSIS
  install/uninstall. CI `windows-latest` has never run on this branch —
  the push after merge is its first real gate.
- Live-verified (release, Linux): editor rendering + context menu after
  the CSP fix. Still untested live: close-guard prompts (WM close, tray
  quit, palette quit, preset apply), quake hide/show + bounds, Linux
  activation, and CSP in **dev** mode (`npm run dev`).
- `pilot` capability is inert in release (no Tauri debug gate, so it
  relies on the debug-only plugin registration in `lib.rs`).
- Prior open items unchanged: scrollbar/CLI/`ft` live checks from
  `main`, spreadsheet formula bar/name box, parked M3/M4/M5.

## Next steps

1. User verifies the Windows build: `npm run build` on the branch, or
   run the kept installer `FlexTerm_1.0.0_x64-setup.exe` (built from the
   fixed working tree). The compile fixes are uncommitted per the commit
   rule.
2. User runs the tester checklist in
   `docs/cr59-regression-test-plan.md`, highest-sensitivity sections
   first (editor dirty guards, CLI/tab IDs, PTY, config, CSP). Back up
   `%APPDATA%\com.flexterm.app\` first; quit any running `flexterm`
   (quake hotkey is fatal on double-launch).
3. On acceptance: commit the Windows compile fixes (amend into the
   checkpoint or a follow-up commit — user's call) with `fixes #59`,
   merge to `main`, close #59, move the board item to Done. CI runs on
   push — triage any red gate before calling it done (first Windows run
   + first 1.95 fmt/clippy/audit execution).