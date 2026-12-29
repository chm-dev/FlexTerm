//! Scrollback file-store commands: one JSON file per terminal under
//! `<app config dir>/terminal-history/` (`history.rs`). The payload is
//! opaque and stored verbatim. All commands never reject;
//! `load_terminal_history` omits `payload` when nothing is stored.

use serde_json::{json, Value};
use tauri::State;

use super::{err, ok};
use crate::{history, state::AppState};

#[tauri::command]
pub fn save_terminal_history(
    state: State<'_, AppState>,
    terminal_id: String,
    payload: Value,
) -> Value {
    match history::save_history(&state.log_dir, &terminal_id, &payload) {
        Ok(()) => ok(&[]),
        Err(e) => err(e),
    }
}

/// `{success:true, exists:true, payload}` when stored,
/// `{success:true, exists:false}` (no `payload` key) when nothing is.
/// A corrupt file degrades to `exists:false`.
#[tauri::command]
pub fn load_terminal_history(state: State<'_, AppState>, terminal_id: String) -> Value {
    match history::load_history(&state.log_dir, &terminal_id) {
        Ok(Some(payload)) => ok(&[("exists", json!(true)), ("payload", payload)]),
        Ok(None) => ok(&[("exists", json!(false))]),
        Err(e) => err(e),
    }
}

#[tauri::command]
pub fn delete_terminal_history(state: State<'_, AppState>, terminal_id: String) -> Value {
    match history::delete_history(&state.log_dir, &terminal_id) {
        Ok(()) => ok(&[]),
        Err(e) => err(e),
    }
}
