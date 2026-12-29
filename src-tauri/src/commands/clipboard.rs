//! `read_clipboard_text` / `write_clipboard_text`. The
//! web clipboard APIs are unreliable here (`readText()` hangs in
//! WebView2, `execCommand('paste')` is blocked), so paste goes through
//! the OS clipboard into xterm's `paste()`. Windows uses Win32 directly;
//! Linux uses arboard's X11 backend. Linux keeps one process-wide
//! `Clipboard` (the copying process owns the X11 selection and must
//! stay alive to serve pastes) and bounds each operation with
//! `CLIPBOARD_TIMEOUT` on a worker thread.

// Only the Linux worker thread (and its tests) uses `Duration`.
#[cfg(any(target_os = "linux", test))]
use std::time::Duration;

use serde_json::Value;

use super::{err, ok};

/// CF_UNICODETEXT (13); hardcoded to avoid the `Win32_System_Ole` feature.
#[cfg(windows)]
const CF_UNICODETEXT: u32 = 13;

/// Bound for a Linux clipboard operation (shorter than arboard's ~4 s
/// internal timeout, so this is what the renderer experiences).
#[cfg(target_os = "linux")]
const CLIPBOARD_TIMEOUT: Duration = Duration::from_millis(3_000);

/// `{success:true, text}` or `{success:false, error}` — never rejects.
#[tauri::command]
pub async fn read_clipboard_text() -> Value {
    match tauri::async_runtime::spawn_blocking(read_clipboard_text_inner)
        .await
        .unwrap_or_else(|_| Err("clipboard worker thread failed".to_owned()))
    {
        Ok(text) => ok(&[("text", Value::String(text))]),
        Err(e) => err(e),
    }
}

/// `{success:true}` or `{success:false, error}` — never rejects. `text`
/// by value: the Linux worker thread needs an owned copy.
#[tauri::command]
pub async fn write_clipboard_text(text: String) -> Value {
    match tauri::async_runtime::spawn_blocking(move || write_clipboard_text_inner(&text))
        .await
        .unwrap_or_else(|_| Err("clipboard worker thread failed".to_owned()))
    {
        Ok(()) => ok(&[]),
        Err(e) => err(e),
    }
}

// Windows (Win32, CF_UNICODETEXT)

#[cfg(windows)]
fn read_clipboard_text_inner() -> Result<String, String> {
    use windows::Win32::Foundation::HGLOBAL;
    use windows::Win32::System::DataExchange::{
        CloseClipboard, GetClipboardData, IsClipboardFormatAvailable, OpenClipboard,
    };
    use windows::Win32::System::Memory::{GlobalLock, GlobalSize, GlobalUnlock};

    // SAFETY: clipboard access on the calling thread.
    unsafe {
        OpenClipboard(None).map_err(|e| format!("OpenClipboard: {e}"))?;
        // Close even on error paths, so the clipboard is not left locked.
        let result = (|| {
            if IsClipboardFormatAvailable(CF_UNICODETEXT).is_err() {
                return Err("clipboard is empty or contains no text".to_owned());
            }
            let handle =
                GetClipboardData(CF_UNICODETEXT).map_err(|e| format!("GetClipboardData: {e}"))?;
            let handle = HGLOBAL(handle.0);
            let ptr = GlobalLock(handle);
            if ptr.is_null() {
                return Err("GlobalLock failed on clipboard data".to_owned());
            }
            // Scan for the trailing NUL anyway: `GlobalSize` may lie.
            let max_len = GlobalSize(handle) / 2;
            let slice = std::slice::from_raw_parts(ptr as *const u16, max_len);
            let end = slice.iter().position(|&c| c == 0).unwrap_or(slice.len());
            let text = String::from_utf16_lossy(&slice[..end]);
            let _ = GlobalUnlock(handle);
            Ok(text)
        })();
        let _ = CloseClipboard();
        result
    }
}

#[cfg(windows)]
fn write_clipboard_text_inner(text: &str) -> Result<(), String> {
    use windows::Win32::Foundation::{GlobalFree, HANDLE};
    use windows::Win32::System::DataExchange::{
        CloseClipboard, EmptyClipboard, OpenClipboard, SetClipboardData,
    };
    use windows::Win32::System::Memory::{GlobalAlloc, GlobalLock, GlobalUnlock, GMEM_MOVEABLE};

    // `SetClipboardData` takes ownership on success; on failure
    // ownership stays with us, so free the block.
    unsafe {
        OpenClipboard(None).map_err(|e| format!("OpenClipboard: {e}"))?;
        let result = (|| {
            EmptyClipboard().map_err(|e| format!("EmptyClipboard: {e}"))?;
            let mut utf16: Vec<u16> = text.encode_utf16().collect();
            utf16.push(0);
            let h = GlobalAlloc(GMEM_MOVEABLE, utf16.len() * 2)
                .map_err(|e| format!("GlobalAlloc: {e}"))?;
            let ptr = GlobalLock(h) as *mut u16;
            if ptr.is_null() {
                let _ = GlobalFree(Some(h));
                return Err("GlobalLock failed on clipboard data".to_owned());
            }
            std::ptr::copy_nonoverlapping(utf16.as_ptr(), ptr, utf16.len());
            let _ = GlobalUnlock(h);
            if let Err(e) = SetClipboardData(CF_UNICODETEXT, Some(HANDLE(h.0))) {
                let _ = GlobalFree(Some(h));
                return Err(format!("SetClipboardData: {e}"));
            }
            Ok(())
        })();
        let _ = CloseClipboard();
        result
    }
}

// Linux (arboard, X11 backend, process-wide owner, bounded worker thread)

#[cfg(target_os = "linux")]
fn read_clipboard_text_inner() -> Result<String, String> {
    run_with_timeout(CLIPBOARD_TIMEOUT, || {
        linux_with_clipboard(|clipboard| clipboard.get_text().map_err(map_arboard_error))
    })
}

#[cfg(target_os = "linux")]
fn write_clipboard_text_inner(text: &str) -> Result<(), String> {
    let owned = text.to_owned();
    run_with_timeout(CLIPBOARD_TIMEOUT, move || {
        linux_with_clipboard(|clipboard| clipboard.set_text(owned).map_err(map_arboard_error))
    })
}

/// The one process-wide arboard handle: dropping a per-command handle
/// would lose X11 `CLIPBOARD` ownership immediately. The `Option`
/// lets a failed first connection retry on the next command.
#[cfg(target_os = "linux")]
fn linux_clipboard() -> &'static std::sync::Mutex<Option<arboard::Clipboard>> {
    static CLIPBOARD: std::sync::OnceLock<std::sync::Mutex<Option<arboard::Clipboard>>> =
        std::sync::OnceLock::new();
    CLIPBOARD.get_or_init(|| std::sync::Mutex::new(None))
}

/// Run `op` against the shared clipboard, holding the mutex so concurrent
/// commands serialize on arboard's single X11 connection.
#[cfg(target_os = "linux")]
fn linux_with_clipboard<T>(
    op: impl FnOnce(&mut arboard::Clipboard) -> Result<T, String>,
) -> Result<T, String> {
    let mut guard = linux_clipboard()
        .lock()
        .map_err(|_| "clipboard lock is poisoned".to_owned())?;
    if guard.is_none() {
        *guard = arboard::Clipboard::new().ok();
        if guard.is_none() {
            return Err("could not connect to the X11 clipboard".to_owned());
        }
    }
    op(guard.as_mut().expect("clipboard initialised above"))
}

/// Map arboard errors to the same wording as the Windows path where
/// meanings match (e.g. empty clipboard).
#[cfg(target_os = "linux")]
fn map_arboard_error(error: arboard::Error) -> String {
    match error {
        arboard::Error::ContentNotAvailable => "clipboard is empty or contains no text".to_owned(),
        arboard::Error::ClipboardOccupied => "clipboard is busy".to_owned(),
        other => format!("clipboard error: {other}"),
    }
}

// Other platforms: compile-only stubs

#[cfg(not(any(windows, target_os = "linux")))]
fn read_clipboard_text_inner() -> Result<String, String> {
    Err("clipboard is not supported on this platform".to_owned())
}

#[cfg(not(any(windows, target_os = "linux")))]
fn write_clipboard_text_inner(_text: &str) -> Result<(), String> {
    Err("clipboard is not supported on this platform".to_owned())
}

// Bounded worker thread

/// Run `op` on a detached worker thread, waiting at most `timeout`. A
/// stuck `op` yields a timeout error; the detached worker must itself
/// be internally bounded (arboard's read timeout is).
#[cfg(any(target_os = "linux", test))]
fn run_with_timeout<T, F>(timeout: Duration, op: F) -> Result<T, String>
where
    T: Send + 'static,
    F: FnOnce() -> Result<T, String> + Send + 'static,
{
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let _ = tx.send(op());
    });
    match rx.recv_timeout(timeout) {
        Ok(result) => result,
        Err(std::sync::mpsc::RecvTimeoutError::Timeout) => Err(format!(
            "clipboard operation timed out after {} ms",
            timeout.as_millis()
        )),
        Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => {
            Err("clipboard worker thread ended without a result".to_owned())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Instant;

    #[test]
    fn run_with_timeout_returns_success_and_error() {
        assert_eq!(run_with_timeout(Duration::from_secs(1), || Ok(42)), Ok(42));
        let err_result: Result<i32, String> =
            run_with_timeout(Duration::from_secs(1), || Err("boom".to_owned()));
        assert_eq!(err_result, Err("boom".to_owned()));
    }

    #[test]
    fn run_with_timeout_times_out_instead_of_blocking() {
        let started = Instant::now();
        let result: Result<(), String> = run_with_timeout(Duration::from_millis(25), || {
            std::thread::sleep(Duration::from_millis(300));
            Ok(())
        });
        let elapsed = started.elapsed();
        assert!(result.is_err(), "{result:?}");
        assert!(result.unwrap_err().contains("timed out"));
        // Must not wait for the 300 ms worker; slack for loaded CI.
        assert!(elapsed < Duration::from_millis(250), "elapsed: {elapsed:?}");
    }
}

#[cfg(all(test, target_os = "linux"))]
mod linux_tests {
    use super::*;

    #[test]
    fn maps_empty_clipboard_like_windows() {
        assert_eq!(
            map_arboard_error(arboard::Error::ContentNotAvailable),
            "clipboard is empty or contains no text"
        );
    }

    #[test]
    fn maps_other_arboard_errors_to_a_descriptive_message() {
        assert_eq!(
            map_arboard_error(arboard::Error::ClipboardOccupied),
            "clipboard is busy"
        );
        assert!(
            map_arboard_error(arboard::Error::ConversionFailure).starts_with("clipboard error:")
        );
        assert!(map_arboard_error(arboard::Error::Unknown {
            description: "no X server".to_owned(),
        })
        .contains("no X server"));
    }
}

#[cfg(all(test, windows))]
mod windows_tests {
    use super::*;
    use windows::Win32::Foundation::HANDLE;
    use windows::Win32::System::DataExchange::{
        CloseClipboard, EmptyClipboard, OpenClipboard, SetClipboardData,
    };
    use windows::Win32::System::Memory::{GlobalAlloc, GlobalLock, GlobalUnlock, GMEM_MOVEABLE};

    /// The Windows clipboard is process-wide: parallel tests can close
    /// each other's handle, so serialize them. Poisoning is ignored so
    /// one panic does not hide the other test.
    static CLIPBOARD_TEST_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

    #[test]
    fn round_trips_text_through_the_win32_clipboard() {
        let _guard = CLIPBOARD_TEST_LOCK
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        let probe = "F3 clipboard probe\r\nsecond line";
        // SAFETY: single-threaded test, standard clipboard sequence.
        unsafe {
            OpenClipboard(None).expect("open clipboard");
            EmptyClipboard().expect("empty clipboard");
            let mut utf16: Vec<u16> = probe.encode_utf16().collect();
            utf16.push(0);
            let bytes = utf16.len() * 2;
            let h = GlobalAlloc(GMEM_MOVEABLE, bytes).expect("alloc clipboard block");
            let ptr = GlobalLock(h) as *mut u16;
            assert!(!ptr.is_null());
            std::ptr::copy_nonoverlapping(utf16.as_ptr(), ptr, utf16.len());
            let _ = GlobalUnlock(h);
            SetClipboardData(CF_UNICODETEXT, Some(HANDLE(h.0))).expect("set clipboard");
            CloseClipboard().expect("close clipboard");
        }
        assert_eq!(read_clipboard_text_inner().unwrap(), probe);
    }

    #[test]
    fn write_then_read_round_trips_through_write_clipboard_text() {
        let _guard = CLIPBOARD_TEST_LOCK
            .lock()
            .unwrap_or_else(|e| e.into_inner());
        let probe = "copy via write_clipboard_text\r\nsecond line";
        assert!(write_clipboard_text_inner(probe).is_ok());
        let v = read_clipboard_text_inner().unwrap();
        assert_eq!(v, probe);
    }
}
