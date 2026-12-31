# Handoff

Last updated: 2026-12-31. Current state + next steps only — history is in
`PROGRESS.md`; the board (https://github.com/users/chm-dev/projects/3)
is the source of truth. Read `AGENTS.md` first for workflow and rules.

## Current state

- **S14 handed over, awaiting user acceptance.** Branch
  `session/s14-readme-pages` (base `main` at `5d82be6`) is pushed to
  `origin`; #86/#18/#22 are **In review** on the board. Not merged, not
  closed, not Done. No app code changed in S14 — docs/site only, so no full
  Tauri build was run; QA (task-6) passed, `npm test -- --run` =
  42 files / 612 tests green.
- **Deliverables on the branch:**
  - `README.md` — light/dark Folded Prompt lockup, features, default
    shortcuts, platforms, build-from-source, config locations, MIT/credits.
    Commits `783b647`, `95797a3`, `666e5b8`.
  - `docs/screenshots/` — 7 curated, synthetic, privacy-clean stills
    (`01-workspace` … `07-settings`); `docs/media/` — drag-drop
    `gif`/`mp4`/`webm`/poster (tab retile: Terminal tab into editor pane →
    two-pane workspace, not a three-pane split). Commits `1ed4f03`,
    `e323980`.
  - `site/` — static, desktop-first landing page (Alt+\` static demo,
    drag-drop video, relative OG paths). Commit `f8a08f8`.
  - MIT `LICENSE` (prep commit `bda4ecd`).
- **App facts:** Windows x64 + Linux X11 only; Wayland refused (exit 1);
  no macOS; Linux CI bundles require glibc ≥ 2.39; no GitHub releases/tags
  yet (CI uploads workflow artifacts only); default quake shortcut `Alt+\``,
  all shortcuts configurable; config dir `com.flexterm.app`. CI on `main`
  is red at the Rust dependency-audit step (#83).
- **Known minor note:** at exactly 960 px the landing-page demo mock editor
  `<pre>` has ~5 px internal horizontal scroll; the page itself does not
  overflow — accepted as-is.

## Preview / check

```sh
python3 -m http.server 4173 -d site --bind 127.0.0.1   # landing page
# README: render on GitHub (light + dark) or locally; all image/link
# targets were checked against docs/screenshots/, docs/media/, docs/icons/
npm test -- --run   # 42 files / 612 tests (last verified at handover)
```

## Next steps

1. **User decision gate: accept or reject S14.** On acceptance: merge
   `session/s14-readme-pages` into `main` with `--no-ff` and
   `fixes #18 #22 #86`, close the issues, mark #86/#18/#22 Done, delete the
   branch. On rejection: return them to In progress with a comment.
2. After acceptance, separately: hosting / GitHub Pages extraction and
   absolute OG URLs; Tauri/OS icon set (#17 follow-up); first GitHub release
   (then a Download CTA / CI badge can be reconsidered).
3. Then pick #85/#82/#83 or the next roadmap session (S03–S05, S07–S13).

## Parked / deferred

- Parked, user-only (`manual-test`, assigned to chm-dev): #71, #74–#79
  (screen reader, multi-monitor DPI, Windows ConPTY/quake, `cmd` `flt`/
  clipboard, NSIS, quake fatal path).
- Pre-release gates: M3 B1/B2/B6, M4 perf battery, M5 packaging/updater.
- Deferred: flexlayout-react 0.7.15 → 0.11.2, @xterm/xterm 5.5 → 6.0.
- S14 follow-ups (not S14): hosting/Pages, Tauri/OS icon set, first release.
