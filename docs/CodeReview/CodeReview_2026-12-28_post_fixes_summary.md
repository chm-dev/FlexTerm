# CR #59 — post-fixes summary (context for follow-up sessions)

**Date:** 2026-12-29. **Branch:** `fix/cr-59-remediation`.
**State:** merged 2026-12-30 — `fix/cr-59-remediation`
fast-forwarded into `main` at `0732a22`. Issue
[#59](https://github.com/chm-dev/FlexTerm/issues/59) is **closed**
(board **Done**), as are umbrella #60 and defect subtasks #61–#70.
The user accepted the Linux-tested fixes; the remaining user-only
manual tests are **Parked** on the board (#74–#79) for a later
round. This document is self-contained: a new session should be able
to run the remaining manual tests or follow-ups from it alone.

Start every session by reading `HANDOFF.md` (current state/next
steps), then this file, then `docs/cr59-regression-test-plan.md`.
History lives in `PROGRESS.md`; workflow/rules in `AGENTS.md`.

## What #59 is

69 consolidated findings from two independent static code reviews
(2026-12-28), reconciled into one action document:
[consolidated review](CodeReview_2026-12-28_consolidated.md),
sources [DeepSeek review](CodeReview_2026-12-28_deepseek.md) and
[glimmer review](CodeReview_2026-12-28_glimmer.md). Areas:
**ED** editor/spreadsheet · **LT** layout/tabs/CLI · **CF** config
persistence · **ST** settings/shells/shortcuts · **PT** PTY/terminal ·
**WN** window/native/threading · **FS** filesystem/security ·
**UI** renderer/accessibility · **QA** tests/CI/cleanup. The review
itself modified no source; the fixes below are the remediation.

## What was implemented

**ED — editor/spreadsheet** (`src/App.jsx`,
`src/components/EditorComponent.jsx`, `src/components/SpreadsheetComponent.jsx`,
`src/platform/dirtyBuffer.js`, `src/platform/editorLoading.js`)
- ED-1: shared dirty-buffer guard on every close path — window/WM
  close, tray quit, palette quit, preset apply — prompting per dirty
  tab and awaiting the layout-save flush; backend `confirm_app_close`
  flag set only when the window exists.
- ED-2: layout-generation keys remount editors/spreadsheets on
  preset apply (Save As inside one layout does not bump it).
- ED-3/4/5/6: Save As keeps the live buffer as source of truth;
  save baseline is the saved snapshot, re-evaluated against the live
  buffer; save handler gated on the initial read settling; failed
  read → read-only, save disabled until Save As succeeds (ED-5
  clears `initialReadFailed` after Save As).
- ED-7: `try/finally` resets the watch `saving` flag and replays
  stashed mtime events; compat layer normalizes IPC rejections.
- ED-8: resize listener/timer moved into `useEffect` with cleanup.
- ED-9: spreadsheet flushes `persistWorkbookData()` on unmount/close
  and snapshots the workbook API ref for the flush; resyncs on
  layout revision.

**LT — layout, tabs, CLI** (`src-tauri/src/cli.rs`, `src/App.jsx`,
`src/platform/nextTabset.js`, `src/platform/terminalFileLinks.js`)
- LT-1: synchronous ref-backed tab-ID allocators, called before the
  first await; per-request error handling.
- LT-2: CLI drain gated on a ready layout/settings model; re-drained
  on the readiness transition.
- LT-3: `fromInside` field rename fixed; inside/outside marker
  carried as an explicit `--from-inside` launch argument (not the
  first instance's environment); `flt` hooks kept for built-ins
  (renamed from `ft` before merge).
- LT-4: layout-load error returns early — default used only when
  the backend confirms nothing stored; failure surfaced, stored
  layout not overwritten by the default.
- LT-5/6/7: `<dir>:42` uses the stripped path; `--shell` flag wins
  consistently; quoted runs with spaces parse as one token.

**CF — config persistence** (`src-tauri/src/config.rs`,
`src-tauri/src/settings.rs`)
- CF-1: load source tracked; a valid `.bak` is never overwritten by
  an unparseable main file.
- CF-2: `flush()`/writer restore `dirty` on write error and log to
  `app.log`.
- CF-3/4: Electron migration gated to genuine first run (never over
  an existing new config); empty `{}` previous-Tauri doc treated as
  absent for fallback purposes.
- CF-5: writer-thread spawn failure falls back to synchronous
  writes instead of silently disabling persistence.
- CF-6: watcher `started` flag reset on spawn failure.
- CF-7: `sync_all` the temp file before rename.

**ST — settings, shells, shortcuts** (`src-tauri/src/settings.rs`,
`src-tauri/src/shells.rs`, `src-tauri/src/commands/{settings,shells}.rs`,
`src/hooks/useSettings.jsx`, `src/components/SettingsModal.jsx`)
- ST-1: settings mutations serialized; quake rebind lock held across
  register→unregister→persist.
- ST-2: quake shortcut validated/repaired in `normalize`;
  `registered_shortcut` recorded only after successful registration.
- ST-3: "at least one usable shell" invariant enforced in both
  `save_settings` and `save_shells` (`has_any_usable_shell`).
- ST-4: F23 migration one-shot via schema v2 marker.
- ST-5/6/8: custom-shells loading guards; reset-to-defaults uses
  the complete `DEFAULT_SETTINGS` shape (incl. `editorMinimap`);
  reserved built-in IDs rejected at load as well as on save.
- ST-7/9: shell-detection refresh path; Windows `cmd` hook uses
  `%FLEXTERM_BIN%`.

**PT — PTY and terminal lifecycle** (`src-tauri/src/pty/{session,manager}.rs`,
`src/components/TerminalComponent.jsx`, `src/platform/scrollback.js`)
- PT-1: dead `Ready` slot removed on exit (generation-checked).
- PT-2: resize dimensions recorded only when the IPC is actually
  sent; resize re-issued on readiness.
- PT-3: disposed terminals never spawn late; retry timers tracked
  and cancelled.
- PT-4: `clone_killer()` taken immediately after spawn; killed on
  every post-spawn error path.
- PT-5/6: replay/reattach watermark (sequence-based, not wall
  clock).
- PT-7: legacy scrollback persisted to the backend before the
  localStorage entry is removed.
- PT-8/9: single owner of the resize IPC; `live_cwds` releases the
  registry lock before per-terminal cwd I/O.

**WN — window, native, threading** (`src-tauri/src/window/{quake,bounds,activate}.rs`,
`src-tauri/src/lib.rs`, `src-tauri/src/commands/*.rs`)
- WN-1/2: quake hide persists the explicit target rect, not the
  off-screen park rect; animation thread-spawn failure recovers
  instead of stranding `animating`.
- WN-3: bounds rescaled using the monitor containing the saved
  rect's centre (mixed DPI).
- WN-4: Linux activation looks up the XID on the main thread only
  (GTK calls are main-thread-only); workers do Xlib/X11RB only.
- WN-5: checked/i64 bounds arithmetic.
- WN-6: blocking commands (`read_text_file`, `write_text_file`,
  explorer reveal, clipboard, first shell detection) run off the
  main thread.
- WN-7: `xdg-open` children reaped by a waiter thread.

**FS — filesystem and security** (`src-tauri/src/commands/files.rs`,
`src-tauri/tauri.conf.json`, `src-tauri/capabilities/`)
- FS-1: writes capped at 20 MiB; symlink/non-regular targets
  rejected.
- FS-2: atomic save — same-directory temp + `sync_all` + rename.
- FS-3: restrictive CSP set (see incident below); `pilot` moved out
  of `default.json` into debug-only `capabilities/pilot.json`
  (plugin registration is `cfg(debug_assertions)`-gated in `lib.rs`).
- FS-4: `save_layout` requires a JSON object.
- FS-5/6: Windows clipboard handle freed on failure; paths trimmed
  only to test emptiness, preserved verbatim for I/O and watcher
  keys.

**UI — renderer, wiring, accessibility** (`src/App.jsx`,
`src/components/{CommandPalette,SettingsModal,TerminalSearch}.jsx`,
`src/hooks/{useFocusManager,useSettings,useModalFocus}.js`,
`src/platform/menuKeyboard.js`, `src/platform/shortcuts.js`)
- UI-1: focus manager reads the live model through a ref.
- UI-2: settings echo sequencing; rollback replaces state with the
  normalized backend document (covered by `useSettings.test.jsx`).
- UI-3: `electronAPICompat` normalizes rejections to
  `{success:false, error}`, validates payloads, cleans up `live`
  entries on failure, checks `existed`.
- UI-4: modal focus restore on close (`useModalFocus`), focus trap.
- UI-5: app shortcuts excluded while typing in any text entry,
  including the terminal find box; `isTypingTarget` exempts
  `.xterm`/`.monaco-editor`.
- UI-6: `aria-modal`/labels, single `aria-activedescendant` in the
  palette, text alternative for the dirty dot, keyboard-navigable
  context menus (`menuKeyboard.js`).
- UI-7/8: palette hints derived from `settings.shortcuts`;
  `closeFocusRef` cleared on cancellation/consumption.

**QA — tests, CI, cleanup** (`.github/workflows/ci.yml`, `docs/ci.md`,
`src-tauri/src/log.rs`, `vitest.config.js`)
- QA-1: jsdom + `@testing-library/react` component tests
  (`EditorComponent`, `TerminalComponent`, `SpreadsheetComponent`,
  `useSettings`, `csp` guard).
- QA-2: CI gates added — `cargo fmt --check`, `clippy --all-targets
  --locked -- -D warnings`, `cargo audit` (allowlist
  `.cargo/audit.toml`, currently empty), `npm audit --omit=dev`
  report-only.
- QA-5: `log::line` serialized with a mutex.
- QA-4/QA-6: dead exports/constants removed; vendored
  `portable-pty` P1/P2 patches unchanged (QA-7 verified-sound items
  untouched).

## CSP regression incident (found in live testing, 2026-12-29)

The first build with the new CSP garbled the editor (overlapping
lines, no syntax colours, broken cursor/typing hit-testing) and
broke context-menu styling. Root cause: Tauri injects a style nonce
into the inline `<style>` element in `index.html`; once a nonce is
present in `style-src`, CSP ignores `'unsafe-inline'` **for style
attributes**, blocking all runtime `style="…"` (Monaco view-line
positions/theme colours, context-menu positioning, etc.). Fix (no
JS logic changed): the inline `<style>` rules (body padding/overflow)
moved into `src/scss/app.scss`, and `style-src-attr 'unsafe-inline'`
added to the CSP as belt-and-braces. Guarded by
`src/platform/csp.test.js` (fails if `index.html` regains an inline
`<style>`/`<script>` or the CSP loses `style-src-attr`). Rebuilt
and live-verified: user relaunched and confirmed editors + context
menu fixed; X11 screenshot verified syntax colours, line layout,
and context menu on the release build.

## Comment hygiene

`AGENTS.md` gained the **Code comments** rule (why-only, 1–3
sentences / ≤2 lines, no issue/history prose, prefer clear names,
keep valuable comments). The cleanup cut frontend comment lines
~4,565 → 1,563 and backend ~2,254 → ~1,625; final leftovers trimmed
(`session`/`job`/`peb_cwd`/`history`/`presets`/`clipboard`) and test
labels stripped of issue/phase markers. No remaining history
markers in `src`/`src-tauri/src` comments except legitimate log-epoch
test fixtures. Rustfmt applied crate-wide.

## Verification evidence

- `npm test -- --run`: **539 passed / 37 files**
  (incl. `useSettings.test.jsx`, `csp.test.js`).
- `cargo test --locked`: **203 passed**.
- `cargo fmt --check`, `cargo clippy --all-targets --locked -- -D
  warnings`, `cargo check --all-targets --locked`: **clean** on
  local Rust 1.101.0.
- Full `npm run build`: **exit 0** — frontend 16.45 s, release
  binary, `FlexTerm_1.0.0_amd64.deb` 9.80 MiB +
  `FlexTerm_1.0.0_amd64.AppImage` 92.00 MiB.
- **Not yet run:** CI on Rust 1.95.0 (`fmt`/`clippy`/`cargo audit`
  — the 1.95.0 toolchain installed locally has no clippy/rustfmt
  components), `windows-latest` CI, and `cargo audit` locally.

## Live-test status

**Live-verified (release, Linux, 2026-12-29):** editor rendering
(syntax colours, line layout, cursor/typing) and context-menu
rendering, after the CSP fix.

**Still manual** (see `docs/cr59-regression-test-plan.md`, §1–§8):
most sensitive remaining checks — §1 editor dirty guards on WM
close / tray quit / palette quit / preset apply, Save As then edit,
Ctrl+S timing, failed-read → Save As; §2 CLI/tab IDs
(`flexterm a b`, rapid splits, `ft` → next tabset, `<dir>:42`,
`--shell` precedence, quoted spaced Ctrl+click); §4 PTY lifecycle
(immediate-exit shell, first resize, close during spawn, reload
scrollback watermark); §5 config (corrupt main + valid `.bak`,
invalid quake shortcut repair, disable-all-shells guard, migration
with existing config, schema v2); §6 quake hide/show bounds, Linux
activation, mixed DPI, symlink/20 MiB/atomic-save, CSP in **dev**
mode (`npm run dev`); §7 settings rollback/focus/a11y/find-box
shortcuts/context-menu keyboard nav; §8 CI gates after push.

## Known residuals / risks / caveats

- Windows-only `cfg(windows)` paths unverified (ConPTY/PEB cwd,
  quake bounds, `cmd` `flt` hook); CI green on both OSes (run #50).
  Live Windows checks are Parked (#76–#79).
- `pilot` capability is embedded in the binary but inert in release
  (no Tauri debug gate — it relies on debug-only plugin
  registration in `lib.rs`).
- QA-3: production `npm audit --omit=dev` has no-fix advisories
  (DOMPurify via `monaco-editor`, `uuid` via FortuneSheet) —
  tracked, report-only in CI; invariant is no `innerHTML`/`eval`/
  `dangerouslySetInnerHTML` sinks in `src/`.
- Pre-existing Monaco caveat to watch (not a CR #59 finding):
  microsoft/monaco-editor#5663 — hidden-tab line-width cache can
  misplace the cursor on line 1 after a tab returns from hidden.
- Dev-mode CSP untested; parked items unchanged (M5 packaging/
  updater, M4 perf battery, M3 B1/B2/B6; flexlayout-react and
  `@xterm/xterm` major bumps deferred).

## Remaining manual tests (Parked #74–#79)

The agent-verifiable half of the regression round is done and merged.
The user-only half — #74 (§7.3 screen reader), #75 (§6.3 multi-monitor
DPI), #76 (ConPTY / PEB cwd / quake slide + bounds), #77 (`cmd` `flt`
hook + clipboard), #78 (NSIS install/uninstall), #79 (quake fatal
registration, pilot absence, §6.6 trim) — is Parked on the board; the
user will work through it later. When picking one up: read
`HANDOFF.md`, this file, then `docs/cr59-regression-test-plan.md`;
quit **all** `flexterm` processes first (the `Alt+`` quake hotkey is
held by whichever instance runs; a second launch exits code 1) and
identify windows by PID, never by title; back up the live config
first (`cp -a ~/.config/com.flexterm.app ~/.config/com.flexterm.app.bak-cr59`,
Windows: `%APPDATA%\com.flexterm.app`). A failure means a new fix
branch from `main`, `npm run build`, re-test, and no commit until the
user accepts. §6.6 on Linux was accepted as a platform limitation
(GTK `GtkFileChooserWidget` `g_strstrip`); the Windows half is #79.

## Key file map and commands

| Area | Key files |
|---|---|
| Docs / handover | `HANDOFF.md`, `PROGRESS.md`, `docs/cr59-regression-test-plan.md`, this file, `docs/ci.md`, `AGENTS.md` |
| Editor / UI | `src/App.jsx`, `src/components/EditorComponent.jsx`, `TerminalComponent.jsx`, `SpreadsheetComponent.jsx`, `SettingsModal.jsx`, `CommandPalette.jsx`, `TerminalSearch.jsx`, `src/hooks/useSettings.jsx`, `useModalFocus.js`, `useFocusManager.js`, `src/platform/{dirtyBuffer,editorLoading,scrollback,nextTabset,menuKeyboard,csp}.js` |
| Backend config/settings | `src-tauri/src/config.rs`, `settings.rs`, `shells.rs`, `commands/{settings,shells,layout,files,terminal,window,presets,clipboard,history}.rs` |
| PTY / window | `src-tauri/src/pty/{session,manager}.rs`, `src-tauri/src/cli.rs`, `src-tauri/src/window/{quake,bounds,activate}.rs`, `src-tauri/src/lib.rs`, `src-tauri/tauri.conf.json`, `src-tauri/capabilities/{default,pilot}.json` |
| CI | `.github/workflows/ci.yml`, `.cargo/audit.toml`, `vitest.config.js` |

Commands (repo root):

```sh
npm test -- --run
cargo test --manifest-path src-tauri/Cargo.toml --locked
cargo fmt --manifest-path src-tauri/Cargo.toml --check
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets --locked -- -D warnings
cargo check --manifest-path src-tauri/Cargo.toml --all-targets --locked
npm run build        # full: frontend + Rust release binary + deb/AppImage
npm run dev          # dev server (CSP dev check, §6.8)
```

Linux build prerequisites and CI matrix details: `docs/ci.md`.
Live-app debugging (tauri-pilot, CDP): `DEBUGGING.md`.
