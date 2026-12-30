# Handoff

Last updated: 2026-12-30. Current state + next steps only — history is in
`PROGRESS.md`; the board (https://github.com/users/chm-dev/projects/3)
is the source of truth. Read `AGENTS.md` first for workflow and rules.

## Current state

- **Next session: S14 — README + static landing page (prepared 2026-12-30).**
  Branch `session/s14-readme-pages` was cut from `main` at `5d82be6`; prep
  covers docs/board/wiki updates plus MIT `LICENSE`. Umbrella #86; #18 README
  (first) → #22 static landing page (`blocked_by` #18); both Backlog. Decisions
  in #86 and wiki S14: MIT license; the landing page is static files committed
  in this repo only — hosting/Pages/branch extraction after acceptance;
  desktop-first, mobile drops the fancy demo; screenshots are stale and must
  be retaken — attractive, cropped feature shots, privacy-checked; wide
  full-screen captures are why the page gets a basic Alt+\` static demo; no
  Download CTA until a release exists; no README CI badge while #83 is red.
- **#17 logo final — Done:** **Folded Prompt** + **Geist Sans SemiBold**
  wordmark; kit in `docs/icons/` (research note, design language, brand board,
  tokens, web exports), committed to `main`; rejected directions are in
  `archive/`. No Tauri/OS icon set yet (follow-up, not S14).
- **S06 accepted and merged to `main` at `22b8a3a` (`--no-ff`,
  `fixes #2 #3 #80 #81 #84`) on 2026-12-30** — user accepted ("all tests are
  green"); the session branch is deleted. Issues #2, #3, #80, #81, #84 are
  closed → Done; #14 was closed as stale → Done. Behavior details and
  verification are in the 2026-12-30 S06 entry in `PROGRESS.md`.
- **Current app facts for docs:** Windows x64 + Linux X11 (Wayland refused;
  no macOS); Windows status bar is PID-only; no GitHub releases/tags yet
  (CI uploads actions artifacts only); default quake shortcut is Alt+\`
  and shortcuts are configurable (`src/platform/shortcuts.js`); config dir
  `com.flexterm.app`.
- **License:** MIT — `LICENSE` is on the S14 branch until accepted/merged.
- Known outside S06: CI on `main` fails at the Rust dependency audit step
  (#83, Backlog/S). #82/#85 Backlog; #31 post-v1; #24 "Test" placeholder.

## Parked / deferred

- Parked, user-only (`manual-test`, assigned to chm-dev): #71, #74–#79
  (screen reader, multi-monitor DPI, Windows ConPTY/quake, `cmd` `flt`/
  clipboard, NSIS, quake fatal path).
- Pre-release gates: M3 B1/B2/B6, M4 perf battery, M5 packaging/updater.
- Deferred: flexlayout-react 0.7.15 → 0.11.2, @xterm/xterm 5.5 → 6.0.

## Next steps

1. Run S14 from the prepared branch: #18 README first (retake screenshots with
   user go-ahead, use `docs/icons/`, MIT `LICENSE`), then #22 static landing
   page after it. Verify locally and hand over; hosting/extraction/deploy only
   after acceptance.
2. After S14: pick #85/#82/#83 or the next roadmap session (S03–S05, S07–S13).
3. #17 follow-up (Tauri/OS icon set) and the first GitHub release are separate,
   unscheduled items; do not fold them into S14.
