//! The layout is an opaque JSON object stored verbatim under `layout`.
//! Both commands resolve to the envelope and never reject. `load_layout`
//! omits `layoutJson` when nothing is stored; a stored non-object is an
//! error, not absence, so the renderer keeps no model and cannot
//! overwrite the stored value with a default.

use serde_json::Value;
use tauri::State;

use super::{err, ok};
use crate::state::AppState;

/// JSON object only: other values are rejected on save and are a load error.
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

/// The `load_layout` envelope for a stored layout: `None` is absence
/// (`{success:true}` with no `layoutJson`), an object is served, and any
/// other stored value is an error so absence and corruption stay distinct.
fn load_layout_result(stored: Option<&Value>) -> Value {
    match stored {
        Some(layout) if layout_is_object(layout) => ok(&[("layoutJson", layout.clone())]),
        Some(_) => err("stored layout is not a JSON object"),
        None => ok(&[]),
    }
}

/// Stored layout as a JSON object, or `{success:true}` with **no**
/// `layoutJson` key when nothing is stored — that absence signals
/// the default layout. A stored non-object resolves to
/// `{success:false}` instead, so the renderer keeps no model and no
/// later save can overwrite the stored value with the default.
#[tauri::command]
pub fn load_layout(state: State<'_, AppState>) -> Value {
    let stored = state.config.get_layout();
    if matches!(&stored, Some(layout) if !layout_is_object(layout)) {
        crate::log::line(
            &state.log_dir,
            "layout: stored layout is not a JSON object; refusing to fall back to the default",
        );
    }
    load_layout_result(stored.as_ref())
}

#[cfg(test)]
mod tests {
    use super::{layout_is_object, load_layout_result};
    use serde_json::{json, Value};

    #[test]
    fn layout_must_be_a_json_object() {
        assert!(layout_is_object(&json!({ "global": {} })));
        for bad in [json!("a string"), json!([1, 2]), json!(42), json!(null)] {
            assert!(!layout_is_object(&bad), "{bad} must be rejected");
        }
    }

    #[test]
    fn load_layout_result_distinguishes_absent_object_and_corrupt() {
        // Nothing stored: success with no `layoutJson` key.
        assert_eq!(load_layout_result(None), json!({ "success": true }));

        let layout = json!({ "global": {}, "layout": { "type": "row" } });
        assert_eq!(
            load_layout_result(Some(&layout)),
            json!({ "success": true, "layoutJson": layout })
        );

        // A stored non-object is an error, never absence: the renderer
        // must keep no model instead of defaulting over the stored value.
        for bad in [
            json!("GARBAGE-NOT-JSON"),
            json!([1, 2]),
            json!(42),
            json!(null),
        ] {
            let result = load_layout_result(Some(&bad));
            assert_eq!(result["success"], json!(false), "{bad} must be an error");
            assert!(result.get("error").and_then(Value::as_str).is_some());
            assert!(result.get("layoutJson").is_none());
        }
    }
}
