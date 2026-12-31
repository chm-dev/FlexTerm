# Handoff

Last updated: 2026-12-31. Current state + next steps only — history is in
`PROGRESS.md`; the board (https://github.com/users/chm-dev/projects/3)
is the source of truth. Read `AGENTS.md` first for workflow and rules.

## Current state

- **S14 accepted, merged, and deployed.** Branch
  `session/s14-readme-pages` merged into `main` with `--no-ff` in
  `35fc8b8`; the user's final CSS correction `4cb0eb5` (quake section
  ink background and bottom hairline, reduced section padding) is
  retained. #86/#18/#22 closed on merge and are **Done** on the board.
  The branch was deleted locally and on `origin`.
- **Landing page live at https://chm-dev.github.io/FlexTerm/.** GitHub
  Pages uses Actions as its source (HTTPS enforced; no custom domain),
  and the repository Website field points there. Workflow
  `.github/workflows/pages.yml` (`350f333`) runs on `main` pushes that
  touch `site/**` or the workflow, plus `workflow_dispatch`. It copies
  runtime files to `_site` (excluding `site/README.md` and the
  `site/demo/` build sources), then deploys with
  `configure-pages@v6`, `upload-pages-artifact@v5` and
  `deploy-pages@v5`. First run `52982150670` was green. Canonical, OG
  and Twitter metadata use absolute Pages URLs; runtime asset links
  stay relative so local and subpath serving still work.
- **S14 site:** quake-console-only landing page with a self-contained
  flexlayout-react demo; direction-aware auto-open only on a downward
  scroll after the “The product is the visual.” heading reaches 42% of
  the viewport, auto-close on an upward scroll, auto-hide at Shortcuts;
  manual opens stay open; six one-sentence component cards (Quake
  console, Terminal, Editor, Spreadsheet, Launch panel, Settings);
  section order Hero → demo → Features → In motion → Screenshots →
  Shortcuts → Platforms; TRY IT arrow and right-edge Console dock;
  demo/TRY IT/dock hidden below 960px.
- **README:** lockup → five badges (License MIT → `LICENSE`, platforms
  `Win_x64 | Linux X11`, Tauri 2, React 18, `Local_LLM-built`) → italic
  pitch → hero screenshot → LLM-built note (90% self-hosted: 70% Muse
  Glimmer 1.5, 20% Qwen4 35B; 10% DeepSeek v4.1 1017/1214 via hosted
  API).
- **App facts:** Windows x64 + Linux X11 only; Wayland refused (exit 1);
  no macOS; Linux CI bundles require glibc ≥ 2.39; no GitHub
  releases/tags yet; quake is the default and only presentation; default
  toggle `Alt+\``; shortcuts configurable; config dir `com.flexterm.app`.
  CI on `main` is red at the Rust dependency-audit step (#83).
- **Verification:** `npm test -- --run` = 42 files / 612 tests green on
  `main`; live Pages runtime files hash-match `site/`, and the excluded
  README/demo sources return 404. Fresh Pages QA (`pages-qa-glimmer`)
  passed on the live site: 25/25 requests, no console errors, dock and
  big button open the overlay with three tabs, directional auto-open
  and upward close work, and there is no horizontal overflow at 1440 or
  375px.
- **Known notes:** auto-open/hide thresholds are browser-dependent;
  narrow screens hide the demo trigger/overlay/TRY IT/dock (the demo
  section still shows its mobile note); the In-motion Spreadsheet pane
  is empty (accepted); S14 changed docs/site only, so no full Tauri
  build was run; no custom domain.

## Preview / check

```sh
python3 -m http.server 4173 -d site --bind 127.0.0.1   # local page
# live: https://chm-dev.github.io/FlexTerm/
npm test -- --run   # 42 files / 612 tests
```

To redeploy after a site change on `main`, let the `Pages` workflow run
(or trigger it from Actions with `workflow_dispatch`). Use the command
above for local preview.

## Next steps

1. No active S14 work. Pick the next item: #85/#82/#83 or a roadmap
   session (S03–S05, S07–S13).
2. S14 follow-ups still open: Tauri/OS icon set (#17 follow-up) and the
   first GitHub release (then a Download CTA / CI badge can be
   reconsidered).
3. Optional later: custom domain (update canonical/OG/Twitter URLs and
   add a CNAME).

## Parked / deferred

- Parked, user-only (`manual-test`, assigned to chm-dev): #71, #74–#79
  (screen reader, multi-monitor DPI, Windows ConPTY/quake, `cmd` `flt`/
  clipboard, NSIS, quake fatal path).
- Pre-release gates: M3 B1/B2/B6, M4 perf battery, M5 packaging/updater.
- Deferred: flexlayout-react 0.7.15 → 0.11.2, @xterm/xterm 5.5 → 6.0.
