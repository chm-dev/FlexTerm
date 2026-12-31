# Handoff

Last updated: 2026-12-31. Current state + next steps only — history is in
`PROGRESS.md`; the board (https://github.com/users/chm-dev/projects/3)
is the source of truth. Read `AGENTS.md` first for workflow and rules.

## Current state

- **S14 reworked after user review and handed over again; awaiting user
  acceptance.** Branch `session/s14-readme-pages` (base `main` at `5d82be6`)
  is pushed to `origin`; #86/#18/#22 are **In review**. Not merged, not
  closed, not Done. The first handover at `acead1b` was rejected on
  2026-12-31; the rework is on the same branch. No app code changed —
  docs/site only, so no full Tauri build was run. Lead QA passed after
  `d95fc52`; `npm test -- --run` = 42 files / 612 tests green.
- **Rework deliverables:**
  - `site/` — static, desktop-first landing page positioned as a quake-style
    console, exclusively and by default. Fixed top drop-down console overlay
    with a real flexlayout-react 0.7.15 + React 18 workspace (self-contained
    esbuild bundle under `site/assets/demo/`; sources in `site/demo/`; rebuild
    with `node site/demo/build.mjs`), static Terminal/Editor/Spreadsheet
    panes, tab drag/move, drag-to-split, splitter resize, close, reset, and a
    top-bar Launch panel (click-add and drag-card-to-split). Big demo button,
    fixed bottom-right Console dock, auto-open/auto-retract on scroll,
    simplified feature bullets, self-contained `site/LICENSE`, relative OG
    paths. Commits `97fd041`, `85a5e47`, `0ecc528`, `24bf342`, `d95fc52`.
  - `docs/media/` — new 9.53 s silent launcher-card → Editor-bottom-edge split
    clip (`drag-drop.mp4` / `.webm` / `.gif` / poster), commit `ea62dc0`;
    wired into README and the site's In-motion section.
  - `README.md` — quake-console default/only intro, pitch, first feature and
    labels (`046ccae`), new clip caption/alt (`17a33ff`), plus the earlier
    round-1 README, screenshots, shortcuts, platforms, build and license work.
  - `docs/screenshots/` — 7 curated, synthetic, privacy-clean stills
    (`01-workspace` … `07-settings`); `LICENSE` is MIT.
- **App facts:** Windows x64 + Linux X11 only; Wayland refused (exit 1);
  no macOS; Linux CI bundles require glibc ≥ 2.39; no GitHub releases/tags
  yet (CI uploads workflow artifacts only); quake is the default and only
  presentation (no normal-window alternative); default toggle `Alt+\``;
  shortcuts configurable; config dir `com.flexterm.app`. CI on `main` is red
  at the Rust dependency-audit step (#83).
- **Known notes:** the new clip's added Spreadsheet pane is empty;
  FlexLayout tab/splitter internals are pointer-driven (demo-level controls
  are real buttons); absolute OG/`og:url` and README GitHub links remain
  merge/host-dependent; mobile <960 px drops the interactive demo and dock.
  The prior 960 px pre-scroll issue is gone.

## Preview / check

```sh
python3 -m http.server 4173 -d site --bind 127.0.0.1   # landing page
# README: render on GitHub (light + dark) or locally; all targets were
# checked against docs/screenshots/, docs/media/, docs/icons/, LICENSE
npm test -- --run   # 42 files / 612 tests (last verified at handover)
```

The dropdown console demo: scroll into the demo section (auto-open), use the
right-edge Console dock, or the big Alt+` button. The top-bar Launch button
opens the launcher; drag a card to a pane edge to split. In the browser the
page does not bind Alt+` or Ctrl+T — use the on-page buttons.

## Next steps

1. **User decision gate: accept or reject the reworked S14.** On acceptance:
   merge `session/s14-readme-pages` into `main` with `--no-ff` and
   `fixes #18 #22 #86`, close the issues, mark #86/#18/#22 Done, delete the
   branch. On further feedback: return them to In progress with a comment,
   keep the branch and continue there.
2. After acceptance, separately: hosting / GitHub Pages extraction and
   absolute OG/`og:url`; Tauri/OS icon set (#17 follow-up); first GitHub
   release (then a Download CTA / CI badge can be reconsidered).
3. Then pick #85/#82/#83 or the next roadmap session (S03–S05, S07–S13).

## Parked / deferred

- Parked, user-only (`manual-test`, assigned to chm-dev): #71, #74–#79
  (screen reader, multi-monitor DPI, Windows ConPTY/quake, `cmd` `flt`/
  clipboard, NSIS, quake fatal path).
- Pre-release gates: M3 B1/B2/B6, M4 perf battery, M5 packaging/updater.
- Deferred: flexlayout-react 0.7.15 → 0.11.2, @xterm/xterm 5.5 → 6.0.
- S14 follow-ups (not S14): hosting/Pages, Tauri/OS icon set, first release.
