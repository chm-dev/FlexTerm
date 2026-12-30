# Handoff

Last updated: 2026-12-30. Current state + next steps only — history is in
`PROGRESS.md`; the board (https://github.com/users/chm-dev/projects/3)
is the source of truth. Read `AGENTS.md` first for workflow and rules.
Internal shell alias renamed `ft` → `flt` (all hooks, uncommitted) —
rebuilt release binary ready; re-test `flt` (not `ft`) in the live
round, including Windows cmd/pwsh/WSL.

## Current state

- **CR #59 FAIL fixes — done, uncommitted, awaiting user test.**
  Branch `fix/cr-59-remediation` (do **not** switch branches). Issue
  #59 stays **open**, board **In Review** — merging to `main` and
  closing #59 are gated by the user's live test round. All
  regression-round FAILs addressed (detail: `PROGRESS.md`, 2026-12-29
  "FAIL fixes" entry):
  - §7.1 Shift+Tab trap (WebKitGTK `Unidentified`), §7.4 dirty-dot
    accessible name, §3.1 corrupt layout → `{success:false}`,
    §5.4 Electron migration gated on genuine first run.
  - §4.4 scrollback watermark seeded from loaded history; §1.10
    Ctrl+S external-change confirm; §1.8 Save As re-attempts a failed
    read; §1.11 spreadsheet close prompts when data present.
  - §2.1/§2.8 cold-start CLI: FlexLayout had no active tabset on a
    fresh model, so drained tabs were silently dropped — fixed with
    a first-tabset fallback. §4.6 splitter drag restores terminal
    focus; §4.7 signal deaths report `128 + signal` (vendor P3).
  - §1.1 reclassified: `xdotool windowclose` is `XDestroyWindow`
    (uninterceptable); genuine WM close (`wmctrl`) fires
    `CloseRequested` and the guard works. Dirty-close prompt now
    offers Save/Discard/Cancel (`DirtyCloseModal`).
  - §6.6 accepted as a platform limitation: GTK `GtkFileChooserWidget`
    hard-codes `g_strstrip` on the filename portion (via
    tauri-plugin-dialog 2.9.0 → rfd 0.18.0 GTK3). Backend stays
    verbatim; Windows expected to trim too, live-unverified.
- **Windows compile fix — committed and pushed (`c405784`).** CI run
  #50 fully green on both OSes (NSIS + deb/AppImage artifacts).
  Windows **live** paths remain unverified.

## Verification

- **Linux, after all fixes (lead):** `npm test` **564/564**,
  `cargo test --locked` **208/208**, fmt/clippy clean, full
  `npm run build` exit 0 (deb 9.80 MiB + AppImage 92.00 MiB).
- **Live-verified this round (debug, isolated config):** CLI cold
  start (single + two files, plus forwarding), WM close via
  `wmctrl` (prompt + Esc keeps edits), Save choice on IPC close
  (Save writes, Discard discards, cancel aborts multi-dirty),
  splitter-drag focus restore, spreadsheet close guard.
- **Release smoke (lead):** cold launch of the fresh release binary
  with two file args opened both (persisted layout shows both
  `filePath`s; `startup:` line in `app.log`).

## Residual risks / not live-checked

- User-only: tray Quit (§1.2) and tray-click activation (§6.2 tray
  half), screen-reader announcement (§7.3), multi-monitor (§6.3).
- Windows live set: ConPTY/PEB cwd, quake slide + bounds, `cmd` `flt`
  hook, clipboard copy/paste, NSIS install/uninstall, Save As spaced
  names, Windows pilot-absence proof.
- Known residuals: an edit <50 ms before a spreadsheet close may
  close unprompted (debounce window); §6.6 spaced-name trim (above);
  `pilot` capability inert in release by design (debug-only
  registration). Prior parked items unchanged: M3/M4/M5.

## Next steps

1. User live-test round on the rebuilt release binary
   (`src-tauri/target/release/flexterm` / bundles, or `npm run
   build`): re-run the affected §1/§2/§3/§4/§5/§7 checks from
   `docs/cr59-regression-test-plan.md`, plus the user-only items.
2. Only then: commit `fixes #59`, merge to `main`, close #59,
   board → Done.
