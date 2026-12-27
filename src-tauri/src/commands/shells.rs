//! Shell commands: `get_available_shells`, plus the F11 custom-profile trio
//! (`get_custom_shells` / `save_shells`). Plan §7 F11 revives the dead
//! `shells` config key (plan §1.6/C9): user profiles `{id, name, executable,
//! args}` stored under the top-level `shells` key, listed alongside the
//! built-ins in every picker. Built-ins stay immutable.

use serde_json::Value;
use tauri::State;

use super::{err, ok};
use crate::shells::{self, CustomShell};
use crate::state::AppState;

/// `{success:true, shells:[ShellDef], builtinShells:[ShellDef],
/// disabledShells:[String]}` — `shells` is the picker list: built-ins
/// (existence-filtered, ordered, and minus the user's `disabledShells`
/// (issue #34)) followed by the custom profiles whose executable exists, so
/// the TopBar shell buttons and the Settings default-shell dropdown pick both
/// up with no renderer change (plan §3.1 row 5 contract unchanged).
/// `builtinShells` is the *unfiltered* built-in list (same order) and
/// `disabledShells` the stored list, so the Settings enable/disable toggles
/// can show disabled shells too — `shells` alone would hide them. Custom
/// profiles are out of scope for #34 and appear only in `shells`.
#[tauri::command]
pub fn get_available_shells(state: State<'_, AppState>) -> Value {
    let custom = state.config.get_custom_shells();
    let disabled_shells = state.config.get_settings().disabled_shells;
    let merged = shells::available_with_custom(&custom, &disabled_shells);
    let shells = serde_json::to_value(merged).unwrap_or_else(|_| Value::Array(vec![]));
    let builtin = serde_json::to_value(shells::available())
        .unwrap_or_else(|_| Value::Array(vec![]));
    ok(&[
        ("shells", shells),
        ("builtinShells", builtin),
        ("disabledShells", serde_json::to_value(disabled_shells).unwrap_or(Value::Array(vec![]))),
    ])
}

/// F11: the raw stored profiles (`{success:true, shells:[CustomShell]}`). The
/// Settings "Shells" editor needs the records as saved, not the merged picker
/// list — built-ins are not editable, so they never appear here.
#[tauri::command]
pub fn get_custom_shells(state: State<'_, AppState>) -> Value {
    let shells = state.config.get_custom_shells();
    ok(&[("shells", serde_json::to_value(shells).unwrap_or(Value::Null))])
}

/// F11: replace the whole custom profile list with `shells` (a JSON array of
/// `{id?, name, executable, args?}`). The backend trims, assigns missing
/// `custom-N` ids, and rejects empty names/executables and reserved or
/// duplicate ids — the renderer's echo is the normalised list, ids included.
/// An empty list removes the `shells` key. Never rejects.
#[tauri::command]
pub fn save_shells(state: State<'_, AppState>, shells: Value) -> Value {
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

    state.config.set_custom_shells(&normalised);
    ok(&[("shells", serde_json::to_value(normalised).unwrap_or(Value::Null))])
}