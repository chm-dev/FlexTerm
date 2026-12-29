//! Linux window activation via an EWMH `_NET_ACTIVE_WINDOW` client
//! message: tao's `set_focus` (`gtk_window_present_with_time`) is denied
//! by Muffin's focus-stealing prevention, so the window maps but never
//! becomes active. The message uses the app window's XID as `window`
//! (not the root — Muffin ignores it otherwise), format 32,
//! `data.l[0] = 2` (pager), mask `SubstructureRedirect|SubstructureNotify`,
//! and must be synchronised (a `GetInputFocus` round-trip) before the
//! connection closes, or the activation is lost. `is_active` reads the
//! same root property because `WindowEvent::Focused` can lag or be missed.

use tauri::WebviewWindow;

/// Give `window` real keyboard focus, safe from any worker thread (the
/// XID lookup is dispatched to the main thread). Do not call it from the
/// main thread before the window is realized: the XID retry sleeps on
/// the calling thread and would stall the loop processing `show()`.
pub fn activate(window: &WebviewWindow) {
    #[cfg(target_os = "linux")]
    linux::activate(window);
    #[cfg(not(target_os = "linux"))]
    let _ = window;
}

/// Whether `window` is the window manager's active window, read from
/// X11 `_NET_ACTIVE_WINDOW` instead of the focus event stream, which can
/// lag by seconds or be missed while the main loop is busy. `None` when
/// unreadable (Wayland, connection error, not realized); always `None`
/// off Linux.
pub fn is_active(window: &WebviewWindow) -> Option<bool> {
    #[cfg(target_os = "linux")]
    {
        linux::is_active(window)
    }
    #[cfg(not(target_os = "linux"))]
    {
        let _ = window;
        None
    }
}

#[cfg(target_os = "linux")]
mod linux {
    use std::time::Duration;

    use tauri::{Manager, WebviewWindow};

    /// How long to keep looking for the window's XID before giving up:
    /// `show()` only *queues* the map on the main thread, so the GDK window
    /// may not exist yet when a toggle calls us right after it.
    const XID_RETRY_ATTEMPTS: u32 = 20;
    const XID_RETRY_DELAY: Duration = Duration::from_millis(20);

    pub(super) fn activate(window: &WebviewWindow) {
        let log_dir = window
            .app_handle()
            .path()
            .app_config_dir()
            .unwrap_or_else(|_| std::env::temp_dir());

        let xid = match window_xid(window) {
            WindowXid::Found(xid) => xid,
            WindowXid::NotX11(e) => {
                warn(&log_dir, &format!("activate: {e}"));
                return;
            }
            WindowXid::Exhausted => {
                warn(
                    &log_dir,
                    "activate: no X11 window id after retries; window not activated",
                );
                return;
            }
            WindowXid::Failed(e) => {
                warn(&log_dir, &format!("activate: {e}"));
                return;
            }
        };

        if let Err(e) = send_active_window_message(xid) {
            warn(
                &log_dir,
                &format!("activate: _NET_ACTIVE_WINDOW failed for window {xid:#x}: {e}"),
            );
        }
    }

    fn warn(log_dir: &std::path::Path, message: &str) {
        crate::log::line(log_dir, &format!("WARN: {message}"));
    }

    enum WindowXid {
        Found(u32),
        /// The GTK window exists but is not an X11 window (Wayland session).
        NotX11(String),
        /// Still no realized GDK window after the retry budget.
        Exhausted,
        /// A permanent error (window gone, IPC refused, ...).
        Failed(String),
    }

    /// Single XID lookup on the GTK main thread: `gtk_window()` marshals
    /// there, but its GTK/GDK objects must not be touched off it, so the
    /// whole lookup runs inside `run_on_main_thread` and only a `u32`
    /// (or error kind) escapes. The retry sleep stays on the caller.
    fn xid_on_main_thread(window: &WebviewWindow) -> LookupOutcome {
        use gtk::glib::object::Cast;
        use gtk::prelude::WidgetExt;

        #[derive(Clone)]
        enum Lookup {
            Found(u32),
            NotRealized,
            NotX11,
            Failed(String),
        }

        let (tx, rx) = std::sync::mpsc::channel::<Lookup>();
        let win = window.clone();
        let dispatched = window.run_on_main_thread(move || {
            let lookup = match win.gtk_window() {
                Ok(gtk_window) => match gtk_window.window() {
                    Some(gdk_window) => match gdk_window.downcast_ref::<gdkx11::X11Window>() {
                        Some(x11_window) => Lookup::Found(x11_window.xid() as u32),
                        None => Lookup::NotX11,
                    },
                    None => Lookup::NotRealized,
                },
                Err(e) => Lookup::Failed(format!("gtk_window: {e}")),
            };
            let _ = tx.send(lookup);
        });
        match (dispatched, rx.recv_timeout(Duration::from_secs(1))) {
            (Ok(()), Ok(Lookup::Found(xid))) => LookupOutcome::Found(xid),
            (Ok(()), Ok(Lookup::NotRealized)) => LookupOutcome::NotRealized,
            (Ok(()), Ok(Lookup::NotX11)) => LookupOutcome::NotX11,
            (Ok(()), Ok(Lookup::Failed(e))) => LookupOutcome::Failed(e),
            (Ok(()), Err(_)) => LookupOutcome::Failed("main-thread XID lookup timed out".into()),
            (Err(e), _) => LookupOutcome::Failed(format!("run_on_main_thread: {e}")),
        }
    }

    enum LookupOutcome {
        Found(u32),
        NotRealized,
        NotX11,
        Failed(String),
    }

    /// The window's X11 id, retrying briefly while a queued `show()` has
    /// not mapped it yet. The sleep runs on the calling thread, so a
    /// worker caller never stalls the main loop.
    fn window_xid(window: &WebviewWindow) -> WindowXid {
        for attempt in 0..XID_RETRY_ATTEMPTS {
            match xid_on_main_thread(window) {
                LookupOutcome::Found(xid) => return WindowXid::Found(xid),
                LookupOutcome::NotX11 => {
                    return WindowXid::NotX11(
                        "GDK window is not an X11 window (Wayland session?)".into(),
                    );
                }
                LookupOutcome::Failed(e) => return WindowXid::Failed(e),
                LookupOutcome::NotRealized => {
                    if attempt + 1 < XID_RETRY_ATTEMPTS {
                        std::thread::sleep(XID_RETRY_DELAY);
                        continue;
                    }
                    return WindowXid::Exhausted;
                }
            }
        }
        WindowXid::Exhausted
    }

    /// X11 counterpart of [`super::is_active`]: compare `_NET_ACTIVE_WINDOW`
    /// on the root with this window's XID. `None` when the XID or the
    /// property cannot be read, so the caller can fall back.
    pub(super) fn is_active(window: &WebviewWindow) -> Option<bool> {
        let log_dir = window
            .app_handle()
            .path()
            .app_config_dir()
            .unwrap_or_else(|_| std::env::temp_dir());
        let xid = match window_xid(window) {
            WindowXid::Found(xid) => xid,
            WindowXid::NotX11(e) => {
                warn(&log_dir, &format!("is_active: {e}"));
                return None;
            }
            WindowXid::Exhausted => {
                // Leave the decision to the caller's fallback.
                return None;
            }
            WindowXid::Failed(e) => {
                warn(&log_dir, &format!("is_active: {e}"));
                return None;
            }
        };
        match active_window() {
            Ok(Some(active)) => Some(active == xid),
            Ok(None) => Some(false),
            Err(e) => {
                warn(&log_dir, &format!("is_active: {e}"));
                None
            }
        }
    }

    /// Read `_NET_ACTIVE_WINDOW` from the root window (`None` when the
    /// property is missing or empty; a window manager always sets it once an
    /// active window exists).
    fn active_window() -> Result<Option<u32>, String> {
        use x11rb::connection::Connection;
        use x11rb::protocol::xproto::{AtomEnum, ConnectionExt as _};

        let (conn, screen) = x11rb::connect(None).map_err(|e| format!("x11rb connect: {e}"))?;
        let root = conn.setup().roots[screen].root;
        let atom = conn
            .intern_atom(false, b"_NET_ACTIVE_WINDOW")
            .map_err(|e| format!("intern_atom: {e}"))?
            .reply()
            .map_err(|e| format!("intern_atom reply: {e}"))?
            .atom;
        let reply = conn
            .get_property(false, root, atom, AtomEnum::WINDOW, 0, 1)
            .map_err(|e| format!("get_property: {e}"))?
            .reply()
            .map_err(|e| format!("get_property reply: {e}"))?;
        Ok(reply
            .value32()
            .and_then(|mut values| values.next())
            .filter(|&id| id != 0))
    }

    /// Send the EWMH `_NET_ACTIVE_WINDOW` message for `xid` (wire format
    /// in the module docs). Best-effort: errors are returned, never panicked.
    fn send_active_window_message(xid: u32) -> Result<(), String> {
        use x11rb::connection::Connection;
        use x11rb::protocol::xproto::{ClientMessageEvent, ConnectionExt as _, EventMask};

        let (conn, screen) = x11rb::connect(None).map_err(|e| format!("x11rb connect: {e}"))?;
        let root = conn.setup().roots[screen].root;
        let atom = conn
            .intern_atom(false, b"_NET_ACTIVE_WINDOW")
            .map_err(|e| format!("intern_atom: {e}"))?
            .reply()
            .map_err(|e| format!("intern_atom reply: {e}"))?
            .atom;

        // `window` = target XID (root is ignored), format 32, source 2.
        let event = ClientMessageEvent::new(32, xid, atom, [2, 0, 0, 0, 0]);
        // SubstructureRedirect | SubstructureNotify (0x180000) — the mask
        // `XSendEvent`/`wmctrl` use for EWMH root messages. `EventMask` has
        // no `BitOr`, so combine through `u32`.
        let event_mask = EventMask::from(
            u32::from(EventMask::SUBSTRUCTURE_REDIRECT) | u32::from(EventMask::SUBSTRUCTURE_NOTIFY),
        );
        conn.send_event(false, root, event_mask, event)
            .map_err(|e| format!("send_event: {e}"))?;
        conn.flush().map_err(|e| format!("flush: {e}"))?;
        // Round-trip (`GetInputFocus`, as x11rb's `sync()` does) so the
        // server processes the SendEvent before this connection closes.
        conn.get_input_focus()
            .map_err(|e| format!("sync: {e}"))?
            .reply()
            .map_err(|e| format!("sync reply: {e}"))?;
        Ok(())
    }
}
