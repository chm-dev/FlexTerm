# CR 59 §1.10 — Ctrl+S silently clobbers an externally-changed file (Linux)

Status: **FAIL** (partial: detection / no auto-reload pass; save guard fails),
reproduced on `fix/cr-59-remediation`, debug build (`npm run dev`,
isolated `XDG_CONFIG_HOME=/tmp/cr59-1-10/config`, app PID 154909),
2026-12-29. Tester: test-1-10 subagent. No source changes made.

## Expected (§1.10)

Edit a file (dirty), then make an external change to the same file while
dirty: an external-change notice must appear, and there must be **no
auto-overwrite of either copy** — the live buffer must not be reloaded
over, and the on-disk external change must not be overwritten without
acknowledgement.

## Observed

### Setup

Initial disk content (`/tmp/cr59-1.10.txt`, 26 bytes):

```
ORIGINAL-CONTENT
line two
```

sha256 `1b9946ab053c397edddac144fc9903e4aad989d4f5cd656021719b1d474a2ff9`.

File opened in the editor via CLI forward to the running instance
(`src-tauri/target/debug/flexterm /tmp/cr59-1.10.txt`, exit 0, still a
single `flexterm` process). Live buffer showed the original content.

### Local edit (dirty)

Typed `LOCAL-EDIT` at end of buffer (`xdotool windowfocus` +
`xdotool type --delay 30`). Evidence:

- Dirty indicator count = 1: `editor-tab-dirty-dot` `●`,
  title `Unsaved changes — closing will discard them`.
- Live buffer (snapshot `Editor content` value):
  `ORIGINAL-CONTENT\nline two\nLOCAL-EDIT`
- Disk unchanged: still 26 bytes, sha256 `1b9946ab…` above.

### External change while dirty

From the test shell only (not via the app):

```sh
printf 'EXTERNAL-CHANGE\n' >> /tmp/cr59-1.10.txt
```

Disk became 42 bytes, sha256
`9afc8b98b474ee26b2a2c33e1ca182929000269986b44a43664cd6e55bf79ee9`:

```
ORIGINAL-CONTENT
line two
EXTERNAL-CHANGE
```

Polled at +3 s and +6 s (stable):

- **Notice: only an amber star.** One `editor-tab-ext-star` `★` with
  title `Changed on disk — the buffer may be stale`, alongside the dirty
  `●` (tab rendered `●★cr59-1.10.txt`). No banner, no toast, no dialog:
  DOM probe found no `[role=dialog]` and no toast with text, and
  `document.body.innerText` contained neither `EXTERNAL-CHANGE` nor
  `changed on disk` (the notice exists only as a hover `title`).
- **Live buffer preserved (pass):** still
  `ORIGINAL-CONTENT\nline two\nLOCAL-EDIT` — no auto-reload, no
  `EXTERNAL-CHANGE` in the buffer.
- **Disk preserved (pass, until Ctrl+S):** still exactly the external
  version, sha256 `9afc8b98…`, local edit not written over it.

Screenshot: `/tmp/cr59-1-10-external-notice.png`.

### Ctrl+S — silent clobber

Focused the editor (`tauri-pilot click`, `xdotool windowfocus`) and
pressed `xdotool key ctrl+s`. No confirmation dialog appeared (none
present in the DOM afterwards either; `tauri-pilot logs --level error`
empty). Within 2 s:

- Disk was overwritten with the local buffer only (36 bytes):

  ```
  ORIGINAL-CONTENT
  line two
  LOCAL-EDIT
  ```

  `EXTERNAL-CHANGE` is gone (`grep -c EXTERNAL-CHANGE` = 0; `od -c`
  shows no trailing newline after `LOCAL-EDIT`).
- Both indicators cleared (`editor-tab-dirty-dot` and
  `editor-tab-ext-star` count = 0): the external-change flag was
  silently re-baselined away by the save.

The user was never asked to acknowledge the external change, and the
external change was destroyed without any warning beyond the hover-only
star.

## Suspected root cause

`src/components/EditorComponent.jsx`: `saveFile()` (line 358) writes
`codeRef.current` via `writeTextFile` and then re-baselines the mtime
(`watchFileMtime`) and clears the external-change flag, with no check
of the external-change state. The external-change flag lives only in
`App.jsx` (`externalChangeRef` / `handleExternalChange`, line 183) and
is rendered solely as the `★` tab indicator (line 1152–1158) — it is
never consulted on the save path (`handleSave` → `saveFile`, line 579).
The close path does consult it (`confirmEditorTabClose`), which is why
closing warns but saving does not.

## Notes

- Detection itself works: the push-based mtime watch flags the change
  within ~3 s while dirty, and neither copy is auto-overwritten before
  an explicit save. The failure is confined to the save path.
- Whether the ★-only notice is sufficient as a "notice" is a judgement
  call; the unambiguous failure is Ctrl+S clobbering the external
  change with no confirmation.
