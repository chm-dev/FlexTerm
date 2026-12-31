# Handoff

Last updated: 2026-12-31. Current state + next steps only — history is in
`PROGRESS.md`; the board (https://github.com/users/chm-dev/projects/3)
is the source of truth. Read `AGENTS.md` first for workflow and rules.

## Current state

- **S14 round 3 handed over; awaiting user acceptance.** Branch
  `session/s14-readme-pages` (base `main` at `5d82be6`) is pushed to
  `origin`; #86/#18/#22 are **In review**. Not merged, not closed, not
  Done. The round-3 site commits are `e57386e` + `b0d0cb6`
  (comment/README-only follow-up), plus this docs commit. No app code
  changed — docs/site only, so no full Tauri build was run. QA (task-19)
  passed at `e57386e`; `npm test -- --run` = 42 files / 612 tests green.
- **Round-3 deliverables (site/):**
  - Auto-open moved lower: the console opens only after the “The product
    is the visual.” Screenshots heading (`#screenshots-title`) has been
    on screen and its top reaches 42% of the viewport height; auto-hide
    retracts an auto-opened console when the In motion (`#motion`)
    section top reaches the overlay bottom +24 px. Manual opens stay;
    manual close disarms until the heading is back below 42% +48 px.
    Measured at 1440×900: Chromium ≈1953 / ≈3795, Firefox/Selenium
    ≈1955 / ≈3816 — values are browser-dependent.
  - Features: six groups, same order/layout, exactly two concise
    bullets each.
  - Copy: short, plain, technical, developer-oriented throughout — no
    marketing/sales fluff. The exact heading “The product is the
    visual.” and quake-console default/only clarity are retained.
  - TRY IT: a static lime “TRY IT” tag with a decorative (non-interactive,
    `aria-hidden`) arrow points at the big “Open the console” button;
    hidden with the demo at <960 px.
  - Console dock: flush against the right viewport border, vertically
    centered, still above the overlay; hidden <960 px.
  - Unchanged from the rework: fixed top drop-down console overlay with
    a real flexlayout-react 0.7.15 + React 18 workspace (self-contained
    esbuild bundle under `site/assets/demo/`, sources in `site/demo/`,
    rebuild with `node site/demo/build.mjs`), static
    Terminal/Editor/Spreadsheet panes, tab drag/move, drag-to-split,
    splitter resize, close, reset, top-bar Launch panel, `site/LICENSE`,
    relative OG paths. `docs/media/` 9.53 s launcher→split clip;
    `README.md` quake-console default/only intro; 7 curated screenshots
    in `docs/screenshots/`; `LICENSE` is MIT.
- **App facts:** Windows x64 + Linux X11 only; Wayland refused (exit 1);
  no macOS; Linux CI bundles require glibc ≥ 2.39; no GitHub
  releases/tags yet (CI uploads workflow artifacts only); quake is the
  default and only presentation (no normal-window alternative); default
  toggle `Alt+\``; shortcuts configurable; config dir `com.flexterm.app`.
  CI on `main` is red at the Rust dependency-audit step (#83).
- **Known notes:** measured auto-open/hide thresholds are
  browser-dependent (see above); TRY IT/auto-open copy is now explicit
  in the page hint and `site/README.md`; mobile <960 px drops the
  interactive demo, TRY IT and dock; absolute OG/`og:url` and README
  GitHub links remain merge/host-dependent; the In-motion clip's added
  Spreadsheet pane is empty (accepted).

## Preview / check

```sh
python3 -m http.server 4173 -d site --bind 127.0.0.1   # landing page
# README: render on GitHub (light + dark) or locally; all targets were
# checked against docs/screenshots/, docs/media/, docs/icons/, LICENSE
npm test -- --run   # 42 files / 612 tests (last verified at handover)
```

The dropdown console demo: scroll past the Screenshots heading
(auto-open), use the right-edge vertically centered Console dock, or the
big Alt+` button (marked by the TRY IT tag). The top-bar Launch button
opens the launcher; drag a card to a pane edge to split. In the browser
the page does not bind Alt+` or Ctrl+T — use the on-page buttons.

## Next steps

1. **User decision gate: accept or reject round 3.** On acceptance:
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
