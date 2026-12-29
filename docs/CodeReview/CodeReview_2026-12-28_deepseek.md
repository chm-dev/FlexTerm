# FlexTerm code review — 2026-12-28

**Reviewer:** DeepSeek Harness (deepseek-v4.1-flash)  
**Scope:** current working tree — Rust backend, React frontend, Tauri config/capabilities, and relevant installed dependency behavior.  
**Excluded:** git state and the existing contents of `docs/CodeReview`.  
**Method:** static review; build and test suite were not run. No source files were modified.

The most urgent themes are data-loss paths around application quit/editor Save, broken CLI forwarding, unsafe reuse of tab components when applying presets, and config recovery that can destroy its own backup.

## High severity

### 1. Quitting or replacing the layout discards unsaved file-backed editor changes

File-backed editors are not auto-saved; only Ctrl+S writes them (`src/App.jsx:2078-2082`). Dirty checks exist only for tab-close actions (`src/App.jsx:1396-1423`). There is no close-requested, before-unload, or application-quit handler. "Quit" goes through `window_control("close")` (`src/App.jsx:1854-1858` → `src-tauri/src/commands/window.rs:30-33`), after which Rust tears everything down and exits (`src-tauri/src/lib.rs:604-618`). Applying a preset is also unguarded: `applyLayoutJson` clears `dirtyRef` and replaces the model without confirmation (`src/App.jsx:506-512`, `src/App.jsx:1939-1944`).

**Impact:** edit a file, quit from the palette/tray/window manager, and the buffer is silently lost. Applying a preset discards it too. Pending 250 ms layout saves for in-memory editors/spreadsheets are also only flushed by `pagehide`/unmount, not awaited before the close path exits (`src/App.jsx:1960-1974`).

**Fix:** intercept close (`onCloseRequested`) and/or Rust close events, prompt for every dirty tab, and await pending layout saves before allowing exit. Run the same dirty guard before applying a preset.

### 2. Duplicate tab IDs when multiple opens or splits overlap

`openFilePathInEditor` awaits the file read before reading `editorCounter` (`src/App.jsx:822-870`). `addNewTerminal` and `addSplitTerminal` await the cwd before reading `terminalCounter` (`src/App.jsx:1507-1517`, `src/App.jsx:698-705`). The CLI loop reuses the same render closure for every request (`src/App.jsx:1589-1597`), so `flexterm a.txt b.txt`, two directories, or rapid Ctrl+click/split invocations reuse the same counter. flexlayout throws on duplicate IDs (`node_modules/flexlayout-react/lib/model/Model.js:416`).

**Impact:** the second add throws, aborts the remaining CLI request drain, and can leave the first tab's state overwritten. Rapid splits hit the same failure.

**Fix:** one synchronous ref-backed allocator per component type, used by every creation path and called before the first await. Wrap each CLI request in its own error boundary so one failure does not drop the rest.

### 3. Applying a layout preset reuses tab components and can write the old buffer into a new file

flexlayout renders tab content keyed by tab ID (`node_modules/flexlayout-react/lib/view/Layout.js:641`). `applyLayoutJson` swaps the model while previous components with those IDs are reused (`src/App.jsx:512`), but:

- A reused file-backed editor never re-reads the file because `loadedRef` is already true (`src/components/EditorComponent.jsx:270-313`).
- Its `filePath` change effect re-baselines to the current buffer and clears dirty (`src/components/EditorComponent.jsx:340-345`).
- A reused spreadsheet ignores the new `initialData` because it is snapshotted once (`src/components/SpreadsheetComponent.jsx:262-264`).

**Impact:** with a preset whose IDs overlap the current layout (normal for saved presets), an editor can show the old file's contents while bound to the new path; Ctrl+S then writes the old content over the new file. Spreadsheets persist the old workbook data.

**Fix:** key tab components by tab ID plus a layout generation/epoch incremented on every `applyLayoutJson`, so preset swaps remount them. Save As within the same layout must not increment that epoch.

### 4. Save As on a new in-memory editor reads the saved file back over the live buffer

A fresh in-memory editor mounts with `filePath` unset and `initialContent` undefined, so `loadedRef` is false (`src/components/EditorComponent.jsx:270`). Save As writes the buffer and then binds `filePath` (`src/App.jsx:928-937`). That triggers the initial-read effect, which re-reads the file and overwrites the live buffer (`src/components/EditorComponent.jsx:271-313`). Typing while the write/read is in flight is lost, and the resulting content change is applied as an undoable edit.

**Fix:** distinguish "has an initial file to read" from "became file-backed via Save As". Set `loadedRef` true for tabs that mounted in-memory and only run the read when the tab was restored/opened as file-backed already.

### 5. Ctrl+S marks edits made during the save as saved

`saveFile` writes `codeRef.current` at invocation (`src/components/EditorComponent.jsx:470-476`), awaits the write and watcher round-trip, then sets the baseline to the *current* `codeRef.current` and clears dirty (`src/components/EditorComponent.jsx:528-529`). If the user types while the save is in flight, those new edits are not in the file but become the clean baseline.

**Impact:** later tab close/quit sees no unsaved changes and silently loses the post-save edits.

**Fix:** snapshot `contentToSave` before the await; after success set the baseline to that snapshot and report dirty by comparing it with the current buffer.

### 6. A failed initial file read leaves an editable empty buffer whose save overwrites the file

On a read failure the editor logs to the console and mounts empty; `initialReadDone` still becomes true and the baseline stays null (`src/components/EditorComponent.jsx:276-305`). Ctrl+S is still active and writes the empty buffer (`src/components/EditorComponent.jsx:470-476`).

**Trigger:** restore a layout pointing to a deleted/unreadable file, a file over the 20 MiB cap, or non-UTF-8 content; then save. A 20 MiB+ file can be truncated to nothing.

**Fix:** surface the read failure in the tab/editor and disable saving until a successful read or explicit "overwrite/new file" action.

### 7. "Open from inside FlexTerm" is never classified correctly

Two independent bugs:

- `OpenRequest` uses `#[serde(rename_all = "camelCase")]` on the enum (`src-tauri/src/cli.rs:34-53`). In Serde, that renames variants, not struct-variant fields; fields without `rename_all_fields` remain `from_inside`. The renderer reads `request.fromInside` (`src/App.jsx:1593`), so it is always `undefined`.
- The single-instance callback runs in the **already-running first instance** and reads `FLEXTERM_BIN` there (`src-tauri/src/lib.rs:265-268`). The second process's environment—the one that knows whether the launch came from a FlexTerm shell—is never consulted.

**Impact:** `ft`/`flexterm` launches typed inside a FlexTerm terminal are always treated as outside launches, so next-tabset placement is dead. Even after fixing the field name, the env signal is wrong.

**Fix:** use `rename_all_fields = "camelCase"` (or explicit field renames), and pass the inside/outside marker as an explicit argument from the launching process (for example an internal flag set by the shell hooks) instead of reading the first instance's environment.

### 8. First-launch CLI requests are drained before the layout model exists

The mount effect calls `drain()` immediately (`src/App.jsx:1603-1616`), while settings/model loading waits for `settingsReady` and then loads the layout (`src/App.jsx:524-561`). `model` and `layoutRef.current` are still null at that point. File requests hit the optional `layoutRef.current?.addTabToActiveTabSet` no-op (`src/App.jsx:868`); terminal requests call `layoutRef.current.addTabToActiveTabSet` without an optional guard and throw (`src/App.jsx:1537`). The queue was already drained, so the request is gone.

**Impact:** first-launch `flexterm <file>`/`<dir>` can silently do nothing or throw; combined with finding #2, multiple requests fail outright.

**Fix:** queue requests until the model is ready (and settings loaded), then drain with per-request error handling.

### 9. Config backup can be overwritten by a corrupt config before the new write

`load_document` falls back to `config.json.bak` when `config.json` is unreadable/corrupt (`src-tauri/src/config.rs:516-523`). The load source is not carried into `Config`. On the first write, `backup_once` unconditionally copies the current `config.json` over `.bak` (`src-tauri/src/config.rs:531-544`). When `config.json` is the corrupt file that caused fallback, the good backup is replaced with garbage before the atomic write.

**Impact:** the exact R14 recovery case destroys the last good backup. If the new write fails, both files are corrupt.

**Fix:** track whether the loaded document came from `config.json` or the backup. Never overwrite a valid `.bak` with an unparseable `config.json`; mark the backup as done or skip it in that case.

### 10. Synchronous Tauri commands block the UI thread for unbounded/5-second waits

Tauri executes synchronous `#[tauri::command]` functions inline on the IPC/main thread unless marked `async`/async threadpool. These commands are synchronous:

- `read_text_file`/`write_text_file` do up to 20 MiB of filesystem I/O (`src-tauri/src/commands/files.rs:39-93`); a slow/network file freezes the app for as long as the I/O takes.
- `reveal_file_in_explorer`/`open_path_in_explorer` wait for a D-Bus call with a 5 s timeout (`src-tauri/src/commands/files.rs:698-704`, `src-tauri/src/commands/files.rs:409-454`).
- `read_clipboard_text`/`write_clipboard_text` wait up to 3 s (`src-tauri/src/commands/clipboard.rs:48-69`).

The comments say these waits never block the GTK/UI thread, but the worker only moves the operation; the command still blocks the caller waiting for the result.

**Impact:** hung file manager, clipboard owner, or slow file share freezes the whole window. Also `get_available_shells` can synchronously run `where.exe` several times on Windows.

**Fix:** make the blocking commands async/threadpool commands, or await the worker result without blocking the main thread. Keep only genuinely in-memory operations synchronous.

### 11. Linux activation touches GTK from worker threads

`window_xid` obtains a `gtk::ApplicationWindow` and then calls `gtk_window.window()`/downcasts the GDK window (`src-tauri/src/window/activate.rs:160-185`). Tauri documents `gtk_window()` as main-thread-only, and GTK is not thread-safe. The callers include the quake activation worker (`src-tauri/src/window/quake.rs:342-355`), the global-hotkey toggle path, and the single-instance callback. Tauri's getter dispatch may safely fetch the object, but the subsequent GDK/GTK calls still execute off the main thread.

**Impact:** timing-dependent crashes or lost activations on Linux when toggling the quake window or restoring via a second launch.

**Fix:** run the XID lookup/GTK access on the main thread and return just the `u32` XID to the worker; keep only the Xlib/`x11rb` work off-main.

## Medium severity

1. **Windows quake hide can persist the off-screen park rect as `bounds`.** The animation thread queues the final `set_position` and immediately clears `animating` (`src-tauri/src/window/quake.rs:433-461`). Tauri dispatches that move asynchronously to the main thread; when the resulting `Moved` event is processed, `animating` is already false and the run loop saves the park coordinates (`src-tauri/src/lib.rs:598-600`). On restart those off-screen bounds are rejected and the saved geometry is lost (`src-tauri/src/window/bounds.rs:128-129`). Clear `animating` only after the main thread has applied the final move/hide, or persist the target rect explicitly.

2. **File saves are not atomic.** `write_text_file` calls `std::fs::write` directly (`src-tauri/src/commands/files.rs:63-79`); `File::create` truncates first. Disk-full, crash, or process death mid-write leaves a partial/truncated file. Write to a temp file in the same directory, `sync_all`, then rename over the target.

3. **Terminal lifecycle races spawn an orphan PTY and can leave a retry loop running.** `attemptSpawn` never checks the `disposed` flag before calling `create_terminal` (`src/components/TerminalComponent.jsx:1007-1041`). If the tab unmounts while the scrollback read is pending, cleanup's `closeTerminal` runs first; when the read later resolves, a PTY spawns with no component or listener (`src/components/TerminalComponent.jsx:1078-1136`). Separately, `openTerminal` uses untracked 10 ms retry timers that can loop forever after unmount (`src/components/TerminalComponent.jsx:934-950`). Check disposal before/after the create await, close late spawns, and track/cancel all timers.

4. **Spreadsheet edits can be lost on tab close.** Workbook changes reach the parent only after a 50 ms timer (`src/components/SpreadsheetComponent.jsx:295-306`); unmount clears that timer without flushing (`src/components/SpreadsheetComponent.jsx:419-424`). If the tab is closed before it fires, `handleSpreadsheetDataChange` never updates App's state (`src/App.jsx:2122-2150`), so the layout save written on tab deletion contains stale data. Flush pending data on unmount/tab close.

5. **PTY reattach can duplicate an in-flight output slice.** `flush` pushes the slice into the replay buffer and only then locks `sinks` to send it (`src-tauri/src/pty/session.rs:1436-1443`). A concurrent `reattach` holds `sinks`, snapshots the replay buffer (now including that slice), sends it to the new page, and swaps sinks (`src-tauri/src/pty/session.rs:566-600`); the coalescer then sends the same slice to the new sinks. This can split/duplicate terminal output on page reload/HMR under load. Push the replay entry while already holding the sinks lock (matching reattach's `sinks → replay` order), or track what reattach already sent.

6. **Config write failures permanently drop the pending change.** Both `flush` and the writer thread clear `dirty` before writing and only `eprintln!` the error (`src-tauri/src/config.rs:395-407`, `src-tauri/src/config.rs:470-484`). A transient error (disk full, Windows sharing violation, antivirus) means the change is not retried and the final flush sees nothing dirty. Restore `dirty` on failure, retry/back off, and write the error to `app.log`.

7. **Saved window size is rescaled against the wrong monitor in mixed-DPI setups.** `resolve` selects the target monitor (usually the primary/current monitor at startup) and uses its scale factor to rescale any saved bounds (`src-tauri/src/window/bounds.rs:104-117`). Bounds saved on a 150% secondary monitor can be restored using 100% and come back visibly smaller/larger. Find the monitor containing the saved rect's centre and use that monitor's scale factor.

8. **`save_shells` bypasses the "at least one usable shell" invariant.** The guard is only in `save_settings` (`src-tauri/src/commands/settings.rs:53-65`); `save_shells` replaces the custom list unconditionally (`src-tauri/src/commands/shells.rs:54-68`). Disable all built-ins while a custom profile exists, then delete that profile: the app has zero usable shells and every new terminal fails with "No valid shell configuration found." Centralize and enforce the invariant in both commands.

9. **Windows `cmd` `ft` uses `flexterm` from PATH instead of `FLEXTERM_BIN`.** The cmd hook is `doskey ft=flexterm $*` (`src-tauri/src/shells.rs:295-296`), while PowerShell uses `$env:FLEXTERM_BIN` (`src-tauri/src/shells.rs:286`) and the spawn code sets that variable for exactly the "not on PATH" case (`src-tauri/src/pty/session.rs:918`). In an NSIS install whose directory is not on PATH, `ft` fails in cmd. Use `%FLEXTERM_BIN%` in the doskey definition.

10. **A syntactically invalid stored quake shortcut makes Windows startup permanently fatal.** `Settings::normalize` only repairs an empty shortcut (`src-tauri/src/settings.rs:184-186`). Any other unparseable accelerator makes `register` fail, and Windows treats every registration failure as fatal with a message blaming another app (`src-tauri/src/lib.rs:413-423`); the user cannot reach Settings to fix it. Validate/parse-repair the shortcut in `normalize`, and distinguish parse errors from OS conflicts. Related: on Linux a failed startup registration still leaves `registered_shortcut` set, so re-saving the same shortcut returns success without retrying (`src-tauri/src/commands/settings.rs:91-94`).

11. **Editor resize listener leaks on every mounted editor.** `handleEditorDidMount` adds a window `resize` listener and returns a cleanup (`src/components/EditorComponent.jsx:674-679`), but `@monaco-editor/react` ignores the return value of `onMount`. Closed editors keep their listener and get `layout()` called on every resize, including spreadsheet-triggered synthetic resizes. Move that listener/cleanup into a `useEffect`. The separate resize effect's 100 ms timer is also not cleared on unmount.

12. **Scrollback handshake can skip output that was sent but not yet parsed.** History is stamped with `Date.now()` after capturing the xterm buffer (`src/components/TerminalComponent.jsx:107`); the backend timestamps replay chunks when it sends them. If the 5 s/visibility flush captures while a chunk is still queued in xterm, the chunk is absent from the history yet has a timestamp ≤ `savedAt`, so `newer_than` skips it on reattach (`src-tauri/src/pty/session.rs:129-131`). Use an acknowledgement/sequence watermark for the capture rather than wall-clock time.

## Low severity and hardening

- **Settings/Command Palette close drops keyboard focus.** Settings and palette unmount their focused input/button without calling `restoreLastFocus`; typing then goes to `body`. Settings also has `role="dialog"` but no `aria-modal` or focus trap (`src/components/SettingsModal.jsx:486-492`, `src/App.jsx:2204-2221`).
- **Custom shells Add/Save can throw before the list loads.** `profiles` starts as `null` and Add is not disabled; `profiles.map`/spread throws if clicked before `getCustomShells` resolves, and the load has no catch (`src/components/SettingsModal.jsx:331-356`).
- **Global shortcuts fire while typing in the terminal find box.** The app-level capture handler only excludes top-bar text entry; Ctrl+W/Ctrl+O in the find input close tabs/open files (`src/App.jsx:964-1067`).
- **`xdg-open` children are never reaped.** `spawn_xdg_open` drops the `Child` (`src-tauri/src/commands/files.rs:709-714`), leaving zombie processes until the app exits.
- **Windows clipboard write leaks `HGLOBAL` on failure.** `GlobalLock` failure and `SetClipboardData` failure return without freeing the allocated block (`src-tauri/src/commands/clipboard.rs:131-140`).
- **Paths are `.trim()`ed before use.** Legitimate filenames with leading/trailing spaces are silently redirected to a different path, and watcher keys are altered (`src-tauri/src/commands/files.rs:41`, `src-tauri/src/commands/files.rs:64`). Trim only to test emptiness.
- **`save_layout` accepts any JSON value.** The IPC contract says layout is an object, but the command stores strings/arrays too (`src-tauri/src/commands/layout.rs:20-24`); validate `is_object()`.
- **Security hardening:** `csp: null` (`src-tauri/tauri.conf.json:12-15`) plus arbitrary `read_text_file`/`write_text_file` paths means any script execution in the webview could read/write any user file. I found no current XSS sink, so this is defense-in-depth, but a real CSP and/or backend-approved path scope would be worthwhile.
- **Small UI defects:** terminal resize is sent twice per change (`src/components/TerminalComponent.jsx:843-855` and `src/App.jsx:1222`); Reset to defaults omits `editorMinimap` (`src/components/SettingsModal.jsx:571-584`); the F23 shortcut migration runs on every normalize/read, so the old bindings cannot be deliberately set back (`src-tauri/src/settings.rs:216-231`); palette shortcut hints are hardcoded and go stale after rebinding.
- **Other robustness:** `log::line`'s rotation has no cross-thread serialization despite being called from PTY/activation/startup threads; a quake animation thread-spawn failure leaves `animating` true and the window parked; a cancelled tab-close can leave a stale `closeFocusRef` that a later direct `deleteTab` consumes.

## Suggested fix order

1. Quit/preset dirty-buffer guard + await pending layout saves.
2. CLI conversion (`from_inside`), first-launch drain timing, and ID allocator.
3. Preset component remounting (stale editor/spreadsheet content).
4. Editor Save/Save-As/initial-read safety and non-atomic file writes.
5. Config backup/write-failure handling and `save_layout` validation.
6. Move blocking commands off the main thread; fix Linux activation threading.
7. Medium items (quake geometry, PTY reattach, terminal lifecycle, DPI, shell guard/invalid shortcut).
