# CR #59 remediation — manual regression test plan

Merged to `main` 2026-12-30 (`0732a22`, fast-forward from
`fix/cr-59-remediation`); #59/#60–#70 closed/Done. User-only checks
remain Parked on the board (#74–#79) — see the final acceptance note
at the end of this file.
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
| 2.3 | Inside a FlexTerm terminal: `flt /tmp/cr59-a.txt`. | Opens in the **next** tabset (new tabset split off if only one exists), not the source tabset. | Manual |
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

## Results — orchestrator log (2026-12-29)

Run by lead delegating one fresh subagent per delegatable test.
Subagents test only: no code changes, no commits, no branch switches.
Live-config safety: isolated `XDG_CONFIG_HOME` under `/tmp/cr59-*`
for config-mutating tests; live `~/.config/com.flexterm.app`
untouched. `You` = needs the user (tray / screen reader / Windows /
multi-monitor). `Attempt` = scripted by agent, timing-sensitive —
treat a FAIL as evidence to confirm manually, a PASS as weak.

| ID | Result | Evidence | By |
|---|---|---|---|
| §0 / baseline | PASS (2 env gaps) | `npm test` 539/539; `cargo test` 203/203; fmt/clippy/check clean (1.101.0); `npm run build` exit 0, binary + deb + AppImage from one build. `cargo audit` not installed locally; 1.95.0 toolchain lacks clippy component (CI run #50 covers both). | baseline |
| pilot smoke | PASS | `tauri-pilot ping/state/snapshot` work on Linux via `$XDG_RUNTIME_DIR/tauri-pilot-com.flexterm.app.sock` (no Windows-style instance file). Isolated `XDG_CONFIG_HOME`, live config untouched. | baseline |
| §8 CI | PASS (prior) | Run #50 green on both OSes per HANDOFF; not re-run (no push since). | — |
| 1.1 WM close | **FAIL** | WM close (`xdotool windowclose`, 2/2) exits <1 s with dirty dot set, no prompt — window destroyed before `prevent_close()` holds. Guard works via `window.close()` IPC, but prompt has only Close tab / Keep open (no Save). See `docs/CodeReview/cr59-1-1-wm-close-bypasses-dirty-guard.md`. | test-1-1 |
| 1.3 palette quit | PASS | Ctrl+Shift+P → Quit → "Unsaved changes" prompt; Escape keeps window/dirty/content byte-identical; Return closes, disk unchanged. No Save button (same as 1.1 finding). | test-1-3 |
| 1.4 multi-dirty WM close | **FAIL** (WM) / PASS (renderer) | WM close exits with no prompt (same §1.1 bypass). Via `window_control` IPC: one prompt per dirty tab, cancelling any one aborts the whole close, clean tabs never prompt. Incidental: cold `npm run dev -- <3 files>` drain opened 4 duplicate tab sets (see §2.8). | test-1-4 |
| 1.5 preset apply | PASS | Guard fires before layout change; Discard remounts fresh buffer (new file content only, disk unchanged); Keep preserves dirty state. No Save option (same §1.1 finding). | test-1-5 |
| 1.6 Save As baseline | PASS | File kept pre-Save-As text after immediate typing; dirty dot returned; both chunks in live buffer. (In-memory tabs show dirty=0 by design until Save As.) | test-1-6 |
| 1.7 save during edit | PASS | 5 MiB file, dirty-dot poller proved second edit landed mid-save (60/60 polls dirty, never dipped); disk = first snapshot, dirty returned. 10–50 KB attempts were timing-inconclusive but final states correct. | test-1-7 |
| 1.8 unreadable / read-only | PASS (safety) + defect | File never truncated/modified (hash/mtime/inode identical); Ctrl+S inert; Save As clears read-only. **Defect:** Save As after failed initial read writes a 0-byte file despite "write a copy" banner. See `docs/CodeReview/cr59-1-8-saveas-writes-empty-buffer.md`. | test-1-8 |
| 1.9 save before read settles | PASS | CLI opens pre-read (race impossible); layout-restore path with 15 MiB file: placeholder present before AND after Ctrl+S (3 proven iterations), file hash unchanged, full content loaded. | test-1-9 |
| 1.10 external change while dirty | **FAIL** | Detection OK: buffer kept local edit, disk kept external version, `★` star shown. But Ctrl+S silently overwrote the external change with no confirmation. See `docs/CodeReview/cr59-1-10-save-clobbers-external-change.md`. | test-1-10 |
| 1.11 spreadsheet close | **FAIL** | Closing a spreadsheet tab discards all workbook data unconditionally (39 ms fast close and slow control both lost data; save runs on post-delete model before unmount flush). See `docs/CodeReview/cr59-1-11-spreadsheet-close-discards-data.md`. | test-1-11 |
| 2.1 CLI two files (cold) | **FAIL** | Release cold launch with two file args opened neither (default Terminal + welcome Editor only, ≥14 s). See `docs/CodeReview/cr59-2-1-cold-start-cli-drain-dropped.md`. | test-2-1 |
| 2.2 rapid splits | PASS | 5 splits in 45 ms; 6 terminals + 3 files, distinct IDs, no duplicate-ID/FlexLayout errors in logs. | test-2-2 |
| 2.3 ft → next tabset | PASS | `ft` opened file in a different tabset than source; single-tabset case split a new tabset off. | test-2-3 |
| 2.4 directory:line | PASS | Forwarded `/tmp/cr59-2.4-dir:42` → new terminal with `cwd` `/tmp/cr59-2.4-dir` (layout + live `pwd`), no `:42` error. | test-2-4 |
| 2.5 --shell precedence | PASS | `--shell sh` and `--shell=sh` both spawned `sh` (not implied `bash`), correct cwd. | test-2-5 |
| 2.6 quoted path Ctrl+click | PASS | `'.../my file.txt:12'` opened as one token, cursor at line 12; no cwd-relative misparse. | test-2-6 |
| 2.7 forward to running instance | PASS | Release: forward (0.065 s) to original PID, file in active tabset; from minimized state the window reappeared/raised. | test-2-7 |
| 2.8 cold start single file | **FAIL** | Debug and release: 0 tabs for the arg file (default layout only, no crash, no drain log lines; no `startup:` args line in app.log). Same failure as §2.1. | test-2-8 |
| 3.1 corrupt layout | **FAIL** | Non-object stored layout: silent default fallback (no toast/log/error), and clean-quit flush overwrites the stored garbage with the default. See `docs/CodeReview/cr59-3-1-corrupt-layout-silent-fallback-overwritten-on-clean-quit.md`. | test-3-1 |
| 3.2 normal restore | PASS | 2-tabset layout restored byte-identically after quit/relaunch (same UUIDs, filePath, weights, selection, cwd). | test-3-2 |
| 3.3 save_layout non-object | PASS | String/array/number/null all rejected `{success:false, error}`, stored layout untouched; valid-object control stored verbatim. | test-3-3 |
| 4.1 exit + recreate ID | PASS | Exiting shell (exit 7) freed the ID; re-create spawned fresh (new PID), live control still `existed:true`. | test-4-1 |
| 4.2 resize size | PASS | Single divider drag: `stty size` cols 71 → 47 matching pane rect (613 → 414 px); `tput cols` agrees. | test-4-2 |
| 4.3 close terminal immediately | PASS | Split→close in 9–13 ms (mid-spawn); no orphan shells, no late `Terminal created`, layout stable. | test-4-3 |
| 4.4 scrollback restore | **FAIL** | First reload restores correctly, but an idle reload flushes `seq=0`, replaying the retained buffer on top — every line duplicated twice (and persisted). See `docs/CodeReview/cr59-4-4-seq0-flush-duplicates-on-reattach.md`. | test-4-4 |
| 4.5 legacy scrollback migration | PASS | On both injected failure modes (`{success:false}`, throw) the localStorage entry was kept verbatim; on success the backend file got the verbatim payload and only then was the legacy entry removed. | test-4-5 |
| 4.6 rapid resize while typing | PASS | Window + divider resize storms converged to correct `stty` sizes, prompt clean, no double-resize errors. Incidental: divider drag steals terminal focus (keystrokes dropped) — see `docs/CodeReview/cr59-4-6-divider-drag-steals-terminal-focus.md`. | test-4-6 |
| 4.7 kill shell from outside | PASS | `kill -9` on shell: exit toast within 1 s, 0 zombie children, slot freed, app alive. (Signal death reported as code 1, not 137 — fidelity nit, not a cleanup defect.) | test-4-7 |
| 5.1 corrupt config + .bak | PASS | Loaded from `.bak` (app.log confirms); first write after recovery healed main without overwriting the good `.bak`; setting persisted on next relaunch. | test-5-1 |
| 5.2 garbage quakeShortcut | PASS (Linux) | Garbage and empty values both repaired to default `alt+\`` on load, app starts, hotkey live. Windows fatal-registration half untested here. | test-5-2 |
| 5.3 zero usable shells | PASS | Disabling all built-ins left the custom shell usable; deleting the last custom shell rejected `{success:false}` with state unchanged. | test-5-3 |
| 5.4 existing config untouched | **FAIL** | Planted old Electron config migrated into a valid existing config on relaunch: `migratedFrom` stamped; in the no-custom-shells case old `shells` also injected. See `docs/CodeReview/cr59-5-4-electron-migration-runs-on-existing-config.md`. | test-5-4 |
| 5.5 fresh profile migration | PASS | Old-Tauri source migrated once (`migratedFrom` set, layout/shells/history verbatim); Electron source added later caused no double-merge. | test-5-5 |
| 5.6 F23 schema-v2 migration | PASS | Deliberate F23 rebinds preserved across in-session reloads and relaunch, including after the migration actually fired on a pre-v2 seed. | test-5-6 |
| 5.7 rapid settings patches | PASS | Back-to-back patches: newest wins in all polls/on disk; forced persist failure rolls the UI back (visible error on shell toggles). | test-5-7 |
| 5.8 reserved shell ID | PASS | Reusing disabled built-in id `bash` rejected at write and dropped on reload; built-in stays disabled. | test-5-8 |
| 5.9 reset to defaults | PASS | Real Reset button restored all 10 dirtied values incl. `editorMinimap`; IPC and on-disk match pristine defaults exactly. | test-5-9 |
| 6.1 quake bounds | PASS | Hide/show OK; distinctive geometry (0,120 / 2560×936) persisted on quit and restored on-screen after relaunch, not the park rect. | test-6-1 |
| 6.2 activation (hotkey) | PASS | Alt+` from another app raises/activates (visible and hidden cases). Tray-click half: You. | test-6-2 |
| 6.4 symlink save | PASS | UI Ctrl+S and IPC `write_text_file` both rejected with `is a symlink`; target hash/inode unchanged, link intact. | test-6-4 |
| 6.5 20 MiB cap | PASS | Read and write both rejected >20,971,520 bytes with cap error; files untouched. | test-6-5 |
| 6.6 spaced filename | PASS (IPC) / **FAIL** (UI) | `write_text_file` writes the exact spaced name; UI Save As via the native GTK dialog trims both spaces. See `docs/CodeReview/cr59-6-6-ui-saveas-dialog-trims-spaces.md`. | test-6-6 |
| 6.7 kill -9 mid-save | PASS | Two genuine mid-`write_all` kills (partial temp caught); target always complete OLD, never partial. Orphan temp files remain after SIGKILL (hygiene, not integrity). | test-6-7 |
| 6.8 CSP (release) | PASS (prior) | Editor + context menu live-verified after the `style-src-attr` fix, per HANDOFF/plan. | — |
| 6.8 CSP (dev) | PASS | Zero CSP violations in a full session scan; editor colours/no-overlap/typing and both context menus verified. (Dev CSP appears unenforced via devUrl — enforcement is the release path + `csp.test.js` guard.) | test-6-8 |
| 6.9 pilot isolation | PASS | Registration `#[cfg(debug_assertions)]` (lib.rs:520); `pilot:default` only in pilot.json; release binary has 0 pilot strings/symbols and no socket; debug ping OK. | test-6-9 |
| 6.10 envelopes never reject | PASS | 13 IPC + 16 renderer probes all resolved to `{success, …}` envelopes (incl. all error cases); zero unhandled rejections. | test-6-10 |
| 6.3 mixed-DPI | You / N/A | Single-monitor machine. | — |
| 7.1 settings focus trap | **FAIL** (reverse) | Forward Tab traps and wraps; Esc restores focus correctly. Shift+Tab from first control escapes the modal (WebKitGTK delivers `key: "Unidentified"`). See `docs/CodeReview/cr59-7-1-shifttab-escapes-modal.md`. | test-7-1 |
| 7.2 palette hint after rebind | PASS | Close tab hint updated `[Ctrl] [W]` → `[Ctrl] [Shift] [Q]` after UI rebind. | test-7-2 |
| 7.3 palette keyboard/aria | PASS (DOM half) | `aria-activedescendant` tracks arrows, single `aria-selected`, Enter executes; wrap works. Actual SR announcement: You. | test-7-3 |
| 7.4 dirty indicator text alternative | PASS + finding | Status bar has `aria-label`/`role="status"`; tab dot is `title`-only with no accessible name in the tab tree. See `docs/CodeReview/cr59-7-4-tab-dirty-dot-title-only-no-accessible-name.md`. | test-7-4 |
| 7.5 find box Ctrl+W/Ctrl+O | PASS | Find box (Ctrl+F) swallowed both; tab survived, no dialog, plain typing works; Ctrl+W closes again after Esc. | test-7-5 |
| 7.6 Ctrl+S in find box | PASS | Ctrl+S ignored while find focused (typing-target guard), no residue; editor saves normally from the editor tab. | test-7-6 |
| 7.7 context menu keyboard | PASS | Terminal + editor menus: arrows navigate in order (skipping disabled), Enter activates, Esc closes and restores focus. | test-7-7 |
| 7.8 settings backend failure | PASS | Forced persist failure: shell toggle rolls back with visible error; generic field rolls back (console-only error, pre-known §5.7 caveat). Recovery after unwrap OK. | test-7-8 |

## Sign-off summary (orchestrator, 2026-12-29)

Delegated run: one fresh subagent per delegatable test (baseline + §1.1–1.11, §2.1–2.8,
§3.1–3.3, §4.1–4.7, §5.1–5.9, §6.1–6.2, §6.4–6.10, §7.1–7.8), all on Linux
(debug via tauri-pilot, release via xdotool/side-effects, isolated
`XDG_CONFIG_HOME` throughout — live config untouched). No source changes,
no commits. §8 CI and §6.8 release CSP were already verified before this run.

**Counts: 44 PASS · 8 FAIL · 1 split PASS/FAIL (§6.6) · 1 partial FAIL (§7.1) ·
2 You-only · 1 N/A.** FAILs, all with findings docs in `docs/CodeReview/`:

1. **§1.1 / §1.4 (WM)** — WM close bypasses the dirty guard entirely.
2. **§1.8** — Save As after a failed initial read writes a 0-byte file.
3. **§1.10** — Ctrl+S silently clobbers an external change (detection works).
4. **§1.11** — closing a spreadsheet tab discards all workbook data.
5. **§2.1 / §2.8** — cold-start CLI drain drops launch args (debug + release).
6. **§3.1** — corrupt layout falls back silently and is overwritten on clean quit.
7. **§4.4** — idle reattach flushes `seq=0`, duplicating all scrollback.
8. **§5.4** — Electron migration runs on an existing config.
9. **§6.6 (UI)** — native Save As dialog trims spaced filenames.
10. **§7.1 (reverse)** — Shift+Tab escapes the Settings modal (WebKitGTK).

Plus non-blocking findings: §7.4 tab dirty dot is `title`-only (no accessible
name), §4.6 divider drag steals terminal focus, §4.7 signal death reports
code 1 not 137.

**Still needs the user:** §1.2 (tray Quit), §6.2 tray-click half, §7.3
screen-reader announcement, §6.3 (no second monitor here), and the whole
Windows-only set (ConPTY live, quake fatal registration, `cmd` `flt` hook,
clipboard, NSIS install/uninstall, release pilot-absence live proof).
Acceptance per the plan's own bar (§1–§7 PASS on Linux + CI green) is
**not** met — the FAILs above block it. Fixes are a separate step; nothing
was changed by this run.
| 1.2 tray Quit | You | Appindicator tray menu not reliably drivable by pilot/xdotool. | — |
| 6.3 mixed-DPI | You / N/A | This machine has a single monitor. | — |

## Final acceptance (2026-12-30)

All 10 FAILs from the 2026-12-29 round were fixed on
`fix/cr-59-remediation` (including the `ft` → `flt` hook rename) and
re-verified: `npm test` 564/564, `cargo test --locked` 208/208,
fmt/clippy clean, full `npm run build` exit 0. The user accepted the
Linux-tested set ("rest of the tests are green") and the branch was
fast-forwarded into `main` at `0732a22`; #59, umbrella #60 and
subtasks #61–#70 are closed (board Done). §6.6 (GTK dialog trim) was
accepted as a platform limitation — backend stays verbatim.

Parked for a later user round (board Parked, `manual-test` label,
assigned to chm-dev): #74 §7.3 screen-reader announcement, #75 §6.3
multi-monitor DPI, #76 ConPTY / PEB cwd / quake slide + bounds, #77
`cmd` `flt` hook + clipboard, #78 NSIS install/uninstall, #79 quake
fatal registration / pilot absence / §6.6 trim on Windows. Known
residual: an edit <50 ms before a spreadsheet close may close
unprompted. Pre-merge Parked pre-release gates unchanged: M3 B1/B2/B6,
M4 perf battery, M5 packaging/updater.
