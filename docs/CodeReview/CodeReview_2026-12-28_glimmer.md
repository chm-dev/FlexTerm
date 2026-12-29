# FlexTerm — Whole-Project Code Review

**Date:** 2026-12-28 (Europe/Warsaw)
**Reviewer:** glimmer
**Method:** static, read-only review of the current working tree (git state ignored). Covered `src/` (85 files), `src-tauri/src/` (~39k LOC total excl. `build/`, `node_modules/`, `experiments/`, vendored `portable-pty` except its patches), configs, CI, and capabilities. No builds/tests were run in this review — the `467 passed / 178 passed` figures in [HANDOFF.md](../../HANDOFF.md) are therefore *unverified here*, not findings.

**Overall verdict:** unusually well-documented and heavily unit-tested pure logic (layout/focus helpers, PTY gate, config writer, shell detection). The IPC `{success,…}`/never-reject contract is honored backend-side and mostly honored frontend-side. The risk concentrates in (a) two backend lifecycle/persistence races and (b) the React component surface, which has **zero tests** (vitest is node-only) and contains several confirmed P1 bugs.

---

## High severity

1. **Fast-exiting shell leaves a permanently dead `Ready` terminal.** The waiter removes the manager slot only if it is already `Ready` ([session.rs:1356-1370](../../src-tauri/src/pty/session.rs:1356), [manager.rs:151-164](../../src-tauri/src/pty/manager.rs:151)), while `install` inserts unconditionally ([manager.rs:111-147](../../src-tauri/src/pty/manager.rs:111)). A shell exiting during thread setup (e.g. `bash -c 'exit 0'`) is installed after the waiter's removal no-op; the coalescer's disconnect path never removes it either. Next `create_terminal` for that id returns `existed:true` and reattaches a dead coalescer. Fix: re-check/remove after install, or remove by generation on coalescer disconnect.
2. **Corrupt `config.json` recovery destroys the good `.bak`.** Load falls back to `config.json.bak` when the main file is corrupt ([config.rs:516-524](../../src-tauri/src/config.rs:516)), but the next write calls `backup_once` first, copying the *corrupt* main file over the good backup ([config.rs:531-543](../../src-tauri/src/config.rs:531)). Fix: only back up a parseable main file, or skip backup when loaded from `.bak`.
3. **Terminal's first PTY resize is never sent.** `handleResize` updates `lastDimensions` *before* the `isReadyRef` check ([TerminalComponent.jsx:834-846](../../src/components/TerminalComponent.jsx:834)); the pre-spawn call records the dims and skips IPC, and the post-spawn call then early-returns on "unchanged". Backend stays at 80×30 until a real resize. Fix: only record dims after the IPC is actually sent.
4. **Editor Save wedges external-change detection on IPC rejection.** `saveFile` sets `watchRef.saving=true` and awaits `writeTextFile`/`watchFileMtime` with no `try/finally` ([EditorComponent.jsx:470-509](../../src/components/EditorComponent.jsx:470)); `electronAPICompat` returns bare `invoke()`, so a transport rejection leaves `saving` true forever and every later mtime event is stashed permanently. Fix: `finally`-reset + replay stash (the `success:false` path already does this correctly).
5. **Unmounted terminal retries can orphan a PTY.** `openTerminal` retries via untracked `setTimeout` with no disposed check ([TerminalComponent.jsx:934-952](../../src/components/TerminalComponent.jsx:934)); cleanup calls `closeTerminal` synchronously, but a `createTerminal` resolving afterwards spawns a backend PTY with no owner. Fix: track timers, guard `openTerminal`/`attemptSpawn` on disposed.
6. **Layout load error falls through to default layout.** On `success:false`, `loadLayout` only logs, then sets the default model ([App.jsx:536-555](../../src/App.jsx:536)) — which the model-change handler then saves, overwriting the stored layout on a transient error. Fix: return early on error; default only when `success && !layoutJson`.

## Medium

### Backend

- Electron migration overwrites an existing readable `config.json`'s `layout`/`shells` whenever `migratedFrom` is absent ([config.rs:188-200](../../src-tauri/src/config.rs:188), unconditional `doc.insert` at [config.rs:664-672](../../src-tauri/src/config.rs:664)). The code comment acknowledges this, but it contradicts AGENTS.md's "never overwrites an existing new config" — decide which is intended.
- `flush()`/writer clear `dirty` *before* writing; on `write_atomic` error only `eprintln!` — the change is permanently lost ([config.rs:396-407](../../src-tauri/src/config.rs:396), [config.rs:470-484](../../src-tauri/src/config.rs:470)). Re-dirty on error.
- Quake slide thread-spawn failure strands the window: `animating=true` and the window is parked off-screen, but `let _ = …spawn(...)` ignores failure ([quake.rs:397-418](../../src-tauri/src/window/quake.rs:397)); bounds saving is then suppressed for the process lifetime. Handle the `Result`.
- `write_text_file` has no size cap, regular-file, or symlink check — `fs::write` follows symlinks/truncates arbitrary targets ([files.rs:63-80](../../src-tauri/src/commands/files.rs:63)), unlike the guarded read. Cap content, reject symlink targets.
- Settings read-modify-write is unlocked ([settings.rs:36-69](../../src-tauri/src/commands/settings.rs:36)); `set_quake_shortcut` holds `registered_shortcut` only for read/write, not across register/unregister ([settings.rs:91-121](../../src-tauri/src/commands/settings.rs:91)). Concurrent calls lose patches / leave both bindings live.
- Spawn error paths after `spawn_command` (`try_clone_reader`, `fcntl`, thread spawns) return without `kill()` ([session.rs:966-1009](../../src-tauri/src/pty/session.rs:966)) — relies on master-drop SIGHUP; vendored `portable-pty` has no `Child` `Drop`. Take `clone_killer()` immediately and kill on every post-spawn error. *(Hypothesis: impact unproven on Windows.)*
- `CSP: null` in [tauri.conf.json:13-15](../../src-tauri/tauri.conf.json:13) and `pilot:default` statically granted in [capabilities/default.json:14](../../src-tauri/capabilities/default.json:14) while the plugin is debug-only ([lib.rs:576-577](../../src-tauri/src/lib.rs:576)) — harmless in release, but a restrictive CSP is cheap hardening since any XSS would gain full IPC (arbitrary file/shell access).
- Config-writer / mtime-watcher spawn failures are silently permanent (`let _ = spawn`, started flag set before spawn); `write_atomic` has no `fsync`; `live_cwds` holds the registry lock during PEB/`/proc` I/O.

### Frontend

- `useFocusManager`'s `register/unregister` capture the first-render `model=null` via empty-dep `useCallback` ([useFocusManager.js:171-245](../../src/hooks/useFocusManager.js:171)) — `componentOrder` goes stale, breaking `focusNext/Previous`.
- `useSettings.applyPatch` has an echo race (older echo overwrites newer optimistic state) and no rollback on failure ([useSettings.jsx:50-65](../../src/hooks/useSettings.jsx:50)).
- CLI drain runs on mount before the model exists; `addNewTerminal` calls `layoutRef.current.addTabToActiveTabSet` unguarded ([App.jsx:1537](../../src/App.jsx:1537)) and the drain loop has no per-request `try/catch` — one throw aborts the rest.
- Counter races mint duplicate tab ids: `addSplitTerminal`, `addNewTerminal`, `openFilePathInEditor`, etc. read `counter+1` from render closure after awaits ([App.jsx:701-705](../../src/App.jsx:701)); a ref-based allocator already exists for editors but isn't used elsewhere.
- Spreadsheet drops edits within the 50 ms debounce on unmount (timer cleared, `persistWorkbookData()` never flushed) and `initialDataRef` never re-syncs ([SpreadsheetComponent.jsx:262-264, 295-306](../../src/components/SpreadsheetComponent.jsx:262)).
- Monaco `onMount` resize listener leaks — `@monaco-editor/react` discards the returned cleanup ([EditorComponent.jsx:674-679](../../src/components/EditorComponent.jsx:674)); a separate effect already does this correctly.
- `electronAPICompat` does not enforce never-reject: `splitDataPayload` can throw on malformed payloads (chunk lost, ack-credit leaks), `live.set` precedes `invoke` with no failure cleanup, and `existed:true` is never inspected by callers. Several callers await IPC uncaught (contract says backend never rejects, but the compat layer doesn't guarantee it).
- Double resize IPC: `TerminalComponent` sends `resizeTerminal` itself *and* via `onResize` → App sends it again.
- Legacy scrollback migration deletes the `localStorage` entry before the backend save succeeds ([TerminalComponent.jsx:151-165](../../src/components/TerminalComponent.jsx:151)).

## Low / hypotheses (confirmed gaps, unproven impact)

- `bounds.rs:81-86` i32 overflow on extreme hand-edited bounds; Windows clipboard `GlobalAlloc` leak on lock/set failure; CLI `flexterm some-dir:42` re-resolves the unstripped path and errors instead of opening a terminal ([cli.rs:199-211](../../src-tauri/src/cli.rs:199)); `--shell` retro-apply only patches `None` targets; empty previous-Tauri `{}` doc sets the marker and blocks Electron migration; `log.rs` rotation is unlocked despite the single-instance assumption; disabled-built-in bypassable via a hand-edited custom profile reusing its id; `shells::available()` is a process-lifetime `OnceLock` (stale after mid-session shell install).
- Accessibility: `SettingsModal` has no `aria-modal`/focus trap, `CommandPalette` options lack `aria-activedescendant`, dirty dot is a bare `span`, context-menu items aren't keyboard-navigable. Minor dead code: `removeAllListeners`, `getFileMtime`, `CHORD_ACTIONS`, several unused constants.
- `npm audit`: 6 vulns (1 high — DOMPurify via `monaco-editor`; moderate `uuid` via FortuneSheet), no fix available upstream; both are transitive, and no `innerHTML`/`eval`/`dangerouslySetInnerHTML` exists in `src/` to exploit DOMPurify through.
- Vendored `do_kill` ([vendor/portable-pty/src/win/mod.rs:41-48](../../src-tauri/vendor/portable-pty/src/win/mod.rs:41)) is still inverted, but its only caller swallows the result — exactly as [PATCHES.md](../../PATCHES.md) documents. P1/P2 themselves verified present.

## Security assessment

No XSS/injection findings: React-escaped rendering, no raw-HTML sinks, `WebLinksAddon` is http/https-only and Ctrl/Cmd-gated, OSC 8 only routes `file:` URIs to the editor (Ctrl+click required). Residual risk is by design: the trusted local renderer can read/write arbitrary files and spawn user-defined shells — acceptable for a terminal, but it makes the missing CSP and the `write_text_file` symlink gap worth closing. CI runs tests + `cargo check --all-targets` + builds on both OSes but has no `clippy`/`fmt`/audit gate.

## Verified sound

P1/P2 vendor patches; Unix PTY wake/drain lifecycle (bounded 75 ms/256 KiB, exit-code-before-wake) and DataGate/ack-credit lock discipline; config `write_lock`-before-`dirty` ordering (durability holds on the success path); history sanitisation/size cap; OSC 7 scanner; shell detection and `.local/bin`-first user PATH; `/proc` session reaper with starttime guard; single-instance-first plugin order and hidden-window shortcut gating; `platform/*` pure logic (fileDrag, scrollback, closeFocus, etc.) is well-tested.

## Suggested fix order

1. Dead-Ready PTY slot + `.bak` overwrite (data/lifecycle, small fixes).
2. First-resize, orphan-PTY-on-unmount, `saveFile` wedge, `loadLayout` overwrite (user-visible, all in the untested component surface).
3. Compat-layer never-reject wrapper + `write_text_file` guards + Electron-migration gating decision.
4. Then: add jsdom/`@testing-library/react` lifecycle tests for Terminal/Editor mount-unmount-resize and save — every P1 above sits in code that currently has zero coverage.
