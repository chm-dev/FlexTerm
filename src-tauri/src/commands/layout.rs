//! The layout is an opaque JSON object stored verbatim under `layout`.
//! Both commands resolve to the envelope and never reject; `load_layout`
//! omits `layoutJson` when nothing is stored.

use serde_json::Value;
use tauri::State;

use super::{err, ok};
use crate::state::AppState;

/// JSON object only: other values are rejected on save and hidden on load.
fn layout_is_object(layout: &Value) -> bool {
    layout.is_object()
}

#[tauri::command]
pub fn save_layout(state: State<'_, AppState>, layout_json: Value) -> Value {
    if !layout_is_object(&layout_json) {
        return err("layoutJson must be a JSON object");
    }
    state.config.set_layout(layout_json);
    ok(&[])
}

/// Stored layout as a JSON object, or `{success:true}` with **no**
/// `layoutJson` key when nothing is stored — that absence signals
/// the default layout.
#[tauri::command]
pub fn load_layout(state: State<'_, AppState>) -> Value {
    match state.config.get_layout() {
        Some(layout) if layout_is_object(&layout) => ok(&[("layoutJson", layout)]),
        _ => ok(&[]),
    }
}

#[cfg(test)]
mod tests {
    use super::layout_is_object;
    use serde_json::json;

    #[test]
    fn layout_must_be_a_json_object() {
        assert!(layout_is_object(&json!({ "global": {} })));
        for bad in [json!("a string"), json!([1, 2]), json!(42), json!(null)] {
            assert!(!layout_is_object(&bad), "{bad} must be rejected");
        }
    }
}
