# CR59 §6.6 — UI Save As via GTK dialog trims leading/trailing spaces (backend is clean)

Tested on branch `fix/cr-59-remediation`, debug build (`npm run dev`,
isolated `XDG_CONFIG_HOME=/tmp/cr59-6-6/config`), 2026-12-29.
Test-only session; no source changes.

## Result

| Layer | Verdict | Evidence |
|---|---|---|
| Backend `write_text_file` (IPC) | **PASS** | Spaced path written verbatim (see below). |
| UI Save As → native dialog | **FAIL** | Typed spaced path saved under the fully-trimmed name. |

§6.6 ("Saved under the exact spaced name (no trim)") therefore passes at
the IPC layer and fails through the UI path a user actually takes.

## Evidence

### IPC probe (decisive, PASS)

```
$ tauri-pilot ipc write_text_file --args '{"path":"/tmp/ cr59-6.6-spaced.txt ","content":"SPACED-CONTENT"}' --json
{ "success": true }

$ ls -lb /tmp/ | grep cr59-6.6
-rw-rw-r-- 1 chm chm 14 Dec 29 15:21 \ cr59-6.6-spaced.txt\

$ cat "/tmp/ cr59-6.6-spaced.txt "
SPACED-CONTENT
```

Exact spaced name present; no trimmed variant (`/tmp/cr59-6.6-spaced.txt`
absent). Static check agrees: `write_text_file_impl`
(`src-tauri/src/commands/files.rs:57`) uses `path.trim().is_empty()` only
as an emptiness guard and passes `Path::new(&path)` verbatim into
`write_atomic`; a unit test (`write_guards_cap_dir_and_spaced_names`)
already covers `" spaced name.txt "`.

### UI Save As (FAIL)

1. New in-memory editor (launch panel → Add Editor), typed
   `UI-SPACED-CONTENT-66`.
2. File actions → Save As. GTK "Save file" dialog opened.
3. Clicked the Name field, Ctrl+L, typed `/tmp/ cr59-6.6-ui.txt `
   (leading space after `/tmp/`, trailing space). A zoomed screenshot of
   the Name field before saving shows the leading space present in the
   entry: ``/tmp/ cr59-6.6-ui.txt|``.
4. Clicked Save. Result:

```
$ ls -lb /tmp/ | grep cr59-6.6-ui
-rw-rw-r-- 1 chm chm 20 Dec 29 15:24 cr59-6.6-ui.txt

$ cat /tmp/cr59-6.6-ui.txt
UI-SPACED-CONTENT-66
```

The editor tab bound to `/tmp/cr59-6.6-ui.txt` (helpText). Neither
`/tmp/ cr59-6.6-ui.txt ` nor any leading/trailing-space variant exists.
The content is correct — only the name was trimmed.

## Suspected root cause

The trim is in the native-dialog layer, not FlexTerm code:

- `src/App.jsx` `saveAsInEditor` passes the dialog's returned path
  verbatim to `window.electronAPI.writeTextFile(path, content)` — no
  trim anywhere in the UI handler.
- The backend writes the path verbatim (proven by the IPC probe).

So the GTK file chooser (via `tauri-plugin-dialog` / its `rfd` Linux
backend) strips leading/trailing whitespace from the typed entry when
resolving the save target. The leading space was visibly present in the
entry at submit time, so the loss happens between the entry and the
returned path. (Trailing-space loss cannot be fully attributed: the
entry screenshot shows the cursor immediately after `.txt`, but the
resulting file has neither space, consistent with the same trim.)

## Impact / notes

- Only affects filenames typed into the native Save As dialog. Files
  opened from disk with spaced names, and any path reaching
  `write_text_file` directly, are preserved exactly.
- On Windows the dialog backend differs (native Win32 save dialog via
  `rfd`); whether it also trims is unverified here — worth a check in
  the Windows live round.
- No fix attempted (test-only). Possible directions if this is to be
  fixed: accept the platform dialog behaviour as out of scope, or route
  Save As through a custom path-entry UI that preserves the raw string.
