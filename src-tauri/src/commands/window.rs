//! `window_control`: minimize / maximize toggle / close, plus the
//! renderer-confirmed close handshake. Unknown actions resolve to
//! `{success:false, error:"Unknown action"}` rather than rejecting.

use serde_json::Value;
use std::sync::atomic::Ordering;
use tauri::{AppHandle, Manager, State};

use super::{err, ok};
use crate::state::AppState;

const WINDOW_LABEL: &str = "main";

#[tauri::command]
pub fn window_control(app: AppHandle, action: String) -> Value {
    let Some(window) = app.get_webview_window(WINDOW_LABEL) else {
        return err("Main window not available");
    };

    match action.as_str() {
        "minimize" => {
            let _ = window.minimize();
        }
        "maximize" => {
            if window.is_maximized().unwrap_or(false) {
                let _ = window.unmaximize();
            } else {
                let _ = window.maximize();
            }
        }
        "close" => {
            // Via CloseRequested, so the run loop tears the PTYs down.
            let _ = window.close();
        }
        _ => return err("Unknown action"),
    }

    ok(&[])
}

/// Renderer confirmation for an intercepted close: set the allow-close
/// flag *before* closing, so `CloseRequested` proceeds. Only called
/// after the dirty-buffer guard and layout flush; a repeat call is
/// harmless.
#[tauri::command]
pub fn confirm_app_close(app: AppHandle, state: State<'_, AppState>) -> Value {
    // Look up the window first: setting the flag for a missing window
    // would leave `CloseRequested` unguarded.
    if let Some(window) = app.get_webview_window(WINDOW_LABEL) {
        state.close_confirmed.store(true, Ordering::SeqCst);
        let _ = window.close();
        ok(&[])
    } else {
        err("Main window not available")
    }
}
