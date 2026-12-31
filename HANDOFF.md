# Handoff

Last updated: 2026-12-31. Current state + next steps only — history is in
`PROGRESS.md`; the board (https://github.com/users/chm-dev/projects/3)
is the source of truth. Read `AGENTS.md` first for workflow and rules.

## Current state

- **S14 round 4 handed over; awaiting user acceptance.** Branch
  `session/s14-readme-pages` (base `main` at `5d82be6`) is pushed to
  `origin`; #86/#18/#22 are **In review**. Not merged, not closed, not
  Done. Round-4 commits on top of the round-3 handover `fdc1c78`:
  `44c1328` (README LLM-built note), `010cccc` (README badges +
  hosted-API note), `c528fe2` (site round-4), `ed5386e` and `85826d8`
  (user's README badge edits), plus this docs commit. No app code
  changed — docs/site only, so no full Tauri build was run. QA
  (task-24) passed at `85826d8`; `npm test -- --run` = 42 files /
  612 tests green.
- **Round-4 deliverables (site/):**
  - **Direction-aware auto-open:** the console auto-opens only on a
    downward scroll after the “The product is the visual.” Screenshots
    heading (`#screenshots-title`) has been on screen and its top
    reaches 42% of the viewport height. An auto-opened console
    retracts on an upward scroll and never auto-opens on an upward
    pass; auto-hide retracts it when the Shortcuts (`#shortcuts`)
    section top reaches the overlay bottom +24 px. Manual opens stay;
    manual close disarms until the heading is back below 42% +48 px.
    Measured at 1440×900 (Firefox/Selenium): first open y=2688,
    titleTop 377; auto-hide y=4599; closes on the first 10 px scroll
    up. Values are browser-dependent.
  - **Features:** six component groups, previous order/layout kept
    (Quake console, Terminal, Editor, Spreadsheet, Launch panel,
    Settings), exactly **one short, high-level sentence each** — no
    hotkeys info, no deep stack details (no xterm/WebGL/Monaco/
    FortuneSheet/shell lists); includes “tiled by dragging”.
  - **Section order:** Hero → demo → Features → **In motion** →
    **Screenshots** → Shortcuts → Platforms.
  - **README:** five centered shields.io badges immediately below the
    lockup, before the italic pitch (License MIT → `LICENSE`,
    platforms `Win_x64 | Linux X11`, Tauri 2, React 18,
    `Local_LLM-built`); LLM-built blockquote under the hero screenshot:
    90% self-hosted LLM models (70% Muse Glimmer 1.5, 20% Qwen4 35B),
    10% DeepSeek v4.1 (1017 and 1214) via hosted API.
- **Retained from round 3:** short, plain, technical copy; the exact
  heading “The product is the visual.” and quake-console default/only
  clarity; TRY IT lime tag + arrow pointing at the big “Open the
  console” button (hidden <960 px); Console dock flush against the
  right viewport border, vertically centered, above the overlay;
  fixed top drop-down console overlay with a real flexlayout-react
  0.7.15 + React 18 workspace (self-contained esbuild bundle under
  `site/assets/demo/`, sources in `site/demo/`, rebuild with
  `node site/demo/build.mjs`), static Terminal/Editor/Spreadsheet
  panes, tab drag/move, drag-to-split, splitter resize, close, reset,
  top-bar Launch panel, `site/LICENSE`, relative OG paths.
- **App facts:** Windows x64 + Linux X11 only; Wayland refused (exit 1);
  no macOS; Linux CI bundles require glibc ≥ 2.39; no GitHub
  releases/tags yet (CI uploads workflow artifacts only); quake is the
  default and only presentation (no normal-window alternative); default
  toggle `Alt+\``; shortcuts configurable; config dir `com.flexterm.app`.
  CI on `main` is red at the Rust dependency-audit step (#83).
- **Known notes:** measured auto-open/hide thresholds are
  browser-dependent (see above); TRY IT/auto-open copy is explicit in
  the page hint and `site/README.md`; mobile <960 px drops the
  interactive demo, TRY IT and dock (375 px verified via the ≤959 px
  behaviour — Firefox headless enforces a 500 px minimum window);
  absolute OG/`og:url` and README GitHub links remain merge/host-
  dependent; the In-motion clip's added Spreadsheet pane is empty
  (accepted).

## Preview / check

```sh
python3 -m http.server 4173 -d site --bind 127.0.0.1   # landing page
# README: render on GitHub (light + dark) or locally; all targets were
# checked against docs/screenshots/, docs/media/, docs/icons/, LICENSE
npm test -- --run   # 42 files / 612 tests (last verified at handover)
```

The dropdown console demo: scroll down past the Screenshots heading
(auto-open; it retracts again if you scroll back up), use the right-edge
vertically centered Console dock, or the big Alt+` button (marked by
the TRY IT tag). The top-bar Launch button opens the launcher; drag a
card to a pane edge to split. In the browser the page does not bind
Alt+` or Ctrl+T — use the on-page buttons.

## Next steps

1. **User decision gate: accept or reject round 4.** On acceptance:
   merge `session/s14-readme-pages` into `main` with `--no-ff` and
   `fixes #18 #22 #86`, close the issues, mark #86/#18/#22 Done, delete
   the branch. On further feedback: return them to In progress with a
   comment, keep the branch and continue there.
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
