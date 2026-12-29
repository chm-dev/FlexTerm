# CR #59 remediation — manual regression test plan

Branch `fix/cr-59-remediation`, uncommitted, awaiting user test.
Automated baseline (verified 2026-12-29, after CSP fix): `npm test
-- --run` 539 passed / 37 files (incl. CSP guard
`src/platform/csp.test.js`); `cargo test --locked` 203 passed; `cargo fmt
--check`, `cargo clippy --all-targets --locked -- -D warnings`,
`cargo check --all-targets --locked` clean on Rust 1.101.0. Full
`npm run build` confirmed: exit 0, frontend 16.45 s, release binary,
`FlexTerm_1.0.0_amd64.deb` (9.80 MiB) +
`FlexTerm_1.0.0_amd64.AppImage` (92.00 MiB) under
`src-tauri/target/release/bundle/`. Testing is step 1 — the build
already passed; re-run `npm run build` only if you rebuild after a
change, and keep the log.

Order matters: §1–§4 are data-loss / crash risks. Work top-down;
stop and report on any FAIL instead of pushing through — several
tests mutate config or files.

## 0. Setup

- [ ] Quit **all** `flexterm` processes first (the `Alt+`` quake
      hotkey is held by whichever instance runs; a second launch exits
      with code 1). Identify by PID, not window title.
- [ ] Back up the live config (restore after §4/§5):
      `cp -a ~/.config/com.flexterm.app ~/.config/com.flexterm.app.bak-cr59`
      (Windows: `%APPDATA%\com.flexterm.app`).
- [ ] Confirm the built artifacts exist (build already passed, exit 0):
      release binary `src-tauri/target/release/flexterm`, `.deb` and
      final `.AppImage` under `src-tauri/target/release/bundle/`. If
      anything is missing, re-run `npm run build` and require exit 0
      with both bundles — a missing `.AppImage` is a FAIL.
- [ ] Prefer the built release binary for §1–§6; use `npm run dev`
      only where a test says "dev". **Release editor + context-menu
      rendering is already live-verified** (CSP fix, user + X11
      screenshot, 2026-12-29) — re-check it after any rebuild (§6.8);
      dev-mode CSP still needs its check.
- [ ] Use throwaway files under `/tmp` (e.g. `/tmp/cr59-*`) for
      editor/CLI tests. Never test Save As / symlink writes on real
      files.

Legend: **Auto** = covered by `npm test`/`cargo test` (still run the
manual check if marked Manual — automation mocks IPC/GTK/ConPTY).
**Manual** = human + live app only. **CI** = only provable on GitHub
Actions (Windows, Rust 1.95.0).

## 1. Editor dirty guards, close paths, Save As, save baseline (highest risk)

Key files: `src/App.jsx` (dirty guard, `confirmCloseWithBackend`),
`src/components/EditorComponent.jsx`, `src/platform/dirtyBuffer.js`,
`src/platform/editorLoading.js`.

| # | How | Expected | Type |
|---|---|---|---|
| 1.1 | Open `/tmp/cr59-a.txt`, type (dirty dot shown). Close window via title-bar X / WM close. | Prompt naming the dirty tab; **Cancel** keeps window + edits; **Save** writes file and closes; **Discard** closes without writing. | Manual |
| 1.2 | Dirty editor, then tray menu → **Quit**. | Same guard as 1.1; app does not exit on Cancel. | Manual |
| 1.3 | Dirty editor, palette (`Ctrl+K`?) → quit entry. | Same guard. (If palette has no quit entry, record that and rely on 1.1/1.2.) | Manual |
| 1.4 | Two dirty editors + one clean, WM close. | One prompt per dirty tab; cancelling any one aborts the whole close, nothing closes. | Manual |
| 1.5 | Dirty editor open; apply a layout preset that reuses the tab ID. | Prompt first; on Discard/Save the new layout mounts **fresh** buffers (no old content in new file, no silent dirty-clear). | Manual |
| 1.6 | New in-memory editor, type, **Save As** to `/tmp/cr59-new.txt`, immediately type more, wait 1 s. | File keeps the pre-Save-As text; the extra typing is dirty again, not silently re-read/discarded. | Auto (component test) + Manual |
| 1.7 | Open file, type, press Ctrl+S, type **during** the save (fast double-edit). | After save, dirty indicator returns for the in-flight edit; file on disk equals the first snapshot, second edit still unsaved. | Auto + Manual |
| 1.8 | Make a file unreadable (e.g. `chmod 000` as non-root, or open a directory path via CLI), open it, try Ctrl+S. | Read-only / error state, save disabled, file **not** truncated; **Save As** to a writable path clears read-only and saves. | Auto + Manual |
| 1.9 | Open a file, press Ctrl+S immediately (before initial read completes — repeat 10× if needed). | No empty-file write; save only becomes available once the read settles. | Auto (component test) + Manual |
| 1.10 | Edit, then external change to same file while dirty. | External-change notice; no auto-overwrite of either copy. | Manual |
| 1.11 | Spreadsheet: edit cells, close tab immediately (within ~50 ms). | Edits persisted in the workbook data, not lost on unmount. | Auto + Manual |

## 2. CLI and tab IDs

Key files: `src-tauri/src/cli.rs`, `src/App.jsx` (ID allocators, CLI
drain), `src/platform/nextTabset.js`, `src/platform/terminalFileLinks.js`.

| # | How | Expected | Type |
|---|---|---|---|
| 2.1 | From an **external** terminal: `flexterm /tmp/cr59-a.txt /tmp/cr59-b.txt` (two files). | Both open, distinct tab IDs, no FlexLayout throw, no aborted second request. | Auto (Rust) + Manual |
| 2.2 | Rapid splits: split terminal 5× in <1 s, then open 3 files quickly. | All panes/tabs appear; no duplicate-ID errors in console. | Manual |
| 2.3 | Inside a FlexTerm terminal: `ft /tmp/cr59-a.txt`. | Opens in the **next** tabset (new tabset split off if only one exists), not the source tabset. | Manual |
| 2.4 | `flexterm /tmp/cr59-dir:42` (directory with line suffix). | Terminal opens in that directory; no error about a `…:42` path. | Auto + Manual |
| 2.5 | `flexterm --shell <id> /tmp/cr59-dir` where request already implies another shell; also `--shell=<id>` form. | Explicit `--shell` flag wins consistently. | Auto + Manual |
| 2.6 | In terminal output, Ctrl+click a quoted path with spaces: `'my file.txt:12'`. | Opens `my file.txt` at line 12 (one token), not `file.txt:12` resolved against cwd. | Auto + Manual |
| 2.7 | Launch `flexterm file` from an external terminal while FlexTerm runs. | Forwarded to running instance, lands in active tabset, window shown (not hidden). | Manual |
| 2.8 | First launch with args (cold start): `flexterm /tmp/cr59-a.txt`. | Queued request drains once layout/settings ready; file opens, no crash. | Manual |

## 3. Layout load error / no overwrite

Key files: `src-tauri/src/commands/layout.rs`, `src/App.jsx` (layout
load effect).

| # | How | Expected | Type |
|---|---|---|---|
| 3.1 | Corrupt stored layout (stop app, write garbage into the layout store / config `layout`), relaunch. | Load failure is surfaced (log/toast); app falls back to default **in memory only**; after exit + relaunch the stored value is still the corrupted one, not overwritten by the default. | Manual |
| 3.2 | Normal: arrange 2 tabsets, quit, relaunch. | Layout restored exactly. | Manual |
| 3.3 | `save_layout` with a non-object (string/array) via devtools/IPC probe. | Rejected with `{success:false}`, not stored. | Auto + Manual |

## 4. PTY lifecycle, scrollback, resize

Key files: `src-tauri/src/pty/session.rs`, `src-tauri/src/pty/manager.rs`,
`src/components/TerminalComponent.jsx`, `src/platform/scrollback.js`.

| # | How | Expected | Type |
|---|---|---|---|
| 4.1 | Create terminal with an immediately-exiting shell (e.g. `sh -c exit` custom profile), then `create` again with same ID. | First exits cleanly (exit code shown); second create spawns fresh, not `existed:true` on a dead terminal. | Auto (Rust) + Manual |
| 4.2 | Open terminal in a small pane, resize pane once, run `stty size` / `tput cols`. | Reported size matches the pane after first resize (not stale pre-spawn size). | Manual |
| 4.3 | Open a terminal tab and close it immediately (during history read/spawn). | No orphan PTY: no shell process left, no late spawn after close. | Auto + Manual |
| 4.4 | Scroll back, produce output, reload page / reattach. | Scrollback restored; no duplicated or skipped chunk at the watermark boundary. | Manual |
| 4.5 | Legacy scrollback present in localStorage only; backend save fails (simulate by stopping backend? use dev + console). | LocalStorage entry **kept** on failed save; migrated only after successful backend save. | Auto + Manual |
| 4.6 | Resize window rapidly while typing. | Single resize owner — no double-resize flicker; prompt redraws correctly. | Manual |
| 4.7 | `kill` a shell from outside; check session cleanup. | Exit event fires, no zombie `flexterm` children remain. | Manual |

## 5. Config durability, migration, shortcuts, shells guard

Key files: `src-tauri/src/config.rs`, `src-tauri/src/settings.rs`,
`src-tauri/src/shells.rs`, `src-tauri/src/commands/settings.rs`,
`src-tauri/src/commands/shells.rs`.

| # | How | Expected | Type |
|---|---|---|---|
| 5.1 | Stop app; corrupt `config.json` (invalid JSON), leave valid `config.json.bak`; relaunch, change a setting, quit, relaunch. | Loads from `.bak`; first write does **not** overwrite the valid `.bak` with the corrupt main. | Manual |
| 5.2 | Hand-edit `quakeShortcut` to garbage, relaunch. | Repaired to a default/valid accelerator; app starts (Windows: registration failure is fatal — expect repair, not exit). | Manual |
| 5.3 | Settings → disable every built-in shell, then delete the last custom shell. | Guard blocks zero usable shells (error/toast, state unchanged). | Auto + Manual |
| 5.4 | With a valid existing new config, plant an old `flexclaude-terminal` config; relaunch. | Existing config untouched (no layout/shells overwrite, no `migratedFrom` stamp). | Manual |
| 5.5 | Fresh profile (empty config dir) + old Tauri config present → migrate; then add Electron-only source. | First migration only; `migratedFrom` set; no double-merge. | Manual |
| 5.6 | Set F23 bindings deliberately, reload settings. | One-shot schema-v2 migration does **not** revert them. | Auto + Manual |
| 5.7 | Rapidly change two settings in succession. | Final state = newest patch; no older echo reverting it; on forced persist failure, UI rolls back. | Auto + Manual |
| 5.8 | Hand-edit custom profile reusing a disabled built-in ID, reload. | Reserved ID rejected, built-in stays disabled. | Auto + Manual |
| 5.9 | Reset to defaults in Settings. | Every default restored incl. `editorMinimap`. | Manual |

## 6. Window, quake, activation; filesystem / security / CSP

Key files: `src-tauri/src/window/{quake,bounds,activate}.rs`,
`src-tauri/src/commands/files.rs`, `src-tauri/tauri.conf.json`,
`src-tauri/capabilities/{default,pilot}.json`.

| # | How | Expected | Type |
|---|---|---|---|
| 6.1 | Quake: hide (`Alt+``), resize/move, show, quit, relaunch. | Bounds persist (not the off-screen park rect); window reappears on-screen. | Manual |
| 6.2 | Focus another app, press quake hotkey / click tray. | Window activates and raises (Linux X11). | Manual |
| 6.3 | Mixed-DPI monitors (if available): move window to secondary monitor, quit, relaunch. | Restored size correct for the monitor containing the saved rect. | Manual (CI: N/A) |
| 6.4 | `ln -s /tmp/cr59-real.txt /tmp/cr59-link.txt`; attempt editor save to the link path. | Write rejected; target file unchanged. | Auto (Rust) + Manual |
| 6.5 | Open a file > 20 MiB, try save. | Cap error; file untouched. | Auto + Manual |
| 6.6 | Save to filename with leading/trailing spaces, e.g. ` /tmp/cr59- spaced.txt `. | Saved under the exact spaced name (no trim). | Manual |
| 6.7 | Kill -9 the app mid-save (large file, repeat). | Either old or new complete content; never a truncated/partial file (temp+rename). | Manual |
| 6.8 | **CSP regression check (priority).** Release: open a JS file in the editor — lines must not overlap, syntax colours must show, cursor/typing hit-testing must work; right-click for a context menu — positioning/styling normal. Then repeat under `npm run dev`. | Release: **already verified** (user + X11 screenshot after the `style-src-attr` fix). Dev: no CSP violation errors blocking app resources; editor/context menu render identically. | Auto (`csp.test.js` guard) + Manual |
| 6.9 | Inspect release binary / debug build: `pilot` capability is isolated in `capabilities/pilot.json`; plugin registration is `cfg(debug_assertions)` only. | Release: pilot commands are **not registered** (capability grant is inert); debug: pilot works via tauri-pilot. | Manual / CI |
| 6.10 | `save_layout` / file commands from renderer still return `{success, …}` envelopes, never reject. | No unhandled promise rejections in console. | Auto + Manual |

## 7. Settings, palette, focus, a11y, find box, context menus

Key files: `src/components/{SettingsModal,CommandPalette,TerminalSearch}.jsx`,
`src/hooks/{useSettings,useModalFocus}.js`, `src/platform/menuKeyboard.js`,
`src/App.jsx` (`isTypingTarget` guard).

| # | How | Expected | Type |
|---|---|---|---|
| 7.1 | Open Settings, Tab through it, close via Esc. | Focus trapped inside modal; on close, focus returns to the previously focused element (not `body`). | Manual |
| 7.2 | Rebind a shortcut, open palette. | Palette hint shows the **new** binding. | Manual |
| 7.3 | Palette: arrow keys + Enter, check `aria-activedescendant`. | Keyboard selection works, screen-reader active item announced. | Manual |
| 7.4 | Dirty editor tab: check dirty indicator has text alternative. | Not a bare dot — label/aria text present. | Manual |
| 7.5 | Terminal find box open (`Ctrl+Shift+F` or `/`): press Ctrl+W / Ctrl+O. | No tab close / file open; keystrokes go to the find input. | Manual |
| 7.6 | Ctrl+S while find box focused. | Save behaviour unchanged (find input does not swallow/block editor save incorrectly). | Manual |
| 7.7 | Right-click in terminal/editor → context menu, navigate with ↑/↓, Enter, Esc. | Items focusable in order, Enter activates, Esc closes and restores focus. | Auto + Manual |
| 7.8 | Settings → change value, force backend failure (dev: break invoke). | UI rolls back to previous value, error shown. | Auto + Manual |

## 8. CI gates

Only provable after push. Key files: `.github/workflows/ci.yml`,
`docs/ci.md`, `.cargo/audit.toml`.

- [ ] Push `fix/cr-59-remediation`; both jobs green:
      `windows-latest` and `ubuntu-24.04`, Rust **1.95.0**, Node 24.
- [ ] New steps pass: `cargo fmt --check`, `clippy -D warnings`,
      `cargo audit` (allowlist empty — a hit is a real finding),
      `npm audit --omit=dev` (report only, `continue-on-error`).
- [ ] `npm run build` artifacts upload per OS (deb + AppImage on
      Linux, NSIS on Windows). First Windows run on this branch —
      treat any Windows-only failure as unverified code, not noise.

## Sign-off

Record per section: PASS / FAIL with repro notes. Acceptance =
§0 build + §1–§7 all PASS on Linux + CI green (§8). Windows-only
items (§2.7 hooks, §6.2 quake fatal path, ConPTY) remain
compile/CI-checked only until a Windows live run — say so in the
acceptance note instead of marking them verified.
