//! Preferences commands: `get_settings`, `save_settings`,
//! `set_quake_shortcut`, `adjust_quake_height`. All resolve to
//! `{success:true, ...}` or `{success:false, error}` and never reject.

use serde_json::Value;
use tauri::{AppHandle, Manager, PhysicalPosition, PhysicalSize, State, WebviewWindow};
use tauri_plugin_global_shortcut::GlobalShortcutExt;

use super::{err, ok};
use crate::settings::{Settings, MAX_QUAKE_HEIGHT_PERCENT, MIN_QUAKE_HEIGHT_PERCENT};
use crate::state::AppState;
use crate::window;

/// Serialises every settings read-modify-write (`save_settings`,
/// `set_quake_shortcut`, `adjust_quake_height`) so concurrent commands
/// cannot lose each other's patches. Lock order: this, then
/// `registered_shortcut` — never the reverse.
static SETTINGS_MUTEX: std::sync::Mutex<()> = std::sync::Mutex::new(());

#[tauri::command]
pub fn get_settings(state: State<'_, AppState>) -> Value {
    ok(&[(
        "settings",
        serde_json::to_value(state.config.get_settings()).unwrap_or(Value::Null),
    )])
}

/// Apply a partial settings object (camelCase keys) and persist.
/// Unknown keys are an error; `quakeShortcut` must go through
/// `set_quake_shortcut` (it needs a live re-registration).
#[tauri::command]
pub async fn save_settings(app: AppHandle, patch: Value) -> Value {
    let state = app.state::<AppState>();
    let Value::Object(map) = &patch else {
        return err("patch must be a JSON object");
    };
    // Async so the detection probe runs on a worker thread, not the
    // main thread; the mutex makes the read-modify-write atomic.
    let _guard = SETTINGS_MUTEX.lock().unwrap_or_else(|e| e.into_inner());

    let mut settings = state.config.get_settings();
    if let Err(e) = settings.apply_patch(map) {
        return err(e);
    }

    // The shell id must exist among the detected shells or the custom
    // profiles, otherwise every new terminal would silently fall back.
    // Checked against the *unfiltered* list: a default that became
    // disabled is cleared by `normalize` (Auto fallback), not rejected.
    if let Some(shell) = settings.default_shell.as_deref() {
        let known = crate::shells::available().iter().any(|s| s.id == shell)
            || state
                .config
                .get_custom_shells()
                .iter()
                .any(|s| s.id == shell);
        if !known {
            return err(format!("unknown shell '{shell}'"));
        }
    }

    // Last-shell guard (shared with `save_shells`): a patch that would
    // disable every detected built-in is rejected unless a usable custom
    // profile remains. Disabling never touches already-running terminals.
    let detected = crate::shells::available();
    if !crate::shells::has_any_usable_shell(
        &detected,
        &settings.disabled_shells,
        &state.config.get_custom_shells(),
    ) {
        return err("at least one shell must remain enabled".to_owned());
    }

    let settings = settings.normalize();
    let value = serde_json::to_value(&settings).unwrap_or(Value::Null);
    state.config.set_settings(&settings);

    ok(&[("settings", value)])
}

/// Rebind the quake toggle at runtime: validate, register the new
/// binding, then unregister the old one and persist — so
/// `config.json` never describes a shortcut not being listened for.
/// A registration failure leaves the old binding live and returns
/// `{success:false, error}`.
#[tauri::command]
pub fn set_quake_shortcut(app: AppHandle, state: State<'_, AppState>, shortcut: String) -> Value {
    let shortcut = shortcut.trim().to_owned();

    // Validate before touching anything: an unparseable string must not
    // leave the current shortcut unregistered.
    if shortcut
        .parse::<tauri_plugin_global_shortcut::Shortcut>()
        .is_err()
    {
        return err(format!("'{shortcut}' is not a valid shortcut"));
    }

    // Hold both locks for the whole rebind so a concurrent call cannot
    // interleave register/unregister and leave two bindings live.
    let _settings_guard = SETTINGS_MUTEX.lock().unwrap_or_else(|e| e.into_inner());
    let mut registered = state
        .registered_shortcut
        .lock()
        .unwrap_or_else(|e| e.into_inner());
    let old = registered.clone();
    if old == shortcut {
        return ok(&[("shortcut", serde_json::json!(shortcut))]);
    }

    crate::log::line(
        &state.log_dir,
        &format!("quake: rebinding '{old}' -> '{shortcut}'"),
    );

    // Register the new binding *before* unregistering the old one: if the
    // new combination is taken, the current toggle stays live.
    if let Err(e) = window::quake::register(&app, &shortcut) {
        crate::log::line(
            &state.log_dir,
            &format!("quake: register '{shortcut}' failed: {e}"),
        );
        return err(format!("could not register '{shortcut}': {e}"));
    }

    if let Err(e) = app.global_shortcut().unregister(old.as_str()) {
        crate::log::line(
            &state.log_dir,
            &format!("quake: unregister '{old}' failed: {e}"),
        );
    }

    // Recorded only after a successful registration, so a failed attempt
    // never makes the next call short-circuit on a binding that is not live.
    *registered = shortcut.clone();

    let mut settings = state.config.get_settings();
    settings.quake_shortcut = shortcut.clone();
    state.config.set_settings(&settings);

    ok(&[("shortcut", serde_json::json!(shortcut))])
}

/// Pure clamp arithmetic for `adjust_quake_height`: `current + delta`,
/// clamped to `[MIN_QUAKE_HEIGHT_PERCENT, MAX_QUAKE_HEIGHT_PERCENT]`.
/// i64 math so an out-of-range `delta` cannot overflow the u32 percent.
pub fn clamp_height(current: u32, delta: i32) -> u32 {
    let new = i64::from(current) + i64::from(delta);
    new.clamp(
        MIN_QUAKE_HEIGHT_PERCENT as i64,
        MAX_QUAKE_HEIGHT_PERCENT as i64,
    ) as u32
}

/// Resize the quake window vertically by `delta` percentage points.
/// The new percent is clamped, persisted through the debounced writer,
/// and applied live when the main window is visible and not
/// maximized — anchored to the configured `quakeEdge`. A hidden
/// window keeps the old geometry; the next slide reads settings fresh.
#[tauri::command]
pub fn adjust_quake_height(app: AppHandle, state: State<'_, AppState>, delta: i32) -> Value {
    let _guard = SETTINGS_MUTEX.lock().unwrap_or_else(|e| e.into_inner());
    let mut settings = state.config.get_settings();
    let new_pct = clamp_height(settings.quake_height_percent, delta);
    settings.quake_height_percent = new_pct;
    state.config.set_settings(&settings);

    if let Some(window) = app.get_webview_window(crate::WINDOW_LABEL) {
        if window.is_visible().unwrap_or(false) && !window.is_maximized().unwrap_or(false) {
            resize_quake_window(&window, &settings);
        }
    }

    ok(&[("quakeHeightPercent", serde_json::json!(new_pct))])
}

/// Live (unanimated) resize of the visible quake window: size-then-
/// position, anchored to its configured edge. Failures are silently
/// skipped — the setting is still persisted and the next slide applies it.
fn resize_quake_window(window: &WebviewWindow, settings: &Settings) {
    let Ok(pos) = window.outer_position() else {
        return;
    };
    let Ok(size) = window.outer_size() else {
        return;
    };
    let Some(monitor) = window::quake::monitor_rect(window) else {
        return;
    };
    let geo = window::quake::quake_geometry(
        monitor,
        (pos.x, pos.y, size.width, size.height),
        &settings.quake_edge,
        settings.quake_height_percent,
    );
    let _ = window.set_size(PhysicalSize::new(geo.target.2, geo.target.3));
    let _ = window.set_position(PhysicalPosition::new(geo.target.0, geo.target.1));
}

#[cfg(test)]
mod tests {
    use super::clamp_height;
    use crate::settings::{MAX_QUAKE_HEIGHT_PERCENT, MIN_QUAKE_HEIGHT_PERCENT};

    #[test]
    fn clamp_height_steps_and_clamps_at_both_bounds() {
        assert_eq!(clamp_height(50, 5), 55);
        assert_eq!(clamp_height(50, -5), 45);

        assert_eq!(clamp_height(12, -5), MIN_QUAKE_HEIGHT_PERCENT);
        assert_eq!(clamp_height(98, 5), MAX_QUAKE_HEIGHT_PERCENT);

        assert_eq!(
            clamp_height(MIN_QUAKE_HEIGHT_PERCENT, -5),
            MIN_QUAKE_HEIGHT_PERCENT
        );
        assert_eq!(
            clamp_height(MIN_QUAKE_HEIGHT_PERCENT, -1000),
            MIN_QUAKE_HEIGHT_PERCENT
        );
        assert_eq!(
            clamp_height(MAX_QUAKE_HEIGHT_PERCENT, 5),
            MAX_QUAKE_HEIGHT_PERCENT
        );
        assert_eq!(
            clamp_height(MAX_QUAKE_HEIGHT_PERCENT, 1000),
            MAX_QUAKE_HEIGHT_PERCENT
        );

        // i64 arithmetic absorbs the full i32 delta range without wrapping,
        // and the guard clamps instead of erroring.
        assert_eq!(clamp_height(50, i32::MAX), MAX_QUAKE_HEIGHT_PERCENT);
        assert_eq!(clamp_height(50, i32::MIN), MIN_QUAKE_HEIGHT_PERCENT);
        assert_eq!(clamp_height(10, i32::MAX), MAX_QUAKE_HEIGHT_PERCENT);
        assert_eq!(clamp_height(100, i32::MIN), MIN_QUAKE_HEIGHT_PERCENT);
    }
}
