pub mod clipboard;
pub mod files;
pub mod history;
pub mod layout;
pub mod presets;
pub mod settings;
pub mod shells;
pub mod terminal;
pub mod window;

use serde_json::{Map, Value};

/// Every command resolves to `{success:true, ...}` or
/// `{success:false, error}` and never rejects: the renderer branches
/// only on the resolved value.
pub fn ok(extra: &[(&str, Value)]) -> Value {
    let mut map = Map::new();
    map.insert("success".to_owned(), Value::Bool(true));
    for (key, value) in extra {
        map.insert((*key).to_owned(), value.clone());
    }
    Value::Object(map)
}

pub fn err<E: std::fmt::Display>(error: E) -> Value {
    let mut map = Map::new();
    map.insert("success".to_owned(), Value::Bool(false));
    map.insert("error".to_owned(), Value::String(error.to_string()));
    Value::Object(map)
}
