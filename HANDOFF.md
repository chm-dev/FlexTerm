# Handoff

Last updated: 2026-12-31. Current state + next steps only — history is in
`PROGRESS.md`; the board (https://github.com/users/chm-dev/projects/3)
is the source of truth. Read `AGENTS.md` first for workflow and rules.

## Current state

- **#83 CI fix accepted; commit/push/merge requested on `fix/ci-audit-main`.**
  The lockfile now uses
  `zbus`/`zbus_macros` 5.19.2, `zvariant` 5.15.2, and
  `zvariant_utils` 4.2.1, fixing RUSTSEC-2026-0740 and RUSTSEC-2026-0741.
  `cargo audit` passes; four existing non-failing warnings remain.
- **CI now runs only for `main`.** `.github/workflows/ci.yml` has a
  `push` trigger restricted to `main` (including pull-request merges);
  the all-branch push, `pull_request`, and `workflow_dispatch` triggers
  were removed. `docs/ci.md` is updated.
- **Verification on the branch:** `npm test -- --run` passed 42 files /
  612 tests; `cargo test --locked` passed 219 tests; Rust check, fmt,
  and clippy passed. `npm run build` passed and produced the Linux
  `.deb` and AppImage bundles. `npm audit --omit=dev` remains a
  report-only step with the known no-fix DOMPurify/uuid findings.
- **Landing page:** S14 is accepted and merged; the site remains live at
  https://chm-dev.github.io/FlexTerm/. No active S14 work.
- **App facts:** Windows x64 + Linux X11 only; Wayland refused (exit 1);
  no macOS; Linux CI bundles require glibc ≥ 2.39; no GitHub
  releases/tags yet; quake is the default and only presentation; default
  toggle `Alt+\``; shortcuts configurable; config dir `com.flexterm.app`.
- **Known notes:** GitHub Actions validation is pending the merge; Windows
  CI remains pending. The user subsequently confirmed that the desktop
  AppImage build works; no source change was needed for the transient
  `ETXTBSY` error.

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

1. Commit/push/merge #83 now that the user accepted; confirm the
   main-branch CI run is green on both OSes.
2. If CI fails, return #83 to In progress with a comment.
3. After #83 is Done, pick the next item (#85/#82 or a roadmap session
   S03–S05, S07–S13). S14 follow-ups remain the Tauri/OS icon set and
   first GitHub release; a custom domain is optional later.

## Parked / deferred

- Parked, user-only (`manual-test`, assigned to chm-dev): #71, #74–#79
  (screen reader, multi-monitor DPI, Windows ConPTY/quake, `cmd` `flt`/
  clipboard, NSIS, quake fatal path).
- Pre-release gates: M3 B1/B2/B6, M4 perf battery, M5 packaging/updater.
- Deferred: flexlayout-react 0.7.15 → 0.11.2, @xterm/xterm 5.5 → 6.0.
