# CR 59 §1.1 — WM close bypasses the dirty-editor guard (Linux)

Status: **FAIL**, reproduced 2/2 on `fix/cr-59-remediation`, debug build
(`npm run dev`, isolated `XDG_CONFIG_HOME=/tmp/cr59-1-1/config`), 2026-12-29.
Tester: test-1-1 subagent. No source changes made.

## Expected (§1.1)

Open `/tmp/cr59-1.1.txt`, make the editor dirty (dirty dot shown), close the
window via WM close. A prompt naming the dirty tab must appear; the window
stays open on Cancel; Save writes the file and closes; Discard closes
without writing.

## Observed

### WM close (`xdotool windowclose` on the 2560×720 main window, by PID)

Attempt 1 and attempt 2 both: the app process exited within ~1 s, no prompt
ever appeared (polled `tauri-pilot ping` every 1 s for 6 s on attempt 2;
`pgrep -a flexterm` empty), and the file on disk was unchanged
(`initial line`). The dirty dot was verified present immediately before each
close (`editor-tab-dirty-dot` count = 1, tab `●cr59-1.1.txt`).

Dev log tail on both attempts:

```
(flexterm:<pid>): Gdk-WARNING **: GdkWindow 0x5a0000d unexpectedly destroyed
(flexterm:<pid>): GLib-GObject-CRITICAL **: invalid (NULL) pointer instance
...
The program 'flexterm' received an X Window System error.
The error was 'RenderBadPicture (invalid Picture parameter)'.
```

No `WARN: app-close-requested emit failed` line in `app.log` (the
`CloseRequested` handler either never ran or `prevent_close()` did not hold).

### Diagnostic: same guard via `window_control("close")` (IPC)

The guard logic itself works when the close goes through `window.close()`:

- Dirty editor + `tauri-pilot ipc window_control --args '{"action":"close"}'`
  → window stays open, app stays alive, a native dialog window
  ("Unsaved changes", 656×247) appears.
- Dialog text (screenshot taken, transcribed verbatim):

  > **Unsaved changes**
  > `"cr59-1.1.txt" has unsaved changes.`
  > `Closing the tab discards them permanently; the file on disk is not modified. Close anyway?`
  >
  > Buttons: **Close tab** | **Keep open**

- Escape (= Keep open): window stays open, dirty dot still present, live
  editor lines byte-identical to before the close.
- Return (= Close tab, the default): app closes, file on disk unchanged
  (`initial line`) — discard works on this path.

## Findings

1. **WM close bypasses the guard entirely.** `xdotool windowclose` sends
   `WM_DELETE_WINDOW`, the same protocol message as the title-bar X. The
   window is destroyed and the process exits without the
   `app-close-requested` prompt. This is the data-loss case §1.1 guards
   against: a dirty editor is silently discarded. (Mouse clicks on the
   native dialog buttons did not register via xdotool; Escape/Return did —
   that is a test-harness quirk, not an app defect.)
2. **No Save choice exists in the prompt.** The intercepted prompt is
   binary (`Close tab` / `Keep open`) — see
   `src/App.jsx:confirmEditorTabClose` and `confirmDiscardDirtyTabs`, both
   funnelled through it. There is no Save button, so the plan's Save
   sub-case cannot be satisfied even when the prompt does appear. Whether
   this is an unimplemented requirement or an outdated plan expectation
   needs a decision; it is recorded here, not fixed.

## Suspected root cause

The Rust `RunEvent::WindowEvent::CloseRequested` handler in
`src-tauri/src/lib.rs` (`api.prevent_close()` + emit `app-close-requested`)
protects `window.close()` calls, but on WebKitGTK/X11 the
`WM_DELETE_WINDOW` path destroys the `GdkWindow` before (or despite)
`prevent_close()` taking effect — consistent with the
`GdkWindow ... unexpectedly destroyed` warning. Likely a wry/WebKitGTK
ordering issue: the GTK `delete-event` default handler runs the destroy
before Tauri's run-loop callback can veto it, or `prevent_close` is
applied after the window is already gone. Needs investigation in the
wry/WebKitGTK layer (e.g. intercepting at the GTK level, or a
`delete-event` veto via a plugin/custom window handling), not in
`confirmEditorTabClose` — that path is proven working.

## Evidence preserved

- Live editor lines before each close and dialog screenshot were captured
  during the run; the dialog text above is transcribed from the screenshot.
- `/tmp/cr59-1.1.txt` left on disk with its original content
  (`initial line`), per the test procedure.
- Dev logs `/tmp/cr59-1-1-dev*.log` and the isolated config under
  `/tmp/cr59-1-1/` were removed at cleanup; `pgrep -a flexterm` verified
  empty after cleanup.
