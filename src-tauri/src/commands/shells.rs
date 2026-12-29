//! Shell commands: `get_available_shells`, plus the custom-profile trio
//! (`get_custom_shells` / `save_shells`). User profiles `{id, name,
//! executable, args}` are listed alongside the built-ins; built-ins
//! stay immutable.

use serde_json::Value;
use tauri::{AppHandle, Manager, State};

use super::{err, ok};
use crate::shells::{self, CustomShell};
use crate::state::AppState;

/// `{success:true, shells:[ShellDef], builtinShells:[ShellDef],
/// disabledShells:[String]}` — `shells` is the picker list: built-ins
/// (existence-filtered, ordered, minus `disabledShells`) followed by
/// custom profiles whose executable exists. `builtinShells` is the
/// *unfiltered* list and `disabledShells` the stored list, so the
/// Settings toggles can show disabled shells too. Custom profiles are
/// never filtered by `disabledShells`.
#[tauri::command]
pub async fn get_available_shells(app: AppHandle) -> Value {
    // Owned `AppHandle` (not `State<'_>`) so the future is `'static` and
    // the command can stay `-> Value` (the never-reject envelope).
    let state = app.state::<AppState>();
    // Async + refresh: detection (`where`/PATH scan) runs on a worker
    // thread and a shell installed mid-session is picked up on the next
    // picker open instead of waiting for a restart.
    let detected = shells::refresh_available();
    let custom = state.config.get_custom_shells();
    let disabled_shells = state.config.get_settings().disabled_shells;
    let merged = shells::available_with_custom(&custom, &disabled_shells);
    let shells = serde_json::to_value(merged).unwrap_or_else(|_| Value::Array(vec![]));
    let builtin = serde_json::to_value(detected).unwrap_or_else(|_| Value::Array(vec![]));
    ok(&[
        ("shells", shells),
        ("builtinShells", builtin),
        (
            "disabledShells",
            serde_json::to_value(disabled_shells).unwrap_or(Value::Array(vec![])),
        ),
    ])
}

/// The raw stored profiles (`{success:true, shells:[CustomShell]}`).
/// The Settings editor needs the records as saved, not the merged
/// picker list — built-ins are not editable, so they never appear here.
#[tauri::command]
pub fn get_custom_shells(state: State<'_, AppState>) -> Value {
    let shells = state.config.get_custom_shells();
    ok(&[(
        "shells",
        serde_json::to_value(shells).unwrap_or(Value::Null),
    )])
}

/// Replace the whole custom profile list with `shells` (a JSON array of
/// `{id?, name, executable, args?}`). The backend trims, assigns missing
/// `custom-N` ids, and rejects empty names/executables and reserved or
/// duplicate ids — the renderer's echo is the normalised list.
/// An empty list removes the `shells` key. Never rejects.
#[tauri::command]
pub async fn save_shells(app: AppHandle, shells: Value) -> Value {
    let state = app.state::<AppState>();
    if !shells.is_array() {
        return err("shells must be an array");
    }
    let parsed: Vec<CustomShell> = match serde_json::from_value(shells) {
        Ok(profiles) => profiles,
        Err(e) => return err(format!("invalid shell profile: {e}")),
    };
    let normalised = match shells::normalize_custom(&parsed) {
        Ok(profiles) => profiles,
        Err(e) => return err(e),
    };

    // Same last-shell guard as `save_settings`: deleting the last usable
    // custom profile while every built-in is disabled must not leave zero
    // spawnable shells. Async so existence probes stay off the main thread.
    let detected = shells::available();
    let disabled_shells = state.config.get_settings().disabled_shells;
    if !shells::has_any_usable_shell(&detected, &disabled_shells, &normalised) {
        return err("at least one shell must remain enabled".to_owned());
    }

    state.config.set_custom_shells(&normalised);
    ok(&[(
        "shells",
        serde_json::to_value(normalised).unwrap_or(Value::Null),
    )])
}
