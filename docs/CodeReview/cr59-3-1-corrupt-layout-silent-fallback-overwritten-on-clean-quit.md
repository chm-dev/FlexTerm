# §3.1 — Corrupt stored layout: silent fallback, overwritten on clean quit

**Verdict: FAIL** (regression test §3.1, `docs/cr59-regression-test-plan.md`).
Tested 2026-12-29 on branch `fix/cr-59-remediation`, debug build via
`npm run dev` + tauri-pilot 0.8.2, isolated
`XDG_CONFIG_HOME=/tmp/cr59-3-1/config` only. Live
`~/.config/com.flexterm.app/config.json` verified untouched
(sha256 `3a158df8…` before and after).

## What passes

- In-memory fallback is correct and stable while running: a stored
  3-tabset layout (25/25/50) was replaced in the UI by the default
  2-tabset layout (Terminal + Editor, 50/50) on both corrupt relaunches.
- While the app is running, the stored garbage is **not** overwritten:
  on-disk `layout` stayed `"GARBAGE-NOT-JSON"` for the whole session
  (only the config writer's trailing-newline normalisation changed the
  file hash).

## What fails

### 1. Load failure is not surfaced at all

Corrupting the stored `layout` to a JSON string made `load_layout`
return `{success: true}` with **no** `layoutJson` and **no** `error`,
and the renderer treated it exactly like a fresh install:

- `tauri-pilot snapshot -i`: default Terminal/Editor UI only — no
  `layout-load-error` alert banner, no toast.
- `tauri-pilot logs --level error` / `--level warn`: **no logs
  captured**. The only console line was
  `log Using default layout (src/App.jsx:376)` — indistinguishable from
  a first run.
- Isolated `app.log`: only `config: loaded from config.json`; no
  layout-failure entry.
- `tauri-pilot ipc load_layout --json` → `{ "success": true }`.

### 2. A clean quit overwrites the corrupted value with the default

Quit via the clean path (`tauri-pilot ipc window_control --args
'{"action":"close"}'` → guarded quit → flush → close) and the stored
garbage was destroyed:

| Step | config.json sha256 | Stored `layout` |
|---|---|---|
| Good layout after clean quit (3 tabsets) | `c90abb25…` | object, terminal-1/terminal-2/editor-1 |
| After corruption (app stopped) | `6588c93f…` | `"GARBAGE-NOT-JSON"` |
| While running (corrupt launch #1) | `2c2baa5d…` | still `"GARBAGE-NOT-JSON"` |
| **After clean quit** | **`5dbfb8c5…`** | **default object (terminal-1/editor-1)** |

A third launch (re-corrupted, hash `606f4966…`, `terminalCwds` already
pruned by launch #2's overwrite) reproduced the silent default
fallback. Quitting that run with SIGTERM to the `flexterm` PID only
**preserved** the garbage (hash unchanged, `87ed9d94…`), so the
overwrite is specific to the clean-quit flush, not to startup.

## Suspected root cause

Three links, all in the "non-object is indistinguishable from absent"
chain:

1. `src-tauri/src/commands/layout.rs` — `load_layout` returns
   `ok(&[])` for `Some(layout)` when `!layout_is_object(&layout)`
   (line 31–32), with no error and no log. The doc comment even
   states non-objects are "hidden on load" (line 11).
2. `src/platform/defaultLayout.js` — `classifyLoadLayoutResult`
   maps success + no `layoutJson` to `'no-stored'`, so `src/App.jsx`
   (load effect, ~line 403) takes the fresh-install default path.
   The `layoutLoadError` banner is only reachable on a thrown
   `loadLayout()` or `{success: false}` — neither occurs here.
3. Once the default model is set, the normal save machinery persists
   it: `requestAppQuit` → `flushPendingSave` → `saveNow` →
   `saveLayout(buildLayoutJson(model))` (`src/App.jsx` ~1618–1644,
   1549–1556), and `handleModelChange` saves on any later
   interaction. The "keep no model: a default would overwrite the
   stored layout" guard (App.jsx ~389) only protects the throw /
   `success:false` paths, which this corruption never reaches.

## Fix direction (not implemented — test-only)

Surface a stored-but-non-object layout as a load failure instead of
absence (e.g. `{success:false, error}` from `load_layout`, or a
distinct flag the renderer treats as `'error'`), so the existing
no-model + `layoutLoadError` path engages and no save can overwrite
the stored value. Consider also logging the rejection in Rust.

## Untested variant

Only a **non-object** stored value (JSON string) was tested, per the
"pick what the store actually holds" instruction — `save_layout`
rejects non-objects, so a string can only arrive via hand-edit /
migration / older writers, and invalidating the whole `config.json`
would exercise the §5.1 `.bak` recovery instead. An object-shaped but
invalid FlexLayout document (e.g. `{"garbage": true}`) takes the
`'stored'` path into `Model.fromJson` outside the load effect's
`try/catch`; its behaviour was not verified and may differ.
