# Handoff

Last updated: 2026-12-30. Current state + next steps only — history is in
`PROGRESS.md`; the board (https://github.com/users/chm-dev/projects/3)
is the source of truth. Read `AGENTS.md` first for workflow and rules.

## Current state

- **CR #59 merged to `main`.** Branch `fix/cr-59-remediation`
  fast-forwarded into `main` at `0732a22` (pushed). All 69
  consolidated remediation items plus the 10 regression-round FAIL
  fixes landed, including the internal shell alias rename `ft` → `flt`
  (PowerShell/cmd/WSL/fish/bash/sh/zsh hooks). Issues #59, umbrella
  #60 and subtasks #61–#70 are **closed**, board **Done**; #71/#72/#73
  were already Done. CI run #50 green on both OSes (NSIS + deb/AppImage).
- **Verification (2026-12-30, lead):** `npm test` **564/564**,
  `cargo test --locked` **208/208**, fmt/clippy clean. Earlier this
  round: full `npm run build` exit 0 (deb 9.80 MiB + AppImage
  92.00 MiB), release cold-start smoke with two file args OK.
- **Parked, user-only (board Parked, `manual-test`, assigned to
  chm-dev)** — minor, cannot be tested right now; deal with later,
  after merge. Do not mark verified from CI/agent evidence:
  - #74 §7.3 screen-reader announces palette active item
  - #75 §6.3 multi-monitor DPI bounds restore
  - #76 Windows ConPTY / PEB cwd, quake slide + bounds
  - #77 Windows `cmd` `flt` hook + clipboard copy/paste (title/body
    updated from `ft` at merge)
  - #78 Windows NSIS install / uninstall
  - #79 Windows quake registration fatal path, pilot absence, §6.6 trim
- **Known residuals:** edit <50 ms before a spreadsheet close may
  close unprompted; §6.6 GTK `GtkFileChooserWidget` trims spaced
  Save As filenames (accepted platform limitation, Windows half in
  #79); `pilot` capability inert in release by design (debug-only
  registration).

## Parked / deferred (unchanged)

- Pre-release gates: M3 B1/B2/B6, M4 perf battery, M5 packaging/updater.
- Deferred: flexlayout-react 0.7.15 → 0.11.2, @xterm/xterm 5.5 → 6.0
  (reasons in `PROGRESS.md`).

## Next steps

1. User works through Parked #74–#79 when convenient (screen reader,
   second monitor, Windows live set). A failure means a new fix
   branch from `main` + `npm run build` + re-test; no commit until
   acceptance.
2. Pick up Backlog items from the board (37 open); keep `Parked`
   temporary — return items to `Backlog`/`In progress` when resumed.
