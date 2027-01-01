mod cli;
mod commands;
mod config;
mod history;
mod job;
mod log;
mod pty;
mod settings;
mod shells;
mod state;
mod window;

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use tauri::{
    image::Image,
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    Emitter, Manager, PhysicalPosition, PhysicalSize, RunEvent, WebviewUrl, WebviewWindowBuilder,
    WindowEvent,
};

use crate::state::AppState;

pub const WINDOW_LABEL: &str = "main";

/// Modal alert for a fatal shortcut-registration failure (Windows only):
/// the instance exits before the window is rendered. Blocks until
/// dismissed; the log path is shown so the detail is findable. On
/// Linux a failure is non-fatal (see `setup`).
#[cfg(windows)]
fn show_startup_error(detail: &str, shortcut: &str, log_path: &std::path::Path) {
    use windows::core::PCWSTR;
    use windows::Win32::UI::WindowsAndMessaging::{
        MessageBoxW, MB_ICONERROR, MB_OK, MB_SETFOREGROUND, MB_TOPMOST,
    };

    let log = log_path.display().to_string();
    let text = format!(
        "FlexTerm could not start.\r\n\r\n\
         {detail}\r\n\r\n\
         Another application is probably already using {shortcut}.\r\n\r\n\
          Close the conflicting application and start FlexTerm again.\r\n\r\n\
         Details were written to:\r\n{log}"
    );
    let wide: Vec<u16> = text.encode_utf16().chain(std::iter::once(0)).collect();
    let caption: Vec<u16> = "FlexTerm"
        .encode_utf16()
        .chain(std::iter::once(0))
        .collect();

    unsafe {
        MessageBoxW(
            None,
            PCWSTR(wide.as_ptr()),
            PCWSTR(caption.as_ptr()),
            MB_OK | MB_ICONERROR | MB_SETFOREGROUND | MB_TOPMOST,
        );
    }
}

/// Show/hide the main window through the quake toggle, so the tray behaves
/// exactly like the global shortcut (slide animation, debounce, bounds
/// persistence — `window::quake::toggle`).
fn toggle_main_window(app: &tauri::AppHandle) {
    let Some(window) = app.get_webview_window(WINDOW_LABEL) else {
        return;
    };
    let state = app.state::<AppState>();
    window::quake::toggle(
        &window,
        state.focused.load(Ordering::SeqCst),
        &state.config,
        &state.quake,
    );
}

/// Snapshot live terminals' cwds into the config so restored tabs
/// reopen where left. Runs before PTY teardown (cwd detection needs
/// the shell alive); guarded so multiple exit events capture once.
fn capture_terminal_cwds(state: &AppState) {
    if state.cwds_captured.swap(true, Ordering::SeqCst) {
        return;
    }
    let cwds: Vec<(String, String)> = state
        .terminals
        .live_cwds()
        .into_iter()
        .filter_map(|(id, cwd)| cwd.map(|c| (id, c)))
        .collect();
    state.config.set_terminal_cwds(cwds);
}

/// Unix app-exit sweep: SIGKILL every registered shell session
/// (`job.rs`) after PTYs close. Windows needs nothing — the
/// `KILL_ON_JOB_CLOSE` Job Object tears shells down at process end.
#[cfg(not(windows))]
fn sweep_sessions(state: &AppState) {
    if let Some(job) = state.job.as_ref() {
        job.kill_all();
    }
}

/// Windows: nothing to sweep by hand.
#[cfg(windows)]
fn sweep_sessions(_state: &AppState) {}

/// System tray: always-reachable entry point (the TopBar gear is
/// hidden by default). Left click toggles via the quake path; the menu
/// offers Show/Hide, Settings (`open-settings` event) and Quit.
fn build_tray(app: &tauri::App) -> tauri::Result<()> {
    let toggle = MenuItem::with_id(app, "tray-toggle", "Show / Hide Window", true, None::<&str>)?;
    let settings = MenuItem::with_id(app, "tray-settings", "Settings", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "tray-quit", "Quit", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&toggle, &settings, &quit])?;

    TrayIconBuilder::new()
        .icon(Image::from_bytes(include_bytes!("../icons/32x32.png"))?)
        .tooltip("FlexTerm")
        .menu(&menu)
        // Right-click menu only, so a left click can toggle. Under
        // `linux-ksni` the StatusNotifier host decides whether a left
        // click activates or opens the menu, hence the menu toggle item.
        .show_menu_on_left_click(false)
        .on_menu_event(|handle, event| match event.id().as_ref() {
            "tray-toggle" => toggle_main_window(handle),
            "tray-settings" => {
                if let Err(e) = handle.emit("open-settings", ()) {
                    eprintln!("WARN: tray settings emit failed: {e}");
                }
            }
            "tray-quit" => match handle.get_webview_window(WINDOW_LABEL) {
                Some(window) => {
                    let _ = window.close();
                }
                None => handle.exit(0),
            },
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            // Windows fires Click on press and release; act on release.
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                toggle_main_window(tray.app_handle());
            }
        })
        .build(app)?;

    Ok(())
}

/// X11-only: tray/global-shortcut paths assume Xorg, so a Wayland
/// session is refused before the builder starts. Pure decision, for
/// env-free tests.
#[cfg(target_os = "linux")]
fn wayland_session(session_type: Option<&str>) -> bool {
    session_type.is_some_and(|value| value.trim().eq_ignore_ascii_case("wayland"))
}

/// Refuse to start in a Wayland session (exit 1). stderr is primary
/// (menu launches may have no console), with a best-effort `app.log`
/// copy; non-Wayland `XDG_SESSION_TYPE` returns at once.
#[cfg(target_os = "linux")]
fn refuse_wayland_session() {
    if !wayland_session(std::env::var("XDG_SESSION_TYPE").ok().as_deref()) {
        return;
    }
    eprintln!(
        "FlexTerm does not support Wayland sessions yet.\n\
         Please log into / run an X11 (Xorg) session and start FlexTerm again."
    );
    if let Some(config_dir) = pre_tauri_config_dir() {
        let _ = std::fs::create_dir_all(&config_dir);
        log::line(
            &config_dir,
            "FATAL: refusing to start in a Wayland session; X11 (Xorg) is required",
        );
    }
    std::process::exit(1);
}

/// App config dir before Tauri exists: `$XDG_CONFIG_HOME` when non-empty and
/// absolute, else `$HOME/.config`, plus the `tauri.conf.json` identifier.
/// Only used by the Wayland refusal's log copy; `log::line` is best-effort,
/// so `None` just drops that copy.
#[cfg(target_os = "linux")]
fn pre_tauri_config_dir() -> Option<std::path::PathBuf> {
    fn usable(value: Option<std::ffi::OsString>) -> Option<std::path::PathBuf> {
        let path = std::path::PathBuf::from(value.filter(|v| !v.is_empty())?);
        if path.is_absolute() {
            Some(path)
        } else {
            None
        }
    }
    let base = match usable(std::env::var_os("XDG_CONFIG_HOME")) {
        Some(xdg) => xdg,
        None => usable(std::env::var_os("HOME"))?.join(".config"),
    };
    Some(base.join("com.flexterm.app"))
}

pub fn run() {
    // Refuse Wayland before the builder starts plugins/windows/tray.
    #[cfg(target_os = "linux")]
    {
        refuse_wayland_session();
    }

    let builder = tauri::Builder::default()
        // Registered first: plugins init in add-order, so a second
        // launch is caught during plugin init, before `setup`, and
        // exits after handing its args here — never reaching fatal
        // shortcut registration. The window is skip-taskbar and may be
        // hidden/minimized, so restore unminimize + show + focus.
        // Exactly `--toggle` asks for the quake toggle instead.
        .plugin(tauri_plugin_single_instance::init(|app, args, cwd| {
            let config_dir = app
                .path()
                .app_config_dir()
                .unwrap_or_else(|_| std::env::temp_dir());
            // Queue open requests (see cli.rs); a launch carrying any
            // shows/focuses, never toggles hidden. Inside vs outside is
            // an explicit `--from-inside` argument: this runs in the
            // first instance, whose environment says nothing about the
            // launching shell.
            let requests = cli::parse_cli_args(&args, &cwd);
            let has_requests = !requests.is_empty();
            if has_requests {
                cli::queue_open_requests(requests);
                let _ = app.emit(cli::OPEN_REQUESTS_EVENT, ());
            }
            let toggle = !has_requests && args.iter().any(|a| a == "--toggle");
            log::line(
                &config_dir,
                &format!(
                    "single-instance: second launch (args={args:?}, cwd={cwd}) -> {}",
                    if has_requests {
                        "opening files/terminals"
                    } else if toggle {
                        "toggling main window"
                    } else {
                        "focusing main window"
                    }
                ),
            );

            let Some(window) = app.get_webview_window(WINDOW_LABEL) else {
                return;
            };
            if toggle {
                toggle_main_window(app);
            } else {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
                // `set_focus` is denied by Muffin's focus-stealing
                // prevention; the EWMH activation really focuses it.
                // Safe here: `window::activate` dispatches the lookup.
                window::activate::activate(&window);
            }
        }))
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .plugin(tauri_plugin_opener::init())
        // Native open dialog for file-backed editor tabs.
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let config_dir = app
                .path()
                .app_config_dir()
                .unwrap_or_else(|_| std::env::temp_dir());

            // `--hidden`: build without showing; Alt+` reveals it. Only
            // honoured when the shortcut registered (see `force_visible`).
            let argv: Vec<String> = std::env::args().skip(1).collect();
            let hidden = argv.iter().any(|a| a == "--hidden");
            // `--webgl` / `FLEXTERM_WEBGL=1`: force the WebGL renderer
            // in dev, whose default DOM renderer is what tauri-pilot can
            // screenshot. Forwarded via initialization script.
            let webgl_flag = argv.iter().any(|a| a == "--webgl")
                || std::env::var("FLEXTERM_WEBGL")
                    .map(|v| matches!(v.to_ascii_lowercase().as_str(), "1" | "true" | "yes"))
                    .unwrap_or(false);
            // First-launch open requests (see cli.rs); show even under
            // `--hidden` — a requested file must be visible.
            let cwd = std::env::current_dir()
                .map(|p| p.to_string_lossy().into_owned())
                .unwrap_or_default();
            // `--from-inside` in argv is honoured by `parse_cli_args`.
            let open_requests = cli::parse_cli_args(&argv, &cwd);
            let has_open_requests = !open_requests.is_empty();
            if has_open_requests {
                cli::queue_open_requests(open_requests);
            }
            log::line(
                &config_dir,
                &format!("startup: hidden={hidden}, webgl={webgl_flag}, args={argv:?}"),
            );

            // Process reaper: Windows assigns shells to a Job Object in
            // `pty::session::spawn` (membership inherited, so the OS
            // kills detached grandchildren even on `taskkill /F`);
            // Unix uses the cooperative SessionReaper in `job.rs`.
            // Creation failure is non-fatal: log and carry on.
            let job = match job::Job::create() {
                Ok(j) => {
                    #[cfg(windows)]
                    log::line(&config_dir, "job: created (KILL_ON_JOB_CLOSE)");
                    #[cfg(not(windows))]
                    log::line(&config_dir, "job: Unix session reaper ready (cooperative /proc SIGKILL)");
                    Some(j)
                }
                Err(e) => {
                    log::line(
                        &config_dir,
                        &format!("job: FAILED to create: {e}; detached grandchildren may outlive the app"),
                    );
                    None
                }
            };

            // Config first: the stored `quakeShortcut` decides what
            // gets registered below.
            let config = config::Config::load(&config_dir);
            let settings = config.get_settings();
            let quake_shortcut = settings.quake_shortcut.clone();
            log::line(
                &config_dir,
                &format!("config: loaded from {}", config_dir.display()),
            );

            app.manage(AppState {
                terminals: pty::Manager::new(),
                config,
                focused: AtomicBool::new(false),
                job,
                log_dir: config_dir.clone(),
                quake: Arc::new(window::quake::QuakeCtl::new()),
                // Empty until registration below succeeds: a failed
                // attempt must not make `set_quake_shortcut` think the
                // binding is live and skip the retry.
                registered_shortcut: Mutex::new(String::new()),
                cwds_captured: AtomicBool::new(false),
                close_confirmed: AtomicBool::new(false),
                file_mtimes: crate::commands::files::FileMtimeWatcher::new(),
            });

            // Warm the shell-detection cache off the main thread: the
            // first terminal spawn reads `shells::get`, which would
            // otherwise probe PATH/`where` on the command thread.
            if let Err(e) = std::thread::Builder::new()
                .name("shell-cache-warmup".to_owned())
                .spawn(|| {
                    let _ = shells::refresh_available();
                })
            {
                eprintln!("WARN: shell-cache warmup spawn failed: {e}");
            }

            // Register the shortcut BEFORE building the window: with
            // `skip_taskbar` + hidden top bar, a dead shortcut makes
            // the app unreachable. Windows is fatal (alert + exit);
            // Linux has no modal path, so it logs and force-shows
            // instead, overriding `--hidden`. `mut` is only used on
            // the non-Windows arm.
            #[allow(unused_mut)]
            let mut force_visible = false;
            if let Err(e) = window::quake::register(app.handle(), &quake_shortcut) {
                let detail = format!("could not register {quake_shortcut}: {e}");
                #[cfg(windows)]
                {
                    log::line(&config_dir, &format!("FATAL: {detail}"));
                    show_startup_error(&detail, &quake_shortcut, &config_dir.join("app.log"));
                    // Persist a possible first-run migration before
                    // exiting; no PTYs exist yet.
                    app.state::<AppState>().config.flush();
                    std::process::exit(1);
                }
                #[cfg(not(windows))]
                {
                    log::line(
                        &config_dir,
                        &format!("WARN: {detail}; forcing the window visible so the app stays reachable"),
                    );
                    force_visible = true;
                }
            }
            else {
                *app.state::<AppState>()
                    .registered_shortcut
                    .lock()
                    .unwrap_or_else(|e| e.into_inner()) = quake_shortcut.clone();
            }

            // Built here, not in `tauri.conf.json`: config windows
            // are created after the setup hook, too late for bounds.
            let mut window_builder = WebviewWindowBuilder::new(
                app.handle(),
                WINDOW_LABEL,
                WebviewUrl::App("index.html".into()),
            )
            .title("FlexTerm")
            .decorations(false)
            // Let the CSS bottom inset/radii reveal the desktop; no
            // opaque window/webview background.
            .transparent(true)
            // Windows workaround for the white flash transparent
            // windows show on `show()`.
            .no_redirection_bitmap(true)
            .shadow(false)
            .skip_taskbar(true)
            // No system move/resize: dropping WS_THICKFRAME also
            // disables Aero-Snap (Win+Arrow/drag-to-edge), while
            // programmatic `set_size`/`set_position`/`maximize` still
            // work.
            .resizable(false)
            .visible(false)
            .focused(true);
            // Native drag-drop stays enabled: it supplies real file
            // paths for OS drops via `tauri://drag-drop`, which
            // WebView2's HTML5 DnD does not (empty `text/uri-list`).
            if webgl_flag {
                window_builder =
                    window_builder.initialization_script("window.__FLEXTERM_WEBGL__ = true;");
            }
            #[cfg(target_os = "linux")]
            {
                // Tao's 800×600 fallback becomes a fixed-size GTK floor.
                window_builder = window_builder.inner_size(1.0, 1.0);
            }
            let window = window_builder.build()?;

            #[cfg(target_os = "linux")]
            {
                use gtk::prelude::WidgetExt;
                // Clear WebKitGTK's natural minimum before restoring bounds.
                window.with_webview(|webview| {
                    webview.inner().set_size_request(1, 1);
                })?;
            }

            // Block Win+Up maximize (Win+Down still minimizes); see
            // `window::no_maximize`. The top-bar button uses
            // `ShowWindow`, not `WM_SYSCOMMAND`, so it is unaffected.
            #[cfg(windows)]
            match window.hwnd() {
                Ok(hwnd) => {
                    if !window::no_maximize::block_shell_maximize(hwnd) {
                        eprintln!("WARN: maximize-block subclass was refused by comctl32");
                    }
                }
                Err(e) => eprintln!("WARN: no window hwnd for the maximize block: {e}"),
            }

            // Size before position, to avoid a visible reflow.
            let bounds = window::bounds::resolve_saved(&window, &app.state::<AppState>().config);
            let _ = window.set_size(PhysicalSize::new(bounds.width, bounds.height));
            let _ = window.set_position(PhysicalPosition::new(bounds.x, bounds.y));

            // `hidden` survives only when the shortcut registered
            // cleanly; a dead shortcut would make the window
            // unreachable.
            if !hidden || force_visible || has_open_requests {
                let _ = window.show();
                let _ = window.set_focus();
                // EWMH activation on a thread: `setup` is on the main
                // thread, where the XID retry would sleep before the
                // pending `show()` is processed.
                #[cfg(target_os = "linux")]
                {
                    let win = window.clone();
                    std::thread::spawn(move || window::activate::activate(&win));
                }
            }

            // Tray creation is non-fatal: log and carry on.
            match build_tray(app) {
                Ok(()) => log::line(
                    &config_dir,
                    if cfg!(target_os = "linux") {
                        "tray: created (linux-ksni)"
                    } else {
                        "tray: created"
                    },
                ),
                Err(e) => log::line(&config_dir, &format!("tray: FAILED to create: {e}")),
            }

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::terminal::create_terminal,
            commands::terminal::write_terminal,
            commands::terminal::resize_terminal,
            commands::terminal::close_terminal,
            commands::terminal::pty_data_ack,
            commands::terminal::get_terminal_cwd,
            commands::terminal::get_terminal_metadata,
            commands::history::save_terminal_history,
            commands::history::load_terminal_history,
            commands::history::delete_terminal_history,
            commands::clipboard::read_clipboard_text,
            commands::clipboard::write_clipboard_text,
            commands::files::read_text_file,
            commands::files::write_text_file,
            commands::files::reveal_file_in_explorer,
            commands::files::open_path_in_explorer,
            commands::files::get_file_mtime,
            commands::files::watch_file_mtime,
            commands::files::unwatch_file_mtime,
            commands::shells::get_available_shells,
            commands::shells::get_custom_shells,
            commands::shells::save_shells,
            commands::layout::save_layout,
            commands::layout::load_layout,
            commands::presets::list_presets,
            commands::presets::save_preset,
            commands::presets::delete_preset,
            commands::settings::get_settings,
            commands::settings::save_settings,
            commands::settings::set_quake_shortcut,
            commands::settings::adjust_quake_height,
            commands::window::window_control,
            commands::window::confirm_app_close,
            cli::take_pending_opens_cmd,
        ]);

    // Debug-only tauri-pilot bridge (named-pipe JSON-RPC for the
    // CLI/MCP server); the plugin is a no-op in release.
    #[cfg(debug_assertions)]
    let builder = builder.plugin(tauri_plugin_pilot::init());

    builder
        .build(tauri::generate_context!())
        .expect("error while running tauri application")
        .run(|app, event| {
            let Some(state) = app.try_state::<AppState>() else {
                return;
            };

            match event {
                RunEvent::WindowEvent { label, event, .. } if label == WINDOW_LABEL => {
                    match event {
                        WindowEvent::CloseRequested { api, .. } => {
                            // Every close path lands here. Hold it
                            // until the renderer guards dirty buffers
                            // and calls `confirm_app_close`; the
                            // prevent + emit must be synchronous.
                            if state.close_confirmed.load(Ordering::SeqCst) {
                                return;
                            }
                            api.prevent_close();
                            if let Err(e) = app.emit_to(WINDOW_LABEL, "app-close-requested", ()) {
                                log::line(
                                    &state.log_dir,
                                    &format!("WARN: app-close-requested emit failed: {e}"),
                                );
                            }
                        }
                        WindowEvent::Focused(focused) => {
                            state.focused.store(focused, Ordering::SeqCst);
                        }
                        // Mid-slide geometry must not reach config: the
                        // animation thread saves the final position itself.
                        WindowEvent::Resized(_) | WindowEvent::Moved(_)
                            if !state.quake.animating.load(Ordering::SeqCst) =>
                        {
                            if let Some(window) = app.get_webview_window(WINDOW_LABEL) {
                                window::bounds::save(&window, &state.config);
                            }
                        }
                        // Tauri does not exit when the last window goes away
                        // on Windows; `window_control("close")` relies on this
                        // — tear PTYs down and exit.
                        WindowEvent::Destroyed if app.webview_windows().is_empty() => {
                            // Capture cwds before the shells die.
                            capture_terminal_cwds(&state);
                            state.terminals.close_all();
                            // SIGKILL session survivors (Unix only).
                            sweep_sessions(&state);
                            state.config.flush();
                            app.exit(0);
                        }
                        _ => {}
                    }
                }
                RunEvent::ExitRequested { .. } => {
                    // Kill the shells, then let the process go (PTY
                    // threads are not joined; exiting closes their
                    // handles). Capture cwds first (guarded).
                    capture_terminal_cwds(&state);
                    state.terminals.close_all();
                    // After PTYs close, SIGKILL session survivors (Unix).
                    sweep_sessions(&state);
                    state.config.flush();
                }
                RunEvent::Exit => {
                    // Last-chance cwd capture (guarded no-op otherwise).
                    capture_terminal_cwds(&state);
                    // Close any PTYs left open (idempotent).
                    state.terminals.close_all();
                    // Last-chance session sweep (Unix, idempotent).
                    sweep_sessions(&state);
                    state.config.flush();
                }
                _ => {}
            }
        });
}

#[cfg(all(test, target_os = "linux"))]
mod tests {
    use super::*;

    #[test]
    fn wayland_session_detects_wayland_case_insensitively() {
        assert!(wayland_session(Some("wayland")));
        assert!(wayland_session(Some("Wayland")));
        assert!(wayland_session(Some("WAYLAND")));
        assert!(wayland_session(Some("  wayland  ")));
    }

    #[test]
    fn wayland_session_passes_other_sessions() {
        assert!(!wayland_session(Some("x11")));
        assert!(!wayland_session(Some("tty")));
        assert!(!wayland_session(Some("")));
        assert!(!wayland_session(None));
    }
}
