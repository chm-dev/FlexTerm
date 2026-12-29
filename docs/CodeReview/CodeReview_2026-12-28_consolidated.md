# FlexTerm consolidated code review — 2026-12-28

**Status:** consolidated and corrected; action document. No source files were modified.
**Board item:** [#59 — Code review 2026-12-28: consolidated remediation](https://github.com/chm-dev/FlexTerm/issues/59) (Backlog · L · P1).
**Compiled from:** [DeepSeek review](CodeReview_2026-12-28_deepseek.md) and [glimmer review](CodeReview_2026-12-28_glimmer.md); reconciliation also verified the cited code paths and added two findings neither source had.
**Scope:** current working tree — renderer (`src/`), Rust backend (`src-tauri/src/`), Tauri config/capabilities, CI, dependencies, and the vendored `portable-pty` patches.
**Method:** static review. I did not rerun `npm test`, `cargo test`, or `npm run build`. I did cross-check `npm audit --omit=dev` (6 production vulnerabilities; full audit includes dev-toolchain entries).
**Source references:** `D H1…H11`, `D M1…M12`, `D low (… )` = DeepSeek review; `G H1…H6`, `G medium (…)`, `G low (…)` = glimmer review; `NEW` = added during reconciliation.

## How to read this document

- One canonical entry per distinct issue; duplicates from the two reviews are merged and both sources are listed.
- **Severity** is the higher of the source ratings. Trigger caveats are included because several High items are narrow races or functional failures rather than data loss. Severity is a scheduling signal, not a probability estimate.
- **Confidence:** `Confirmed` = verified against the current source; `Static` = code-path reasoning, not reproduced; `Needs test` = runtime/hypothesis-level.
- Each fix is a suggested direction, not a mandate; keep the cited tests and platform invariants in mind.
- `ED` editor/spreadsheet · `LT` layout/tabs/CLI · `CF` config persistence · `ST` settings/shells · `PT` PTY/terminal · `WN` window/native/threading · `FS` filesystem/security · `UI` renderer/accessibility · `QA` tests/CI/cleanup.

## Priorities

1. **Stop editor/tab data loss first:** ED-1 (quit/preset dirty guard), ED-2 (preset component reuse), ED-3 (Save As read-back), ED-4 (save baseline), ED-5 (failed read), ED-6 (in-flight read), LT-1 (duplicate IDs).
2. **Protect persistence and terminal lifetime:** CF-1 (corrupt-config backup), CF-2 (dirty loss), CF-3 (migration overwrite), PT-1 (dead Ready slot), PT-2 (first resize), PT-3 (orphan PTY), WN-4 (GTK cross-thread), WN-6 (blocking commands).
3. **Fix functional/CLI correctness:** LT-2 (CLI drain), LT-3 (`from_inside`), LT-4 (layout-load fallback), PT-4 (spawn error kill), and the remaining High items.
4. **Security/filesystem hardening:** FS-1 (write guards), FS-2 (atomic writes), FS-3 (CSP + debug capability), FS-4 (`save_layout` validation).
5. **Then medium/low items and the QA gates:** UI/accessibility, ST settings races, tests/CI, dependency audit.

## Corrections applied to the source reviews

1. **`write_text_file` has no 20 MiB cap.** DeepSeek H10 says read/write perform “up to 20 MiB” of I/O. Only `read_text_file` has the cap; `write_text_file` is unbounded and also lacks regular-file/symlink checks. See FS-1.
2. **The 3 s clipboard timeout is Linux-only.** DeepSeek H10's “wait up to 3 s” applies to the Linux `arboard` worker; the Windows path has no such timeout. The synchronous-command blocking issue remains.
3. **The layout-load overwrite is not immediate.** glimmer H6 is a real finding, but a pure `setModel` does not fire FlexLayout's `onModelChange`. The fallback default is persisted later by `pagehide`/`flushPendingSave` or the next structural change. See LT-4.
4. **The first-resize bug is timing-dependent.** glimmer H3 is real, but the post-spawn `handleResize` still sends the resize when the pre-spawn 100 ms timer has not already recorded the dimensions. “Never sent” is too strong; see PT-2.
5. **The `saveFile` wedge requires an IPC/transport rejection.** The command contract says commands never reject; `electronAPICompat` returns bare `invoke()` and does not guarantee that. The latent wedge is real but needs a transport failure; see ED-7.
6. **The dead-`Ready` slot is a narrow race.** The waiter must remove before `install`; it is a genuine lifecycle bug, not a guaranteed outcome of a fast shell. See PT-1.
7. **Audit scope.** glimmer's “6 vulnerabilities” is the production audit (`npm audit --omit=dev`); the full audit currently adds dev-toolchain (vite/vitest) entries. See QA-3.
8. **Path trimming is consistent for the watcher, but still breaks filenames.** DeepSeek's “watcher keys are altered” is not a mismatch in the current code (the watcher also trims); the real defect is that legitimate leading/trailing-space paths cannot be opened/saved. See FS-6.
9. **`save_layout` accepts any JSON value.** Confirmed; the command does not enforce the object contract. See FS-4.

## ED — Editor and spreadsheet

| ID | Sev | Finding | Sources | Fix direction | Confidence |
|---|---|---|---|---|---|
| ED-1 | High | Quit/replace layout discards unsaved file-backed editor buffers. There is no close-requested, before-unload, or app-quit guard; applying a preset clears `dirtyRef` and swaps the model. Pending 250 ms layout saves are not awaited before exit ([App.jsx](../../src/App.jsx#L1851)). | D H1 | One shared dirty-buffer guard for window close, tray quit, window-manager close, and preset apply; prompt per dirty tab and await the layout-save flush. | Confirmed |
| ED-2 | High | Applying a layout preset reuses components for overlapping tab IDs. A reused editor keeps `loadedRef`/the old buffer; the new `filePath` re-baselines and clears dirty; a reused spreadsheet keeps `initialDataRef`. A save can write old content into the new file. | D H3; G medium (spreadsheet stale) | Add a layout-generation/epoch to the React key and remount editors/spreadsheets on preset apply. Save As inside one layout must not bump it. | Confirmed |
| ED-3 | High | Save As on a fresh in-memory editor writes the buffer, then binds `filePath`. The load effect sees `loadedRef=false` and re-reads the file, overwriting edits made while write/read is in flight. | D H4 | Distinguish “started in memory” from “restored file-backed”; skip re-read after Save As and keep the live buffer as source of truth. | Confirmed |
| ED-4 | High | Ctrl+S saves `codeRef.current`, then assigns the *current* buffer as the clean baseline after the await. Edits made during the save become clean without being in the file. | D H5 | Snapshot `contentToSave`; after success set the baseline to that snapshot and re-evaluate dirty versus the live buffer. | Confirmed |
| ED-5 | High | A failed initial file read still flips `initialReadDone`, mounts an empty buffer, and leaves saving enabled; Ctrl+S can overwrite/truncate the file. | D H6 | Surface the read failure, keep the tab read-only until a successful read or explicit overwrite confirmation, and disable save while unresolved. | Confirmed |
| ED-6 | High | **NEW:** a restored file-backed tab registers its save handler immediately with `codeRef` still empty while the initial read is pending. Ctrl+S during that window writes an empty file. This is distinct from ED-5's failure case. | NEW (reconciliation) | Register/enable the save handler only after the initial read settles; guard on `initialReadDone` and a non-null baseline. | Confirmed |
| ED-7 | High | `saveFile` sets `watchRef.saving=true` and awaits the write/watch with no `try/finally`; an IPC rejection leaves `saving` true forever and external mtime events permanently stashed. | G H4 | `try/finally` reset and replay the stash; consider a wrapper in `electronAPICompat` that normalizes rejections. | Static (needs transport failure) |
| ED-8 | Medium | The window resize listener is added in `handleEditorDidMount` and its cleanup is returned from `onMount`, which `@monaco-editor/react` ignores. The separate 100 ms resize timer is also not cleared. | D M11; G medium (same) | Move listener/timer into a `useEffect` with cleanup. | Confirmed |
| ED-9 | Medium | Spreadsheet edits within the 50 ms debounce are lost when the component unmounts/its tab closes; `initialData` never resyncs after a preset or revision. | D M4; G medium (spreadsheet) | Flush `persistWorkbookData()` on unmount/close; resync on a layout revision (or remount via ED-2). | Confirmed |

## LT — Layout, tabs, CLI

| ID | Sev | Finding | Sources | Fix direction | Confidence |
|---|---|---|---|---|---|
| LT-1 | High | Tab-ID allocators read render-scoped counters after awaiting file reads/cwd; the CLI loop reuses one closure. `flexterm a b`, rapid splits, and quick opens reuse an ID; FlexLayout throws and the remaining CLI requests abort. | D H2; G medium (counters) | A synchronous ref-backed allocator per component type, called before the first await; per-request error handling. | Confirmed |
| LT-2 | High | The mount-time CLI drain runs before settings/layout are ready. File requests hit optional `layoutRef` no-ops; terminal requests dereference a null layout. The queue is already emptied and the loop has no per-request try/catch. | D H8; G medium (CLI drain) | Gate draining on a ready model/settings; drain again on the readiness transition; handle each request independently. | Confirmed |
| LT-3 | High | `from_inside` never reaches the renderer correctly: `#[serde(rename_all="camelCase")]` renames enum variants, not struct-variant fields; the field serializes as `from_inside`, while the renderer reads `fromInside`. Separately, the single-instance callback reads `FLEXTERM_BIN` from the first instance's environment, not the launching process's. | D H7 | Add `rename_all_fields="camelCase"` or explicit field renames; carry the inside/outside marker as an explicit launch argument. | Confirmed |
| LT-4 | High | On `load_layout` `success:false`, the effect logs and falls through to the default layout. The stored layout is not overwritten immediately (no `onModelChange` for a pure `setModel`), but it is overwritten on `pagehide`/next structural save. | G H6 (corrected) | Return early on error; only use the default when the backend confirms no stored layout; surface the load failure. | Confirmed |
| LT-5 | Low | `flexterm <dir>:42` strips the suffix to test `is_dir`, then resolves the unstripped path in `terminal_request`, producing an error. | G low (CLI) | Pass the stripped path (`path_part`) to the terminal request; define whether a line suffix is meaningful for directories. | Confirmed |
| LT-6 | Low | `--shell` retro-patching only fills targets whose shell is `None`; a terminal request that already carries a shell ignores the flag. | G low (--shell) | Decide the precedence rule and apply it consistently; likely the explicit CLI flag should win. | Confirmed |
| LT-7 | Low | **NEW:** Ctrl+click file links split quoted paths containing spaces into separate tokens (`'my file.txt:12'` → `my` and `file.txt:12`). The bare suffix can resolve against cwd and open a different file. | NEW (reconciliation) | Parse quoted runs as one token (or include whitespace inside quotes); add tests for quoted paths with spaces and punctuation. | Confirmed |

## CF — Config persistence

| ID | Sev | Finding | Sources | Fix direction | Confidence |
|---|---|---|---|---|---|
| CF-1 | High | Config load falls back to `config.json.bak`, but the load source is not carried into `Config`. The first write's `backup_once` unconditionally copies the corrupt main file over the valid `.bak` before writing. | D H9; G H2 | Track the load source; never overwrite a valid `.bak` with an unparseable main file; mark/skip backup after a fallback load. | Confirmed |
| CF-2 | Medium | `flush()` and the writer clear `dirty` before writing and only `eprintln!` a failure. A transient write error permanently drops the pending change. | D M6; G medium (flush/writer) | Restore `dirty` on error, retry/back off, and log to `app.log`. | Confirmed |
| CF-3 | Medium | Electron migration runs whenever `migratedFrom` is absent, even when a readable new config already exists, and inserts `layout`/`shells` over existing values. This contradicts AGENTS.md's “never overwrites an existing new config”. | G medium (migration) | Gate the Electron merge on an explicit first-run/no-config condition, or only fill absent keys; add a migration test with an existing config. | Confirmed |
| CF-4 | Low | An existing previous-Tauri config containing only `{}` is a successful migration: it sets `migratedFrom`, blocks Electron fallback, and leaves the new doc empty. | G low (migration) | Treat an empty/meaningless source document as “absent” for fallback purposes, or allow Electron migration when the migrated doc has no relevant keys. | Confirmed |
| CF-5 | Medium | The config writer thread is spawned with `let _ = …spawn`; a spawn failure silently disables all persistence while in-memory updates continue. | G medium (config writer spawn) | Store/check the spawn result, fall back to synchronous writes, and report the failure. | Confirmed |
| CF-6 | Low | `FileMtimeWatcher::ensure_started` marks `started` before spawning and ignores spawn failure; external-change detection dies silently for the process lifetime. | G medium (watcher spawn, refined) | Check the spawn result and clear/reset the started flag on failure; log loudly. | Confirmed |
| CF-7 | Low | `write_atomic` writes and renames without `fsync`; a crash can lose the config or leave a zero-length/temporary file. | G medium (fsync, refined) | `sync_all` the temp file (and optionally the directory) before rename, or document the accepted durability trade-off. | Confirmed |

## ST — Settings, shells, shortcuts

| ID | Sev | Finding | Sources | Fix direction | Confidence |
|---|---|---|---|---|---|
| ST-1 | Medium | `save_settings` is read-modify-write without a lock; concurrent calls can lose patches. `set_quake_shortcut` holds `registered_shortcut` only for the read and write, not across register/unregister, so concurrent calls can leave both bindings live. | G medium (settings) | Serialize settings mutations with one mutex; hold the registration/rebinding lock across the whole register→unregister→persist operation. | Confirmed |
| ST-2 | Medium | `Settings::normalize` only repairs an empty quake shortcut. Any other unparseable stored shortcut makes startup registration fail; Windows treats every registration failure as fatal. Linux leaves `registered_shortcut` set, so re-saving the same value returns success without retrying. | D M10 | Validate/repair the accelerator in `normalize`; distinguish parse errors from OS conflicts; only record `registered_shortcut` after a successful registration. | Confirmed |
| ST-3 | Medium | `save_shells` replaces the custom list without the “at least one usable shell” guard enforced by `save_settings`. Disabling all built-ins, then deleting the last usable custom profile, leaves zero spawnable shells. | D M8 | Centralize the invariant in the config/command layer and enforce it in both `save_settings` and `save_shells`. | Confirmed |
| ST-4 | Low | The F23 shortcut migration runs on every normalize/read, so a user who deliberately sets the old bindings is silently reverted on the next load. | D low (F23) | Make the migration one-shot via a schema marker/version. | Confirmed |
| ST-5 | Low | `CustomShellsSection` starts with `profiles=null`; “Add shell” is not disabled and its spread can throw before the load resolves. The load has no catch. | D low (custom shells) | Disable Add/Save while loading and handle load errors. | Confirmed |
| ST-6 | Low | Reset to defaults omits `editorMinimap` (and other defaults not listed) from the patch. | D low (reset defaults) | Reset from the complete `DEFAULT_SETTINGS` shape. | Confirmed |
| ST-7 | Low | `shells::available()` is a process-lifetime `OnceLock`; a shell installed mid-session is never detected until restart. | G low (OnceLock) | Expose a refresh/invalidation path or detect once per picker-open; document the restart requirement if intentional. | Confirmed |
| ST-8 | Low | A hand-edited custom profile reusing a disabled built-in ID can re-enable that built-in: the built-in is filtered out, then the custom duplicate is appended. | G low (custom profile) | Reject reserved IDs at load as well as on save, or merge complete lists before applying the disabled filter. | Confirmed |
| ST-9 | Medium | The Windows `cmd` hook defines `doskey ft=flexterm $*`; an NSIS install whose directory is not on PATH breaks `ft`. PowerShell uses `$env:FLEXTERM_BIN`. | D M9 | Use `%FLEXTERM_BIN%` in the cmd hook. | Confirmed |

## PT — PTY and terminal lifecycle

| ID | Sev | Finding | Sources | Fix direction | Confidence |
|---|---|---|---|---|---|
| PT-1 | High | A fast-exiting shell can leave a permanently installed dead `Ready` slot: the waiter's `remove` no-ops while the slot is `Starting`, then `install` inserts `Ready`; the coalescer's disconnect path never removes it. Later `create_terminal` returns `existed:true` and reattaches to a dead terminal. | G H1 | Re-check/remove after install; remove by generation when the coalescer disconnects; test a shell that exits immediately. | Confirmed |
| PT-2 | High | The first PTY resize can be skipped: `handleResize` records `lastDimensions` before the `isReadyRef` check, so the post-spawn call sees unchanged dimensions and returns. Timing-dependent: if the spawn completes before the first 100 ms timer, the resize is sent. | G H3 (corrected) | Record dimensions only after the IPC is actually sent; resize after readiness with the current dimensions. | Static |
| PT-3 | High | Unmounting a terminal while the history read/spawn is pending can still spawn an ownerless PTY: `attemptSpawn` never checks `disposed`; `openTerminal` retries via untracked 10 ms timers. Cleanup's `closeTerminal` runs before the late spawn. | D M3; G H5 | Check disposal before/after `createTerminal`; close late spawns; track and cancel all retry timers. | Confirmed |
| PT-4 | Medium | Post-`spawn_command` error paths (`try_clone_reader`, `fcntl`, thread spawns) return without killing the child; `clone_killer` is taken too late. Vendored `portable-pty` has no `Child` `Drop`. | G medium (spawn errors) | Take `clone_killer()` immediately and kill on every post-spawn error. (Windows impact unproven.) | Needs test |
| PT-5 | Medium | `flush` records an output slice in the replay buffer before locking `sinks`; a concurrent `reattach` can snapshot that slice and send it to the new page, then `flush` sends it again. | D M5 | Serialize replay-record and sink swap under a consistent lock order, or track replay/reattach watermarks. | Static |
| PT-6 | Medium | The scrollback handshake uses wall-clock `Date.now()` after capturing the xterm buffer while replay chunks carry backend timestamps. A chunk queued in xterm but not yet parsed can be absent from history yet timestamped ≤ `savedAt`, so `newer_than` skips it. | D M12 | Use a sequence/ack watermark for the capture instead of wall-clock time. | Static |
| PT-7 | Medium | Legacy scrollback migration removes the localStorage entry before the backend save succeeds; a failed save loses the old scrollback. | G medium (legacy migration) | Persist first, then delete; keep the old entry on failure. | Confirmed |
| PT-8 | Medium | Terminal resize IPC is sent twice per change (the component sends it and App's `onResize` sends it again). | D low (resize); G medium (double resize) | Keep one owner of the resize IPC. | Confirmed |
| PT-9 | Low | `live_cwds` holds the manager registry lock while each terminal's cwd performs PEB/`/proc` I/O. | G medium (live_cwds, refined) | Snapshot ids under the lock, query cwd after releasing it, then reconcile. | Confirmed |

## WN — Window, native, threading

| ID | Sev | Finding | Sources | Fix direction | Confidence |
|---|---|---|---|---|---|
| WN-1 | Medium | Windows quake hide can persist the off-screen park rect: the animation thread queues the final `set_position` and clears `animating`; the resulting `Moved` event is then saved by the run loop. On restart the off-screen bounds are rejected and the saved geometry is lost. | D M1 | Clear `animating` only after the main thread applies the final move/hide, or persist the explicit target rect. | Static |
| WN-2 | Medium | A quake slide animation thread-spawn failure leaves `animating=true` and the window parked, suppressing bounds saves for the process lifetime; the spawn result is discarded. | D low (quake); G medium (quake) | Handle the `Result`, clear `animating`, restore/hide the window, log. | Confirmed |
| WN-3 | Medium | Saved bounds are rescaled using the target monitor's scale factor, not the monitor containing the saved rect. Mixed-DPI restores can be visibly too small/large. | D M7 | Select the monitor containing the saved rect's centre and use its scale factor. | Confirmed |
| WN-4 | High | Linux activation calls `gtk_window()`/GDK/GTK from worker threads (quake activation, global-hotkey path, single-instance). Tauri documents `gtk_window` as main-thread-only; GTK is not thread-safe. | D H11 | Look up the XID on the main thread and return only the `u32`; keep Xlib/X11RB work on the worker. | Confirmed |
| WN-5 | Low | Extreme hand-edited `bounds` can overflow i32 arithmetic in the on-screen centre test. | G low (bounds overflow) | Use checked/i64 arithmetic and reject invalid values. | Confirmed |
| WN-6 | High | Synchronous `#[tauri::command]` functions run on the main thread and block it: `read_text_file`/`write_text_file` (up to unbounded write I/O; 20 MiB read), `reveal_file_in_explorer`/`open_path_in_explorer` (5 s D-Bus wait), clipboard (3 s Linux wait), and first-time shell detection (`where.exe`). | D H10 (write-cap statement corrected) | Make blocking commands async/threadpool or await workers without blocking the main thread; keep only in-memory operations synchronous. | Confirmed |
| WN-7 | Low | `spawn_xdg_open` drops the `Child`; exited children are never reaped and become zombies until app exit. | D low (xdg-open) | Spawn a reaper thread or use a wrapper that waits on the child. | Confirmed |

## FS — Filesystem and security

| ID | Sev | Finding | Sources | Fix direction | Confidence |
|---|---|---|---|---|---|
| FS-1 | Medium | `write_text_file` has no size cap, regular-file check, or symlink check; `fs::write` follows symlinks and truncates arbitrary targets. Unlike the read path, it can create missing parents. | G medium (write guards) | Cap content, reject non-regular/symlink targets (or use `O_NOFOLLOW`/platform equivalents), and decide whether parent creation is intended. | Confirmed |
| FS-2 | Medium | File saves use `std::fs::write`; `File::create` truncates first. Disk-full/crash/process death mid-write can leave a partial or empty file. | D M2 | Temp file in the same directory + `sync_all` + atomic rename. | Confirmed |
| FS-3 | Medium | `csp: null` plus arbitrary read/write file commands means any script execution in the webview can read/write user files. `pilot:default` is statically granted while the plugin is debug-only. | D low (CSP); G medium (CSP/pilot) | Add a restrictive CSP and a backend-approved path scope; keep `pilot` out of release capabilities if possible. The trusted-renderer model makes arbitrary access intentional; hardening is defense-in-depth. | Confirmed |
| FS-4 | Low | `save_layout` stores any JSON value (string/array included), despite the object contract. | D low (save_layout) | Require `is_object()`; validate the minimal layout shape at load. | Confirmed |
| FS-5 | Low | Windows clipboard write leaks the allocated `HGLOBAL` when `GlobalLock` or `SetClipboardData` fails; both error paths return without freeing. | D low (clipboard); G low (clipboard) | Free the handle on failure (respecting `SetClipboardData` ownership on success). | Confirmed |
| FS-6 | Low | Paths are `.trim()`ed before use, so legitimate filenames with leading/trailing spaces are redirected or rejected; watcher and read/write all apply the same trim. | D low (path trim; watcher-key wording corrected) | Trim only to test emptiness; preserve the original path for I/O and watcher keys. | Confirmed |

## UI — React, wiring, accessibility

| ID | Sev | Finding | Sources | Fix direction | Confidence |
|---|---|---|---|---|---|
| UI-1 | Medium | `useFocusManager`'s `registerFocusable`/`unregisterFocusable` capture the first-render `model=null` via empty-dependency callbacks; `componentOrder` can remain stale, breaking focus next/previous. | G medium (focus manager) | Read the live model through a ref, or include it correctly and update order on registration. | Confirmed |
| UI-2 | Medium | `useSettings.applyPatch` has an echo race (older response overwrites newer optimistic state) and no rollback when persistence fails. | G medium (settings echo) | Sequence/revision-check echoes; roll back or re-read on failure. | Confirmed |
| UI-3 | Medium | `electronAPICompat` does not enforce never-reject: malformed channel payloads can throw, `live.set` happens before `invoke`, `existed:true` is not inspected by callers, and several callers await IPC uncaught. | G medium (compat) | Normalize rejections to `{success:false,error}` in the compat layer, validate payloads, clean up `live` on failure, and check `existed`. | Confirmed |
| UI-4 | Low | Settings and Command Palette unmount their focused input/button without `restoreLastFocus`; typing goes to `body`. | D low (focus) | Restore focus on close; add a focus trap for modal surfaces. | Confirmed |
| UI-5 | Low | App-level capture shortcuts fire while typing in the terminal find box; only top-bar text entry is excluded, so Ctrl+W/Ctrl+O in the find input close tabs/open files. | D low (find shortcuts) | Extend the text-entry guard to search inputs/other editor inputs. | Confirmed |
| UI-6 | Low | Accessibility gaps: Settings lacks `aria-modal`/focus trap; Command Palette lacks `aria-activedescendant`; the dirty dot is a bare `span`; context-menu items are not keyboard-navigable. | D low (a11y); G low (a11y) | Add roles/labels, roving focus/keyboard navigation, focus trap, and a text alternative for the dirty indicator. | Confirmed |
| UI-7 | Low | Palette shortcut hints are hardcoded and go stale after rebinding. | D low (palette hints) | Derive hints from `settings.shortcuts`. | Confirmed |
| UI-8 | Low | A cancelled dirty-tab close can leave a stale `closeFocusRef` that a later direct `deleteTab` consumes. | D low (closeFocusRef) | Clear the ref on cancellation and after consumption. | Static |

## QA — tests, CI, dependencies, cleanup

| ID | Sev | Finding | Sources | Fix direction | Confidence |
|---|---|---|---|---|---|
| QA-1 | Medium | The React component surface has no tests (vitest is node-only); every P1 in Terminal/Editor lifecycle currently sits in uncovered code. | G verdict/fix order | Add jsdom/`@testing-library/react` lifecycle tests for Terminal/Editor mount–unmount–resize and save. | Confirmed |
| QA-2 | Low | CI runs tests + `cargo check --all-targets` + builds on both OSes, but has no `clippy`, `fmt`, or audit gate. | G security assessment | Add `cargo clippy --all-targets -- -D warnings`, `cargo fmt --check`, and a dependency audit gate (with an accepted allowlist if needed). | Confirmed |
| QA-3 | Low | Production audit has 6 vulnerabilities (DOMPurify via monaco-editor; uuid via FortuneSheet), with no upstream fix; no `innerHTML`/`eval`/`dangerouslySetInnerHTML` sink in `src/`. Full audit adds dev-toolchain entries (vite/vitest). | G low (npm audit) | Track the production entries; keep the no-raw-HTML invariant; add a CI audit report. | Confirmed |
| QA-4 | Low | Dead code/unused exports: `removeAllListeners`, `getFileMtime`, `CHORD_ACTIONS`, several unused constants. | G low (dead code) | Remove or document backward-compatibility use. | Static |
| QA-5 | Low | `log::line` rotates without cross-thread serialization despite being called from PTY/activation/startup threads; the single-instance assumption does not make it single-threaded. | D low (log); G low (log) | Add a mutex or use a dedicated logger. | Confirmed |
| QA-6 | Info | Vendored `portable-pty` P1/P2 patches are present and correct. The vendored `do_kill` remains inverted, but its only caller swallows the result — documented in `PATCHES.md`; no action beyond keeping the note. | G low (do_kill); G verified | No change. | Confirmed |
| QA-7 | Info | Verified sound: Unix PTY wake/drain lifecycle, DataGate/ack-credit lock discipline, config `write_lock`→`dirty` ordering on success, history sanitisation/size cap, OSC 7 scanner, shell detection and `.local/bin`-first user PATH, `/proc` session reaper with starttime guard, single-instance-first plugin order, hidden-window shortcut gating, and pure `platform/*` logic. No XSS/injection sinks found. | G verified sound; D security assessment | No change. | Confirmed |

## Suggested remediation phases

1. **Data integrity:** ED-1, ED-2, ED-3, ED-4, ED-5, ED-6, LT-1, CF-1, FS-2.
2. **Crash/blocking:** WN-4, WN-6, PT-1, PT-2, PT-3, LT-2, LT-3, LT-4.
3. **Durability/recovery:** CF-2, CF-3, CF-5, FS-1, FS-3.
4. **Functional/UI:** remaining medium items, then low/hardening and accessibility.
5. **Coverage:** QA-1/QA-2 before accepting the next large refactor.

## What still needs runtime proof

- ED-3, ED-4, ED-5, ED-6, ED-7, ED-9, LT-2, PT-2, PT-4, PT-5, PT-6, WN-1, WN-2, WN-4, UI-8: static logic is strong but the race/rejection conditions should be covered by focused tests after the fixes.
- Live verification (HANDOFF already flags these as not yet live-checked): Ctrl+click file links, CLI forwarding/`ft`, Windows hooks, transparent-window behaviour, scrollbar fix.

## Summary

The two source reviews agree on the broad risk centres — config persistence, terminal lifecycle, ID allocation, CLI startup timing, spreadsheet/Monaco lifecycle, and security hardening. DeepSeek is the wider net; glimmer contains the sharper backend/React lifecycle catches. This consolidated list keeps every unique item, merges duplicates, corrects the factual errors, and adds two missed defects: the in-flight initial-read save (ED-6) and quoted-space file links (LT-7).
