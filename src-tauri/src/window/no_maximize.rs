//! Blocks Win+Up maximize on the main window: the shell sends
//! `WM_SYSCOMMAND`/`SC_MAXIMIZE`, which tao forwards to `DefWindowProc`;
//! `.maximizable(false)` only hides the caption button. Intercept it via a
//! comctl32 subclass (chaining through `DefSubclassProc`), not
//! `GWLP_WNDPROC` replacement — wry already subclasses this window that
//! way for webview resize/focus, and replacing it would break those.
//! The app's own maximize button goes through `ShowWindow`, not
//! `WM_SYSCOMMAND`, so it keeps working.

use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
use windows::Win32::UI::Shell::{DefSubclassProc, SetWindowSubclass};
use windows::Win32::UI::WindowsAndMessaging::{SC_MAXIMIZE, WM_SYSCOMMAND, WM_USER};

/// comctl32 subclass id for this hook. Must not collide with the other
/// subclasses on the same window — wry uses `WM_USER + 0x64` and `WM_USER + 0x66`.
const SUBCLASS_ID: usize = (WM_USER + 0x100) as usize;

unsafe extern "system" fn no_maximize_proc(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
    _uidsubclass: usize,
    _dwrefdata: usize,
) -> LRESULT {
    // Swallow WM_SYSCOMMAND/SC_MAXIMIZE; forward everything else down
    // the subclass chain (wry, then tao).
    if msg == WM_SYSCOMMAND && wparam.0 as u32 == SC_MAXIMIZE {
        return LRESULT(0);
    }
    DefSubclassProc(hwnd, msg, wparam, lparam)
}

/// Installs the maximize-block subclass on `hwnd`. Call once after the window
/// is created. Returns `false` if comctl32 refused the subclass, in which case
/// Win+Up will maximize the window as usual.
pub fn block_shell_maximize(hwnd: HWND) -> bool {
    unsafe { SetWindowSubclass(hwnd, Some(no_maximize_proc), SUBCLASS_ID, 0).as_bool() }
}
