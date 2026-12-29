# Handoff

Last updated: 2026-12-28. Current state + next steps only — history is in
`PROGRESS.md`; the board (https://github.com/users/chm-dev/projects/3)
is the source of truth. Read `AGENTS.md` first for workflow and rules.

## Current state

- **CR #59 remediation — safety checkpoint committed and pushed.**
  Branch `fix/cr-59-remediation` off `main` (`fda1ec7`); do **not**
  switch branches. Issue #59 stays **open**, board **In Review** —
  merging to `main` and closing #59 are gated by the user's live
  test round. Durable context for the next session:
  `docs/CodeReview/CodeReview_2026-12-28_post_fixes_summary.md`.
- **Scope** (consolidated review, `docs/CodeReview/CodeReview_2026-12-28_consolidated.md`,
  findings ED/LT/CF/ST/PT/WN/FS/UI/QA): editor dirty guards on every
  close path + Save As/save-baseline/failed-read fixes; sync ref-backed
  tab-ID allocation and gated CLI drain (`fromInside`, `--shell`
  precedence, quoted paths, `<dir>:42`); layout-load error no-overwrite;
  PTY lifecycle (dead-`Ready` slot, first resize, close-during-spawn,
  replay/scrollback watermark, legacy migration); config durability
  (`.bak` protection, dirty-on-error, migration gating, fsync, schema
  v2 one-shot F23 migration); settings/shells guards (serialized
  patches, quake-shortcut repair, disable-all-shells guard, reserved
  shell IDs); window/quake/activation (main-thread XID lookup, bounds
  scale, hide/show persistence); blocking commands moved off the main
  thread; file writes capped at 20 MiB, symlink-rejecting, atomic;
  CSP set in `tauri.conf.json`, `pilot` isolated in
  `capabilities/pilot.json` (inert in release; plugin registration is
  debug-only); settings rollback/focus/a11y/palette
  hints; jsdom component tests; CI gates `cargo fmt --check`,
  `clippy -D warnings`, `cargo audit`, `npm audit --omit=dev` (report
  only). Verification fixes also landed: `isTypingTarget` exempts
  `.xterm`/`.monaco-editor`, ED-5 clears `initialReadFailed` after
  Save As, ED-9 workbook-API snapshot for unmount flush, UI-2
  rollback replaces with the normalized backend doc, single
  `aria-activedescendant` in the palette, `registered_shortcut` set
  only after successful registration, `confirm_app_close` flag only
  when the window exists, `has_any_usable_shell` requires a usable
  shell. `AGENTS.md` gained the **Code comments** rule (why-only,
  1–3 sentences / ≤2 lines, no history) and the comment pass cut
  frontend comment lines ~4,565→1,563 and backend ~2,254→~1,625,
  with final leftovers trimmed (only legitimate log-epoch test
  fixtures remain).
- **CSP regression found in user testing, fixed.** The new CSP broke
  Monaco (overlapping lines, no syntax colours, broken cursor/typing
  hit-testing) and context-menu styling: Tauri injects a style nonce
  into the inline `<style>` in `index.html`, and once a nonce is in
  `style-src`, `'unsafe-inline'` stops applying to style attributes,
  blocking runtime `style="…"` (Monaco view-line positions/theme
  colours, context-menu positioning). Fix (no JS logic changed):
  inline `<style>` rules moved into `src/scss/app.scss` (body
  padding/overflow) + `style-src-attr 'unsafe-inline'` added to the
  CSP. User relaunched the rebuilt binary and confirmed editors +
  context menu fixed; X11 screenshot verified syntax colours, line
  layout, and context menu on the release build. Guarded by
  `src/platform/csp.test.js` (no inline `<style>`/`<script>` in
  `index.html`; CSP must keep `style-src-attr 'unsafe-inline'`).

## Verification (confirmed 2026-12-29, after CSP fix)

- `npm test -- --run`: **539 passed / 37 files** (incl. new
  `useSettings.test.jsx`, 5 tests, and CSP regression guard
  `src/platform/csp.test.js`). `cargo test --locked`: **203 passed**.
  `cargo fmt --check`, `clippy --all-targets --locked -- -D warnings`,
  `cargo check --all-targets --locked`: **clean** on default Rust
  **1.101.0**.
- Full `npm run build`: **exit 0** — frontend in 16.45 s (after CSP
  fix), release binary, `FlexTerm_1.0.0_amd64.deb` (9.80 MiB) and
  `FlexTerm_1.0.0_amd64.AppImage` (92.00 MiB) under
  `src-tauri/target/release/bundle/`. 1.95 fmt/clippy could not be
  re-run locally (the 1.95.0 toolchain has no installed clippy/rustfmt
  components) — CI on 1.95.0 is the first 1.95 fmt/clippy/audit
  execution; the `cargo audit` gate was not executed locally either.

## Residual risks / not live-checked

- **Live-verified (release, Linux):** editor rendering (syntax
  colours, line layout, cursor/typing) and context-menu rendering,
  after the CSP fix (user confirmation + X11 screenshot).
- Still untested live: close-guard prompts (WM close, tray quit,
  palette quit, preset apply), quake hide/show + bounds, Linux
  activation, and CSP in **dev** mode (`npm run dev`).
- Windows-only paths unverified (ConPTY/PEB cwd, quake bounds, `cmd`
  `ft` hook); CI `windows-latest` has never run on this branch.
- `pilot` capability is inert in release (no Tauri debug gate, so it
  relies on the debug-only plugin registration in `lib.rs`).
- Prior open items unchanged: scrollbar/CLI/`ft` live checks from
  `main`, spreadsheet formula bar/name box, parked M3/M4/M5.

## Next steps

1. User runs the tester checklist in
   `docs/cr59-regression-test-plan.md`, highest-sensitivity sections
   first (editor dirty guards, CLI/tab IDs, PTY, config, CSP). Back
   up `~/.config/com.flexterm.app/` first; quit any running
   `flexterm` (quake hotkey is fatal on double-launch).
2. On acceptance: commit/amend `fixes #59` on the branch (the
   checkpoint commit already holds the work; do not commit new work
   before acceptance), merge to `main`, close #59, move board item
   to Done. CI will run on push (first 1.95 fmt/clippy/audit +
   Windows run) — triage any red gate before calling it done.
