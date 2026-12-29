# CR #59 §1.8 finding: Save As after a failed initial read writes an empty file

Found live during the §1.8 regression test (debug build, Linux, non-root,
isolated `XDG_CONFIG_HOME`). The read-only handling itself works; this is a
separate defect in what Save As persists.

## Repro

1. Create a readable file, open it in FlexTerm (tab is persisted to the
   layout with its `filePath`).
2. Quit, `chmod 000` the file, relaunch. The restored tab shows
   `Could not load this file. Read-only — use Save As to write a copy.`
   with an empty buffer (expected — content was never loaded).
3. File actions → **Save As** → pick a writable path.

## Observed

- The new file is created **0 bytes**. The banner promises "write a copy",
  but the copy contains none of the file's content — the buffer is the
  empty `GENERIC_EDITOR_INITIAL_CONTENT` placeholder, not the file.
- The tab then rebinds to the new file, the banner clears, editing and
  Ctrl+S work on the new (empty) file. The original file is untouched.
- The user has no indication the "copy" is empty until they inspect it;
  the natural reading of the banner is that the file's contents were
  preserved.

## Suspected root cause

`src/components/EditorComponent.jsx`: on initial-read failure the effect
sets `initialReadFailed`/`initialReadDone` but leaves `code` at its
initial state (`GENERIC_EDITOR_INITIAL_CONTENT`, `''` in
`src/platform/editorDefaults.js`). Save As then writes `codeRef.current`
verbatim (via `saveAsInEditor` in `src/App.jsx`). There is no guard
against saving a never-loaded buffer, and the banner wording implies a
content copy.

Possible directions (not implemented — test-only pass): keep the
failed-read buffer explicitly unloaded and block/confirm Save As until a
read succeeds, or change the banner to say the file could not be loaded
and Save As starts an empty file, or re-attempt the read at Save As time
and only fall back to an empty buffer with a warning.

## Related observation (not a separate defect)

Fresh opens (CLI forwarding / Open dialog) take a different failure path:
`openFilePathInEditor` in `src/App.jsx` pre-reads and shows a toast
(`cannot read … Permission denied`) without creating a tab, so the
read-only editor / Save As recovery is only reachable via layout restore.
Both paths leave the file untouched; the behaviour is just inconsistent.

## Evidence

- Original `/tmp/cr59-1.8.txt` (72 bytes, mode 000 during test):
  sha256 `51ca4857753c92b960a39435eb5f78bd32d2b6d8320f75883c96e890bc096e53`,
  mtime `2026-12-29 13:30:32.720633013 +0100`, inode 4927 — identical
  before/after all Ctrl+S and Save As attempts (final hash re-verified
  after `chmod 644`).
- Save As produced `/tmp/cr59-1.8-saved.txt.txt` (GTK chooser appended
  `.txt`), size 0, `od -c` empty; tab rebound to it and banner cleared.
- After Save As, typing `SAVED-EDIT-OK` rendered and Ctrl+S wrote those
  13 bytes to the new file only.
