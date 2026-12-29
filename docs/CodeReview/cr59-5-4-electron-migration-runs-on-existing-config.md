# §5.4 — Electron migration runs on a valid existing config (stamp + shells fill)

**Verdict: FAIL** (regression test §5.4, `docs/cr59-regression-test-plan.md`:
"With a valid existing new config, plant an old `flexclaude-terminal`
config; relaunch → Existing config untouched (no layout/shells
overwrite, no `migratedFrom` stamp).")
Tested 2026-12-29 on branch `fix/cr-59-remediation`, debug build via
`npm run dev` + tauri-pilot 0.8.2, isolated
`XDG_CONFIG_HOME=/tmp/cr59-5-4/config` (primary) and
`/tmp/cr59-5-4b/config` (variant B, below) only. Live
`~/.config/com.flexterm.app/config.json` verified untouched
(sha256 `3a158df8…` before and after both runs). No
`com.example.flexclaude-terminal` source was planted in either run, so
only the Electron path was exercised.

## What passes

- Existing `layout` is **never** overwritten: in both runs the
  step-2 layout (tabsets `#444b81c9…` / `#e7044389…`, tabs
  `terminal-1` / `editor-1`, 50/50) survived relaunch byte-for-byte
  (`load_layout` and on-disk diff agree).
- Existing `settings` are untouched: `fontSize: 23` survived in both
  runs; the planted old `settings.fontSize: 99` and old `bounds`
  (111/222/333/444) were never applied.
- In the primary run, an existing `shells` list
  (`cr59-step2-shell`, `/bin/sh`) also survived unchanged.

## What fails

### 1. `migratedFrom` is stamped and the file is rewritten on every such relaunch

Primary run, existing config already had `layout`, `shells`,
`settings`, `bounds` and no `migratedFrom`:

| Step | config.json sha256 | `migratedFrom` |
|---|---|---|
| Step 2, after clean quit | `2fd699da6ff27dfa06aea6b5acfb4168c24ff5ba410f1efdc2c073b32d425b7b` | absent |
| Immediately after relaunch with planted old config (before any IPC mutation) | `0e367b9a748a2a4d4c0d23ce2c55ea5531d13d79d55d468a1bb922e1f459796d` | `"flexclaude-terminal"` |
| After clean quit of the relaunch | `0e367b9a…` (unchanged) | `"flexclaude-terminal"` |

The only on-disk diff was the single inserted line
`+  "migratedFrom": "flexclaude-terminal",`. `app.log` records:

```
2026-12-29T14:00:50Z config: loaded from config.json
2026-12-29T14:00:50Z config: migrated layout/shells from /tmp/cr59-5-4/config/flexclaude-terminal/config.json
```

The pre-overwrite `config.json.bak` correctly preserved the step-2
document (sha256 `2fd699da…`, identical to the snapshot).

### 2. Variant B: an existing config without a `shells` key gains the old Electron shells

A fresh profile with only `fontSize: 23` set (no `save_shells` call)
has no `shells` key — the normal state for a user who never created a
custom shell. After planting the same old config and relaunching:

- sha256 `0f0f65c7…` → `94938251…`, diff adds **both**
  `"migratedFrom": "flexclaude-terminal"` **and** a `shells` array
  containing the planted `old-electron-shell` (`/bin/bash`,
  `["-c", "echo old-electron"]`).
- `get_custom_shells` then returns that old Electron shell;
  `fontSize` still 23 and the layout still `terminal-1`/`editor-1`.
- `app.log`: `config: migrated layout/shells from
  /tmp/cr59-5-4b/config/flexclaude-terminal/config.json`.

So "existing config untouched" fails in the common no-custom-shells
case even for `shells`, not just for the marker.

## Repro

```sh
# 1. Isolated first run; establish a valid new config, quit cleanly.
XDG_CONFIG_HOME=/tmp/cr59-5-4/config npm run dev
tauri-pilot --json ipc save_settings --args '{"patch":{"fontSize":23}}'
# (primary only) tauri-pilot --json ipc save_shells --args '{"shells":[{"id":"cr59-step2-shell","name":"CR59 STEP2 SHELL","executable":"/bin/sh","args":["-c","echo cr59-step2"]}]}'
tauri-pilot --json ipc window_control --args '{"action":"close"}'
sha256sum /tmp/cr59-5-4/config/com.flexterm.app/config.json   # no migratedFrom

# 2. Plant an old Electron config (distinctive layout/shells), app stopped.
#    $XDG_CONFIG_HOME/flexclaude-terminal/config.json with
#    layout.cr59Marker "OLD-ELECTRON-CR59-5-4", shells [old-electron-shell]

# 3. Relaunch — hash changes, migratedFrom stamped, app.log migration line.
XDG_CONFIG_HOME=/tmp/cr59-5-4/config npm run dev
```

## Suspected root cause

`src-tauri/src/config.rs`: the Electron migration is gated only on the
absence of the `migratedFrom` marker, not on a genuine first run
(`load_with_source`, the `if !doc.contains_key(MIGRATION_MARKER)`
block). `migrate_from_path` then fills any *absent* `layout`/`shells`
keys and **unconditionally** inserts `migratedFrom` and returns
`true`, which marks the document dirty and persists it immediately.
The previous-Tauri migration is correctly gated on
`source == DEFAULTS_SOURCE`; the Electron one is not, and its unit
test `migrate_from_path_does_not_overwrite_existing_layout_or_shells`
codifies the stamping (asserting the marker is present after
migrating into an existing doc). A readable new `config.json`
therefore does not suppress Electron migration — only a previously
stamped marker does, which a config created before any old source
existed never acquires.

## Notes

- `bounds` is correctly never migrated (comment in
  `migrate_from_path`), and existing `layout`/`shells` values are
  correctly not overwritten when present.
- Fix direction (not applied): gate the Electron migration on a
  genuine first run like the previous-Tauri one, or at minimum do
  not stamp/persist when the source contributed no keys. Either
  change should update the codifying unit test above.
