//! `read_text_file` / `write_text_file` (roadmap F9): plain text I/O for
//! file-backed editor tabs, plus `reveal_file_in_explorer` (F15: the
//! editor's "Open File location" menu item reveals the bound file in
//! Windows Explorer / the Linux file manager), `open_path_in_explorer`
//! (terminal cwd: the context menu's "Open current path in Explorer" and
//! the status-bar folder icon open the terminal's working directory in the
//! file manager) and `get_file_mtime`
//! (F14: external-change detection — the renderer polls the bound file's
//! last-modified time to flag a tab whose file changed on disk after it
//! was opened).
//!
//! Why not `tauri-plugin-fs`: every command in this crate resolves to the
//! `{success, ...}` envelope and never rejects (plan §3.1) — plugin-fs
//! throws on I/O errors, which would break the renderer's un-caught call
//! convention — and its scope-based capability config would need a `**`
//! allow-rule to accept arbitrary user-picked paths, a broader grant than
//! these two narrow commands. `tauri-pilot ipc` drives both directly.
//!
//! Guards: empty/whitespace paths rejected, reads stat-checked (must be a
//! regular file, ≤ 20 MiB — Monaco is not a tool for 100 MB files), writes
//! create missing parent directories. UTF-8 only: `read_to_string` fails on
//! invalid UTF-8 (binary files), which surfaces as `{success:false}`.

use serde_json::Value;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Emitter, State};

use super::{err, ok};
use crate::state::AppState;

/// Read-side guard: refuse files larger than this (bytes).
const MAX_FILE_SIZE: u64 = 20 * 1024 * 1024;

#[tauri::command]
pub fn read_text_file(path: String) -> Value {
    let path = path.trim();
    if path.is_empty() {
        return err("empty path");
    }
    let p = Path::new(path);
    match std::fs::metadata(p) {
        Err(e) => return err(format!("cannot stat {path}: {e}")),
        Ok(m) if !m.is_file() => return err(format!("{path} is not a regular file")),
        Ok(m) if m.len() > MAX_FILE_SIZE => {
            return err(format!("{path} is larger than {MAX_FILE_SIZE} bytes"));
        }
        Ok(_) => {}
    }
    match std::fs::read_to_string(p) {
        Ok(content) => ok(&[("content", Value::String(content))]),
        Err(e) => err(format!("cannot read {path}: {e}")),
    }
}

/// Pure write (no AppState): extracted from the command so unit tests can
/// exercise it without a Tauri runtime and so the command can refresh the
/// mtime-watcher's baseline after a successful write (issue #55).
fn write_text_file_impl(path: String, content: String) -> Value {
    let path = path.trim();
    if path.is_empty() {
        return err("empty path");
    }
    let p = Path::new(path);
    if let Some(parent) = p.parent() {
        if !parent.as_os_str().is_empty() && !parent.exists() {
            if let Err(e) = std::fs::create_dir_all(parent) {
                return err(format!("cannot create {}: {e}", parent.display()));
            }
        }
    }
    match std::fs::write(p, content) {
        Ok(()) => ok(&[]),
        Err(e) => err(format!("cannot write {path}: {e}")),
    }
}

#[tauri::command]
pub fn write_text_file(state: State<'_, AppState>, path: String, content: String) -> Value {
    let result = write_text_file_impl(path.clone(), content);
    if result["success"] == Value::Bool(true) {
        // Issue #55: the app's own Save must not read as an external change.
        // Refresh the watcher's baseline to the just-written mtime so the
        // next poll tick emits nothing for this write; the renderer still
        // re-records its own baseline after Save (defence in depth).
        state.file_mtimes.note_written(&path);
    }
    result
}

/// F14: last-modified time of a file as milliseconds since the Unix epoch.
/// Guards mirror `read_text_file` (non-empty path, existing regular file) but
/// without the size cap — statting a huge file is harmless. Extracted from
/// `get_file_mtime` so the read + guards are unit-testable without Tauri.
fn file_mtime_ms(path: &str) -> Result<u64, String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err("empty path".to_owned());
    }
    let p = Path::new(trimmed);
    let m = std::fs::metadata(p).map_err(|e| format!("cannot stat {trimmed}: {e}"))?;
    if !m.is_file() {
        return Err(format!("{trimmed} is not a regular file"));
    }
    let modified = m
        .modified()
        .map_err(|e| format!("cannot read mtime of {trimmed}: {e}"))?;
    let millis = modified
        .duration_since(std::time::UNIX_EPOCH)
        .map_err(|e| format!("mtime of {trimmed} is before the Unix epoch: {e}"))?
        .as_millis();
    Ok(millis as u64)
}

/// F14: external-change detection for file-backed editor tabs. The renderer
/// records this mtime when a tab opens (and re-records it after the app's own
/// Save writes the file), then polls: a differing mtime means the file changed
/// on disk since the buffer was loaded, so the tab gets a star and closing it
/// asks for confirmation. Usual `{success,...}` envelope; a missing/unreadable
/// file resolves to `{success:false}` (the renderer treats that as "unknown",
/// never as a change, so a transient stat error cannot raise a false flag).
#[tauri::command]
pub fn get_file_mtime(path: String) -> Value {
    match file_mtime_ms(&path) {
        Ok(ms) => ok(&[("mtimeMs", Value::Number(serde_json::Number::from(ms)))]),
        Err(e) => err(e),
    }
}

/// Issue #55: push-based file-mtime tracking. The renderer used to poll
/// `get_file_mtime` every 3 s per mounted file-backed editor (54–63
/// req/min); mounted editors now subscribe via `watch_file_mtime` /
/// `unwatch_file_mtime` and a single watcher thread stats every watched
/// path at the same 3 s cadence, emitting `file-mtime-changed` only when
/// the mtime actually changes. Semantics are preserved: a stat failure
/// is "unknown" (never a change), the path key is the trimmed string
/// exactly as subscribed (no canonicalisation, so event paths match the
/// renderer's), and the renderer still compares against its own
/// baseline — the backend only reports facts. Reference counting lets
/// several mounted editors watch one path; the entry is dropped when
/// the last unsubscribes. `write_text_file` refreshes the baseline so
/// the app's own Save never emits. No OS watcher (inotify etc.): the
/// existing poll already has the exact semantics, and atomic-save /
/// network-fs hazards make OS events riskier (47-ipc.md).
pub const FILE_MTIME_CHANGED_EVENT: &str = "file-mtime-changed";

/// Same cadence as the renderer's old `MTIME_POLL_INTERVAL_MS` (3 s).
const FILE_MTIME_WATCH_INTERVAL: Duration = Duration::from_secs(3);

/// Payload of the `file-mtime-changed` event. Emitted at most once per
/// watcher tick per path, only when the stat succeeds and differs from
/// the last known value.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileMtimeChanged {
    pub path: String,
    pub mtime_ms: u64,
}

#[derive(Debug)]
struct FileMtimeEntry {
    /// Identity of this entry instance: assigned on creation, preserved
    /// across refcount bumps, discarded on removal. A poll pass
    /// snapshots it and applies its observations only to the *same*
    /// instance, so an unsubscribe + resubscribe mid-pass can never
    /// receive a stale observation meant for the previous instance.
    generation: u64,
    /// How many mounted editors watch this path.
    refs: u32,
    /// Last mtime observed (subscribe, a poll tick, or an own-save).
    /// `None` = never successfully statted yet; the first successful
    /// stat only records the baseline, it does not emit.
    last_known: Option<u64>,
}

/// Registry of watched file paths, shared by the subscribe commands and
/// the single watcher thread (started lazily on the first subscribe).
#[derive(Clone, Debug, Default)]
pub struct FileMtimeWatcher {
    entries: Arc<Mutex<std::collections::HashMap<String, FileMtimeEntry>>>,
    started: Arc<AtomicBool>,
    /// Monotonic source of entry generations (see `FileMtimeEntry`).
    next_generation: Arc<std::sync::atomic::AtomicU64>,
}

impl FileMtimeWatcher {
    pub fn new() -> Self {
        Self::default()
    }

    /// Subscribe to `path` (trimmed, verbatim key). Returns the current
    /// mtime when it can be statted, `None` when unknown — the renderer
    /// uses a non-null return as its initial baseline without a racing
    /// extra `get_file_mtime` call. Only an empty path errors. A repeat
    /// subscribe for an already-watched path only bumps the refcount; it
    /// does not reset `last_known` (a change since the first subscribe
    /// must still emit once for every subscriber).
    pub fn subscribe(&self, path: &str) -> Result<Option<u64>, String> {
        let trimmed = path.trim();
        if trimmed.is_empty() {
            return Err("empty path".to_owned());
        }
        let current = file_mtime_ms(trimmed).ok();
        let mut entries = self.entries.lock().unwrap();
        match entries.get_mut(trimmed) {
            Some(entry) => entry.refs = entry.refs.saturating_add(1),
            None => {
                let generation = self
                    .next_generation
                    .fetch_add(1, Ordering::SeqCst)
                    + 1;
                entries.insert(
                    trimmed.to_owned(),
                    FileMtimeEntry {
                        generation,
                        refs: 1,
                        last_known: current,
                    },
                );
            }
        }
        Ok(current)
    }

    /// Drop one subscription; the entry is removed when the last
    /// subscriber leaves. Idempotent: unknown/empty paths are a no-op,
    /// so a double unmount cleanup cannot error.
    pub fn unsubscribe(&self, path: &str) {
        let trimmed = path.trim();
        let mut entries = self.entries.lock().unwrap();
        let drop_entry = match entries.get_mut(trimmed) {
            Some(entry) if entry.refs > 1 => {
                entry.refs -= 1;
                false
            }
            Some(_) => true,
            None => return,
        };
        if drop_entry {
            entries.remove(trimmed);
        }
    }

    /// One poll pass over all watched paths: snapshot each entry's
    /// `(generation, last_known)`, stat each (outside the lock), then
    /// record changes under the lock — but only for an entry whose
    /// generation *and* `last_known` are unchanged since the snapshot.
    /// That drops stale observations when a path was unsubscribed and
    /// re-subscribed mid-pass (the new entry baselined on the current
    /// mtime must not receive the old pass's pre-change value and emit
    /// it as a false external change), and when an own-save refreshed
    /// the baseline mid-pass. A skipped observation is not lost: the
    /// next tick sees the current value. A successful stat differing
    /// from a *known* previous value emits exactly one change; the
    /// first successful stat only establishes the baseline; a failed
    /// stat leaves `last_known` untouched (unknown ≠ change).
    pub fn poll_once(&self, stat: &dyn Fn(&str) -> Result<u64, String>) -> Vec<FileMtimeChanged> {
        let snapshot: Vec<(String, u64, Option<u64>)> = self
            .entries
            .lock()
            .unwrap()
            .iter()
            .map(|(path, entry)| (path.clone(), entry.generation, entry.last_known))
            .collect();
        let observed: Vec<(String, u64, Option<u64>, Option<u64>)> = snapshot
            .iter()
            .map(|(path, generation, last_known)| {
                (path.clone(), *generation, *last_known, stat(path).ok())
            })
            .collect();
        let mut entries = self.entries.lock().unwrap();
        let mut changes = Vec::new();
        for (path, generation, snap_last_known, current) in observed {
            let Some(entry) = entries.get_mut(&path) else {
                continue; // removed mid-pass: skip, never resurrect
            };
            if entry.generation != generation || entry.last_known != snap_last_known {
                continue; // entry instance or baseline changed mid-pass: stale
            }
            let Some(ms) = current else {
                continue; // stat failure: unknown, never a change
            };
            if entry.last_known.is_some() && entry.last_known != Some(ms) {
                changes.push(FileMtimeChanged {
                    path: path.clone(),
                    mtime_ms: ms,
                });
            }
            entry.last_known = Some(ms);
        }
        changes
    }

    /// Record the just-written mtime as the baseline after the app's
    /// own `write_text_file`, so that write never emits. No-op for
    /// unwatched paths or a failed stat. Generation-guarded like
    /// [`Self::poll_once`]: a resubscribe between the stat and the
    /// apply must not inherit this write's baseline.
    pub fn note_written(&self, path: &str) {
        let trimmed = path.trim();
        let Some(generation) = self
            .entries
            .lock()
            .unwrap()
            .get(trimmed)
            .map(|entry| entry.generation)
        else {
            return;
        };
        let Ok(ms) = file_mtime_ms(trimmed) else {
            return;
        };
        if let Some(entry) = self.entries.lock().unwrap().get_mut(trimmed) {
            if entry.generation == generation {
                entry.last_known = Some(ms);
            }
        }
    }

    /// Start the single watcher thread (idempotent; stays running for
    /// the app's life — one sleeping thread costs nothing, and exiting
    /// on empty would race a concurrent subscribe). Polls at
    /// [`FILE_MTIME_WATCH_INTERVAL`] and emits change-only events via
    /// `AppHandle` from this thread.
    pub fn ensure_started(&self, app: &AppHandle) {
        if self.started.swap(true, Ordering::SeqCst) {
            return;
        }
        let watcher = self.clone();
        let app = app.clone();
        let _ = std::thread::Builder::new()
            .name("file-mtime-watcher".to_owned())
            .spawn(move || loop {
                for change in watcher.poll_once(&|p| file_mtime_ms(p)) {
                    let _ = app.emit(FILE_MTIME_CHANGED_EVENT, change);
                }
                std::thread::sleep(FILE_MTIME_WATCH_INTERVAL);
            });
    }

    #[cfg(test)]
    fn len(&self) -> usize {
        self.entries.lock().unwrap().len()
    }
}

/// Subscribe a mounted file-backed editor to push mtime changes.
/// Returns `{success:true, mtimeMs}` with the current mtime (or
/// `mtimeMs:null` when it cannot be statted yet) so the renderer can
/// baseline immediately; afterwards `file-mtime-changed` events carry
/// `{path, mtimeMs}` on change only.
#[tauri::command]
pub fn watch_file_mtime(app: AppHandle, state: State<'_, AppState>, path: String) -> Value {
    match state.file_mtimes.subscribe(&path) {
        Ok(mtime) => {
            state.file_mtimes.ensure_started(&app);
            ok(&[(
                "mtimeMs",
                match mtime {
                    Some(ms) => Value::Number(serde_json::Number::from(ms)),
                    None => Value::Null,
                },
            )])
        }
        Err(e) => err(e),
    }
}

/// Drop one `watch_file_mtime` subscription (editor unmount / Save As
/// rebind). Idempotent; `{success:true}` even for unknown paths.
#[tauri::command]
pub fn unwatch_file_mtime(state: State<'_, AppState>, path: String) -> Value {
    state.file_mtimes.unsubscribe(&path);
    ok(&[])
}

/// F15 guard: non-empty path that stats as an existing regular file.
/// Mirrors `read_text_file`'s guards minus the size cap — revealing a
/// large file in Explorer is harmless. Extracted from
/// `reveal_file_in_explorer` so the validation is unit-testable without
/// spawning Explorer (a real window would open under `cargo test`).
fn validate_reveal_path(path: &str) -> Result<std::path::PathBuf, String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err("empty path".to_owned());
    }
    let p = std::path::Path::new(trimmed);
    match std::fs::metadata(p) {
        Err(e) => Err(format!("cannot stat {trimmed}: {e}")),
        Ok(m) if !m.is_file() => Err(format!("{trimmed} is not a regular file")),
        Ok(_) => Ok(p.to_path_buf()),
    }
}

/// F15: reveal a file in the file manager (`explorer /select,<path>` on
/// Windows; `org.freedesktop.FileManager1.ShowItems` on Linux, falling
/// back to opening the parent directory), backing the editor's
/// "Open File location" menu item (file-backed tabs only — the renderer
/// hides the item for plain in-memory tabs).
///
/// Fire-and-forget: `explorer.exe` exits non-zero even on success, so the
/// exit status is never inspected; the only real failure is the shell
/// refusing to launch it (see `reveal_in_explorer`). On Linux the D-Bus
/// call is bounded by a worker thread (see `bounded_filemanager1_call`).
#[tauri::command]
pub fn reveal_file_in_explorer(path: String) -> Value {
    let p = match validate_reveal_path(&path) {
        Ok(p) => p,
        Err(e) => return err(e),
    };
    match reveal_in_explorer(&p) {
        Ok(()) => ok(&[]),
        Err(e) => err(e),
    }
}

/// Terminal cwd guard: non-empty path that stats as an existing directory.
/// Mirrors `validate_reveal_path` but for folders — a WSL terminal's Linux
/// cwd (`/home/…`) fails the `is_dir` stat on Windows, and the renderer
/// additionally filters non-Windows paths before calling (see
/// `src/platform/explorerPath.js`). Extracted from `open_path_in_explorer`
/// so the validation is unit-testable without spawning Explorer.
fn validate_explorer_dir_path(path: &str) -> Result<std::path::PathBuf, String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err("empty path".to_owned());
    }
    let p = std::path::Path::new(trimmed);
    match std::fs::metadata(p) {
        Err(e) => Err(format!("cannot stat {trimmed}: {e}")),
        Ok(m) if !m.is_dir() => Err(format!("{trimmed} is not a directory")),
        Ok(_) => Ok(p.to_path_buf()),
    }
}

/// Open a directory in the file manager (`explorer "<path>"` on Windows;
/// `org.freedesktop.FileManager1.ShowFolders` on Linux, falling back to
/// `xdg-open`), backing the terminal context menu's "Open current path in
/// Explorer" and the status-bar folder icon. Fire-and-forget like
/// `reveal_file_in_explorer`: `explorer.exe` exits non-zero even on
/// success, so the exit status is never inspected; the only real failure
/// is the shell refusing to launch it (see `shell_execute_explorer`).
/// On Linux the D-Bus call is bounded by a worker thread.
#[tauri::command]
pub fn open_path_in_explorer(path: String) -> Value {
    let p = match validate_explorer_dir_path(&path) {
        Ok(p) => p,
        Err(e) => return err(e),
    };
    match open_dir_in_explorer(&p) {
        Ok(()) => ok(&[]),
        Err(e) => err(e),
    }
}

/// Explorer's command-line parser only recognises backslash paths: a
/// quoted forward-slash parameter (`"C:/Users/…"`) is silently ignored and
/// Explorer falls back to its default folder — verified live 2026-12-22
/// (the cwd sources both emit forward slashes: PEB normalisation and OSC
/// 7), and `ShellExecuteW` still returns success, so the fallback is
/// invisible to the caller. `Path` preserves the caller's separators, so
/// normalise before handing the path to Explorer.
/// Compiled on every platform: only the Windows launch path calls it, but the
/// pure normalization stays unit-testable everywhere (issue #25).
#[cfg(any(windows, test))]
fn explorer_param_path(path: &Path) -> String {
    path.display().to_string().replace('/', "\\")
}

/// Launches Explorer via `ShellExecuteW` so the parameters reach
/// CreateProcess verbatim: the classic `explorer /select,"C:\dir\file.txt"`
/// form with the path quoted (spaces survive). `std::process::Command::arg`
/// would re-quote the whole argument (`"/select,\"…\""`), which Explorer's
/// command-line parser does not reliably accept. The plain folder form
/// passes the quoted path as the sole parameter.
#[cfg(windows)]
fn shell_execute_explorer(parameters: &str) -> Result<(), String> {
    use windows::Win32::UI::Shell::ShellExecuteW;
    use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
    use windows::core::PCWSTR;

    let wide: Vec<u16> = parameters.encode_utf16().chain(std::iter::once(0)).collect();
    let verb: Vec<u16> = "open".encode_utf16().chain(std::iter::once(0)).collect();
    let file: Vec<u16> = "explorer.exe".encode_utf16().chain(std::iter::once(0)).collect();

    // SAFETY: standard ShellExecuteW usage — null parent window, "open"
    // verb on an executable, per the Win32 API rules (shell32 docs). The
    // wide buffers outlive the call.
    let result = unsafe {
        ShellExecuteW(
            None,
            PCWSTR(verb.as_ptr()),
            PCWSTR(file.as_ptr()),
            PCWSTR(wide.as_ptr()),
            PCWSTR::null(),
            SW_SHOWNORMAL,
        )
    };
    // ShellExecuteW returns HINSTANCE (an opaque handle): the Win32 contract
    // is "> 32 means success, <= 32 is an error code" (e.g.
    // SE_ERR_FILE_NOT_FOUND = 2), so compare the pointer as an isize.
    let code = result.0 as isize;
    if code > 32 {
        Ok(())
    } else {
        Err(format!("explorer refused the request (code {code})"))
    }
}

#[cfg(windows)]
fn reveal_in_explorer(path: &Path) -> Result<(), String> {
    shell_execute_explorer(&format!("/select,\"{}\"", explorer_param_path(path)))
}

#[cfg(windows)]
fn open_dir_in_explorer(path: &Path) -> Result<(), String> {
    shell_execute_explorer(&format!("\"{}\"", explorer_param_path(path)))
}

#[cfg(not(any(windows, target_os = "linux")))]
fn reveal_in_explorer(_path: &Path) -> Result<(), String> {
    Err("revealing files in a file manager is only supported on Windows and Linux".to_owned())
}

#[cfg(not(any(windows, target_os = "linux")))]
fn open_dir_in_explorer(_path: &Path) -> Result<(), String> {
    Err("opening folders in a file manager is only supported on Windows and Linux".to_owned())
}

// ---------------------------------------------------------------------------
// Linux (org.freedesktop.FileManager1 over the session D-Bus, xdg-open
// fallback)
// ---------------------------------------------------------------------------
//
// Reveal must *select* the item, which `xdg-open <file>` cannot do (it
// opens the file itself), so Linux reveal goes through
// `FileManager1.ShowItems` first and only falls back to opening the
// parent directory when the D-Bus call fails (no session bus, no
// FileManager1 provider, method error, or the bounded wait expiring).
// Opening a directory may use either entry point; ShowFolders is tried
// first for symmetry and the same failure handling.
//
// The D-Bus call runs on a detached worker thread bounded by
// `FILE_MANAGER_TIMEOUT` (the clipboard piece's `run_with_timeout`
// pattern, duplicated here so `commands/clipboard.rs` stays untouched):
// a hung file manager must neither block the IPC caller nor the GTK/UI
// main thread. `zbus` (already locked at 5.19.0 via tauri) is used in
// blocking form — pure-Rust async-io transport, no extra runtime.

/// Bound for a FileManager1 D-Bus call. The bus daemon's own reply
/// timeout is far longer; this is what the caller actually waits.
#[cfg(target_os = "linux")]
const FILE_MANAGER_TIMEOUT: Duration = Duration::from_millis(5_000);

#[cfg(target_os = "linux")]
const FILE_MANAGER1_SERVICE: &str = "org.freedesktop.FileManager1";
#[cfg(target_os = "linux")]
const FILE_MANAGER1_PATH: &str = "/org/freedesktop/FileManager1";
#[cfg(target_os = "linux")]
const FILE_MANAGER1_INTERFACE: &str = "org.freedesktop.FileManager1";

/// Test/verification escape hatch: when set to a non-empty value other
/// than `0`, skip FileManager1 entirely and use the `xdg-open` fallback.
/// Lets the fallback be exercised live (e.g. with Nemo's FileManager1
/// service unavailable) without uninstalling anything.
#[cfg(target_os = "linux")]
const FORCE_XDG_OPEN_ENV: &str = "FLEXTERM_FILEMANAGER_FORCE_XDG_OPEN";

#[cfg(target_os = "linux")]
fn force_xdg_fallback_from_env_value(value: Option<&std::ffi::OsStr>) -> bool {
    match value {
        None => false,
        Some(v) => {
            let s = v.to_string_lossy();
            !s.is_empty() && s != "0"
        }
    }
}

#[cfg(target_os = "linux")]
fn force_xdg_fallback() -> bool {
    force_xdg_fallback_from_env_value(std::env::var_os(FORCE_XDG_OPEN_ENV).as_deref())
}

/// Which backend a Linux open/reveal should try first. Pure so the
/// force-fallback decision is unit-testable without touching the
/// process environment.
#[cfg(target_os = "linux")]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum FileManagerBackend {
    FileManager1,
    XdgOpen,
}

#[cfg(target_os = "linux")]
fn file_manager_backend(force_fallback: bool) -> FileManagerBackend {
    if force_fallback {
        FileManagerBackend::XdgOpen
    } else {
        FileManagerBackend::FileManager1
    }
}

/// Absolute form of `path`: canonicalised when possible (resolves
/// relative paths, `.`/`..` and symlinks — what a file manager should
/// display), otherwise the path joined onto the current directory.
#[cfg(target_os = "linux")]
fn absolute_path(path: &Path) -> std::path::PathBuf {
    if let Ok(canonical) = std::fs::canonicalize(path) {
        return canonical;
    }
    if path.is_absolute() {
        path.to_path_buf()
    } else {
        std::env::current_dir().unwrap_or_default().join(path)
    }
}

/// Directory a reveal should fall back to: the file's parent, or `/`
/// when the path has no usable parent (only reachable for a bare
/// relative name before canonicalisation).
#[cfg(target_os = "linux")]
fn reveal_parent_dir(path: &Path) -> std::path::PathBuf {
    path.parent()
        .filter(|p| !p.as_os_str().is_empty())
        .map(std::path::Path::to_path_buf)
        .unwrap_or_else(|| std::path::PathBuf::from("/"))
}

/// `file://` URI for an absolute path, percent-encoding every byte
/// outside the RFC 3986 unreserved set (`A-Z a-z 0-9 - _ . ~`) plus the
/// `/` separator — spaces become `%20`, non-ASCII becomes the UTF-8
/// bytes percent-encoded (e.g. `ü` → `%C3%BC`). Works on raw bytes, so
/// non-UTF-8 file names encode correctly too.
#[cfg(target_os = "linux")]
fn file_uri_for_path(path: &Path) -> String {
    use std::os::unix::ffi::OsStrExt;
    let mut uri = String::from("file://");
    for &byte in path.as_os_str().as_bytes() {
        match byte {
            b'/' | b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                uri.push(byte as char);
            }
            _ => uri.push_str(&format!("%{byte:02X}")),
        }
    }
    uri
}

/// Body for a FileManager1 `ShowItems`/`ShowFolders` call: the URIs and
/// an empty startup-notification id (valid per the freedesktop spec;
/// the app has no startup-id to hand off).
#[cfg(target_os = "linux")]
fn filemanager1_call_args(uris: &[String]) -> (Vec<String>, String) {
    (uris.to_vec(), String::new())
}

/// Argument vector for `xdg-open`: just the path. `xdg-open` takes a
/// plain path (not a `file://` URI) and dispatches to the default
/// handler for directories.
#[cfg(target_os = "linux")]
fn xdg_open_args(path: &Path) -> Vec<std::ffi::OsString> {
    vec![path.as_os_str().to_os_string()]
}

/// Error surfaced when both FileManager1 and the `xdg-open` fallback
/// failed — names both so the user can tell which half broke.
#[cfg(target_os = "linux")]
fn combined_open_error(primary: &str, fallback: &str) -> String {
    format!(
        "file manager (FileManager1) failed: {primary}; \
         fallback xdg-open failed: {fallback}"
    )
}

#[cfg(target_os = "linux")]
fn filemanager1_call(method: &str, uris: Vec<String>) -> Result<(), String> {
    let conn = zbus::blocking::Connection::session()
        .map_err(|e| format!("cannot connect to the session D-Bus: {e}"))?;
    let proxy = zbus::blocking::Proxy::new(
        &conn,
        FILE_MANAGER1_SERVICE,
        FILE_MANAGER1_PATH,
        FILE_MANAGER1_INTERFACE,
    )
    .map_err(|e| format!("cannot create FileManager1 proxy: {e}"))?;
    let args = filemanager1_call_args(&uris);
    let _: () = proxy
        .call(method, &args)
        .map_err(|e| format!("FileManager1 {method} failed: {e}"))?;
    Ok(())
}

#[cfg(target_os = "linux")]
fn bounded_filemanager1_call(method: &str, uris: Vec<String>) -> Result<(), String> {
    let method = method.to_owned();
    run_with_timeout(FILE_MANAGER_TIMEOUT, move || {
        filemanager1_call(&method, uris)
    })
}

/// Spawn `xdg-open` fire-and-forget (no `wait` — the handler detaches
/// and returns immediately; only the launch itself is checked).
#[cfg(target_os = "linux")]
fn spawn_xdg_open(path: &Path) -> Result<(), String> {
    std::process::Command::new("xdg-open")
        .args(xdg_open_args(path))
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("cannot launch xdg-open for {}: {e}", path.display()))
}

#[cfg(target_os = "linux")]
fn reveal_in_explorer(path: &Path) -> Result<(), String> {
    let abs = absolute_path(path);
    let parent = reveal_parent_dir(&abs);
    if file_manager_backend(force_xdg_fallback()) == FileManagerBackend::XdgOpen {
        return spawn_xdg_open(&parent);
    }
    let uri = file_uri_for_path(&abs);
    match bounded_filemanager1_call("ShowItems", vec![uri]) {
        Ok(()) => Ok(()),
        Err(primary) => match spawn_xdg_open(&parent) {
            Ok(()) => Ok(()),
            Err(fallback) => Err(combined_open_error(&primary, &fallback)),
        },
    }
}

#[cfg(target_os = "linux")]
fn open_dir_in_explorer(path: &Path) -> Result<(), String> {
    let abs = absolute_path(path);
    if file_manager_backend(force_xdg_fallback()) == FileManagerBackend::XdgOpen {
        return spawn_xdg_open(&abs);
    }
    let uri = file_uri_for_path(&abs);
    match bounded_filemanager1_call("ShowFolders", vec![uri]) {
        Ok(()) => Ok(()),
        Err(primary) => match spawn_xdg_open(&abs) {
            Ok(()) => Ok(()),
            Err(fallback) => Err(combined_open_error(&primary, &fallback)),
        },
    }
}

/// Run `op` on a detached worker thread, waiting at most `timeout`.
/// Same shape as `commands::clipboard::run_with_timeout` (duplicated
/// here rather than shared so the clipboard piece stays untouched);
/// a stuck `op` yields a timeout error instead of blocking the caller,
/// and the worker is left detached until `op` returns on its own.
#[cfg(target_os = "linux")]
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
            "file manager operation timed out after {} ms",
            timeout.as_millis()
        )),
        Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => {
            Err("file manager worker thread ended without a result".to_owned())
        }
    }
}

#[cfg(all(test, target_os = "linux"))]
mod linux_tests {
    use super::*;
    use std::time::Instant;

    #[test]
    fn file_uri_percent_encodes_spaces_non_ascii_and_specials() {
        assert_eq!(
            file_uri_for_path(Path::new("/home/chm/My Files/report.txt")),
            "file:///home/chm/My%20Files/report.txt"
        );
        // Non-ASCII: UTF-8 bytes, uppercase hex.
        assert_eq!(
            file_uri_for_path(Path::new("/home/chm/üñïcode/文件.txt")),
            "file:///home/chm/%C3%BC%C3%B1%C3%AFcode/%E6%96%87%E4%BB%B6.txt"
        );
        // Reserved/special bytes encoded; unreserved set and `/` kept.
        assert_eq!(
            file_uri_for_path(Path::new("/a#b%c+d~e-f_g.h")),
            "file:///a%23b%25c%2Bd~e-f_g.h"
        );
        assert_eq!(file_uri_for_path(Path::new("/")), "file:///");
    }

    #[test]
    fn reveal_parent_dir_and_call_args() {
        assert_eq!(
            reveal_parent_dir(Path::new("/home/chm/dir/file.txt")),
            Path::new("/home/chm/dir")
        );
        assert_eq!(reveal_parent_dir(Path::new("/file.txt")), Path::new("/"));
        assert_eq!(
            filemanager1_call_args(&["file:///a".to_owned(), "file:///b".to_owned()]),
            (vec!["file:///a".to_owned(), "file:///b".to_owned()], String::new())
        );
        assert_eq!(
            xdg_open_args(Path::new("/home/chm/dir")),
            vec![std::ffi::OsString::from("/home/chm/dir")]
        );
    }

    #[test]
    fn force_fallback_env_and_backend_selection() {
        assert!(!force_xdg_fallback_from_env_value(None));
        assert!(!force_xdg_fallback_from_env_value(Some(std::ffi::OsStr::new(""))));
        assert!(!force_xdg_fallback_from_env_value(Some(std::ffi::OsStr::new("0"))));
        assert!(force_xdg_fallback_from_env_value(Some(std::ffi::OsStr::new("1"))));
        assert!(force_xdg_fallback_from_env_value(Some(std::ffi::OsStr::new("true"))));
        assert_eq!(
            file_manager_backend(false),
            FileManagerBackend::FileManager1
        );
        assert_eq!(file_manager_backend(true), FileManagerBackend::XdgOpen);
    }

    #[test]
    fn combined_error_names_both_backends() {
        let msg = combined_open_error("no session bus", "xdg-open not found");
        assert!(msg.contains("FileManager1"), "{msg}");
        assert!(msg.contains("no session bus"), "{msg}");
        assert!(msg.contains("xdg-open"), "{msg}");
        assert!(msg.contains("xdg-open not found"), "{msg}");
    }

    #[test]
    fn run_with_timeout_returns_result_and_times_out() {
        assert_eq!(run_with_timeout(Duration::from_secs(1), || Ok(42)), Ok(42));
        let err_result: Result<i32, String> =
            run_with_timeout(Duration::from_secs(1), || Err("boom".to_owned()));
        assert_eq!(err_result, Err("boom".to_owned()));
        let started = Instant::now();
        let result: Result<(), String> = run_with_timeout(Duration::from_millis(25), || {
            std::thread::sleep(Duration::from_millis(300));
            Ok(())
        });
        assert!(result.is_err(), "{result:?}");
        assert!(result.unwrap_err().contains("timed out"));
        assert!(started.elapsed() < Duration::from_millis(250), "{:?}", started.elapsed());
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trip_and_guards() {
        let dir = std::env::temp_dir().join(format!("f9-files-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("sample.txt");

        // Write into a not-yet-existing subdirectory (parent creation guard).
        let nested = dir.join("sub").join("deep").join("sample.txt");
        let res = write_text_file_impl(nested.to_string_lossy().into_owned(), "hello".into());
        assert_eq!(res["success"], true, "{res}");

        let res = read_text_file(nested.to_string_lossy().into_owned());
        assert_eq!(res["success"], true, "{res}");
        assert_eq!(res["content"], "hello");

        // Overwrite truncates.
        write_text_file_impl(path.to_string_lossy().into_owned(), "old content".into());
        write_text_file_impl(path.to_string_lossy().into_owned(), "new".into());
        let res = read_text_file(path.to_string_lossy().into_owned());
        assert_eq!(res["content"], "new");

        // Guards: empty path, missing file, directory.
        assert_eq!(read_text_file("  ".to_string())["success"], false);
        assert_eq!(write_text_file_impl(String::new(), "x".into())["success"], false);
        let missing = dir.join("nope.txt");
        assert_eq!(read_text_file(missing.to_string_lossy().into_owned())["success"], false);
        assert_eq!(read_text_file(dir.to_string_lossy().into_owned())["success"], false);

        std::fs::remove_dir_all(&dir).ok();
    }

    /// F15: the path guard only. The spawn itself is deliberately not
    /// tested — `cargo test` must not open real Explorer windows, and
    /// explorer.exe exits non-zero even on success, so there is no
    /// reliable exit status to assert on anyway.
    #[test]
    fn reveal_path_guard() {
        let dir = std::env::temp_dir().join(format!("f15-reveal-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("sample.txt");
        std::fs::write(&file, "x").unwrap();

        // Existing regular file passes.
        assert!(validate_reveal_path(&file.to_string_lossy()).is_ok());
        // Guards: empty/whitespace, missing file, directory.
        assert!(validate_reveal_path("").is_err());
        assert!(validate_reveal_path("   ").is_err());
        let missing = dir.join("nope.txt");
        assert!(validate_reveal_path(&missing.to_string_lossy()).is_err());
        assert!(validate_reveal_path(&dir.to_string_lossy()).is_err());

        std::fs::remove_dir_all(&dir).ok();
    }

    /// `open_path_in_explorer`: the directory guard only. The launch itself
    /// is deliberately not tested — `cargo test` must not open real
    /// Explorer windows, and explorer.exe exits non-zero even on success,
    /// so there is no reliable exit status to assert on anyway.
    #[test]
    fn explorer_dir_path_guard() {
        let dir = std::env::temp_dir().join(format!("f17-explorer-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("sample.txt");
        std::fs::write(&file, "x").unwrap();

        // Existing directory passes.
        assert!(validate_explorer_dir_path(&dir.to_string_lossy()).is_ok());
        // Guards: empty/whitespace, missing path, regular file, and a
        // Linux-style WSL cwd (not a Windows directory).
        assert!(validate_explorer_dir_path("").is_err());
        assert!(validate_explorer_dir_path("   ").is_err());
        let missing = dir.join("nope");
        assert!(validate_explorer_dir_path(&missing.to_string_lossy()).is_err());
        assert!(validate_explorer_dir_path(&file.to_string_lossy()).is_err());
        assert!(validate_explorer_dir_path("/home/user").is_err());

        std::fs::remove_dir_all(&dir).ok();
    }

    /// Explorer parameter form: forward slashes (what the cwd sources
    /// emit) become backslashes, backslashes pass through untouched, and
    /// a forward-slash UNC becomes a real UNC. No spawn — the launch
    /// behaviour itself was verified live against ShellExecuteW.
    #[test]
    fn explorer_param_path_normalises_separators() {
        assert_eq!(
            explorer_param_path(Path::new("C:/Users/chm2/explorer-probe")),
            r"C:\Users\chm2\explorer-probe"
        );
        assert_eq!(
            explorer_param_path(Path::new(r"C:\Users\chm2\explorer-probe")),
            r"C:\Users\chm2\explorer-probe"
        );
        assert_eq!(
            explorer_param_path(Path::new("//server/share/dir")),
            r"\\server\share\dir"
        );
        // Mixed separators, as a hand-joined path might produce.
        assert_eq!(
            explorer_param_path(Path::new("C:/Users\\chm2")),
            r"C:\Users\chm2"
        );
    }

    /// F14: the mtime read + guards. The change *comparison* itself is pure
    /// renderer logic (`src/platform/fileChangeDetection.js`, unit-tested
    /// there); here we only verify the command returns a plausible mtime, that
    /// it tracks a real mtime change, and that the guards hold.
    #[test]
    fn file_mtime_guard_and_change() {
        let dir = std::env::temp_dir().join(format!("f14-mtime-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("sample.txt");
        std::fs::write(&file, "x").unwrap();

        // Existing regular file → success with a positive mtime.
        let res = get_file_mtime(file.to_string_lossy().into_owned());
        assert_eq!(res["success"], true, "{res}");
        let ms = res["mtimeMs"].as_u64().expect("mtimeMs is a number");
        assert!(ms > 0, "mtime should be positive, got {ms}");

        // Setting a known mtime must be reflected — proves we read the real
        // mtime, not a constant. `set_modified` touches only the modified time
        // (created/access are left untouched).
        let known = std::time::SystemTime::UNIX_EPOCH + std::time::Duration::from_secs(1_000);
        // `set_modified` needs write access (Win32 SetFileTime requires
        // FILE_WRITE_ATTRIBUTES), so open the handle for writing, not reading.
        let f = std::fs::OpenOptions::new().write(true).open(&file).unwrap();
        f.set_modified(known).unwrap();
        let res2 = get_file_mtime(file.to_string_lossy().into_owned());
        assert_eq!(res2["success"], true, "{res2}");
        assert_eq!(res2["mtimeMs"].as_u64(), Some(1_000_000));

        // Guards: empty/whitespace, missing file, directory.
        assert_eq!(get_file_mtime(String::new())["success"], false);
        assert_eq!(get_file_mtime("  ".to_string())["success"], false);
        let missing = dir.join("nope.txt");
        assert_eq!(get_file_mtime(missing.to_string_lossy().into_owned())["success"], false);
        assert_eq!(get_file_mtime(dir.to_string_lossy().into_owned())["success"], false);

        std::fs::remove_dir_all(&dir).ok();
    }

    // ── Issue #55: FileMtimeWatcher ─────────────────────────────────────────

    fn mtime_test_dir(tag: &str) -> std::path::PathBuf {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir =
            std::env::temp_dir().join(format!("f55-mtime-{tag}-{}-{nanos}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn set_file_mtime(path: &std::path::Path, secs: u64) {
        let f = std::fs::OpenOptions::new().write(true).open(path).unwrap();
        f.set_modified(std::time::SystemTime::UNIX_EPOCH + std::time::Duration::from_secs(secs))
            .unwrap();
    }

    /// Refcounting (two editors, one path), change-only emission, and
    /// cleanup when the last subscriber leaves.
    #[test]
    fn file_mtime_watcher_refcounts_and_emits_only_changes() {
        let dir = mtime_test_dir("refs");
        let file = dir.join("sample.txt");
        std::fs::write(&file, "x").unwrap();
        set_file_mtime(&file, 1_000);
        let path = file.to_string_lossy().into_owned();
        let watcher = FileMtimeWatcher::new();

        assert_eq!(watcher.subscribe(&path), Ok(Some(1_000_000)));
        // Second subscriber: refcount only; baseline is not reset.
        assert_eq!(watcher.subscribe(&path), Ok(Some(1_000_000)));
        assert_eq!(watcher.len(), 1);
        assert!(watcher.poll_once(&|p| file_mtime_ms(p)).is_empty());

        set_file_mtime(&file, 2_000);
        assert_eq!(
            watcher.poll_once(&|p| file_mtime_ms(p)),
            vec![FileMtimeChanged {
                path: path.clone(),
                mtime_ms: 2_000_000
            }]
        );
        assert!(
            watcher.poll_once(&|p| file_mtime_ms(p)).is_empty(),
            "no repeat emit"
        );

        watcher.unsubscribe(&path);
        assert_eq!(watcher.len(), 1, "one subscriber still watching");
        set_file_mtime(&file, 3_000);
        assert_eq!(
            watcher.poll_once(&|p| file_mtime_ms(p)),
            vec![FileMtimeChanged {
                path: path.clone(),
                mtime_ms: 3_000_000
            }]
        );

        watcher.unsubscribe(&path);
        assert_eq!(watcher.len(), 0, "last unsubscribe removes the entry");
        set_file_mtime(&file, 4_000);
        assert!(watcher.poll_once(&|p| file_mtime_ms(p)).is_empty());
        // Idempotent: unknown/empty unsubscribes are no-ops.
        watcher.unsubscribe(&path);
        watcher.unsubscribe("");
        assert!(watcher.subscribe("").is_err());

        std::fs::remove_dir_all(&dir).ok();
    }

    /// Stat failure is unknown, never a change: a fake stat returning
    /// `Err` leaves the baseline untouched, and a later successful stat
    /// with the same value still emits nothing.
    #[test]
    fn file_mtime_watcher_stat_failure_is_unknown_never_a_change() {
        let dir = mtime_test_dir("unknown");
        let file = dir.join("sample.txt");
        std::fs::write(&file, "x").unwrap();
        let path = file.to_string_lossy().into_owned();
        let watcher = FileMtimeWatcher::new();
        assert!(watcher.subscribe(&path).is_ok());

        assert_eq!(
            watcher.poll_once(&|_| Ok(42)),
            vec![FileMtimeChanged {
                path: path.clone(),
                mtime_ms: 42
            }]
        );
        assert!(
            watcher.poll_once(&|_| Ok(42)).is_empty(),
            "same value: no emit"
        );
        assert!(
            watcher.poll_once(&|_| Err("boom".to_owned())).is_empty(),
            "stat failure: no emit"
        );
        assert_eq!(
            watcher.poll_once(&|_| Ok(43)),
            vec![FileMtimeChanged { path, mtime_ms: 43 }],
            "baseline survived the failed stat"
        );

        std::fs::remove_dir_all(&dir).ok();
    }

    /// Subscribing before the file exists yields `None` (unknown), and
    /// the first successful stat only baselines — it does not emit.
    #[test]
    fn file_mtime_watcher_first_successful_stat_only_baselines() {
        let dir = mtime_test_dir("late");
        let file = dir.join("appears.txt");
        let path = file.to_string_lossy().into_owned();
        let watcher = FileMtimeWatcher::new();
        assert_eq!(watcher.subscribe(&path), Ok(None));
        std::fs::write(&file, "x").unwrap();
        assert!(watcher.poll_once(&|p| file_mtime_ms(p)).is_empty());
        set_file_mtime(&file, 5_000);
        assert_eq!(
            watcher.poll_once(&|p| file_mtime_ms(p)),
            vec![FileMtimeChanged {
                path,
                mtime_ms: 5_000_000
            }]
        );
        std::fs::remove_dir_all(&dir).ok();
    }

    /// The app's own Save (write + `note_written`) never emits; a
    /// subsequent external change still does.
    #[test]
    fn file_mtime_watcher_note_written_suppresses_own_save() {
        let dir = mtime_test_dir("ownsave");
        let file = dir.join("sample.txt");
        std::fs::write(&file, "old").unwrap();
        set_file_mtime(&file, 1_000);
        let path = file.to_string_lossy().into_owned();
        let watcher = FileMtimeWatcher::new();
        assert_eq!(watcher.subscribe(&path), Ok(Some(1_000_000)));

        let res = write_text_file_impl(path.clone(), "new".to_owned());
        assert_eq!(res["success"], true, "{res}");
        watcher.note_written(&path);
        assert!(
            watcher.poll_once(&|p| file_mtime_ms(p)).is_empty(),
            "own save must not emit"
        );

        set_file_mtime(&file, 9_000);
        assert_eq!(
            watcher.poll_once(&|p| file_mtime_ms(p)),
            vec![FileMtimeChanged {
                path,
                mtime_ms: 9_000_000
            }]
        );
        std::fs::remove_dir_all(&dir).ok();
    }

    /// Regression (re-verification of #55): a poll pass snapshots
    /// entries, then stats outside the lock. If the path is
    /// unsubscribed (last ref) and re-subscribed mid-pass, the new
    /// entry baselines on the *current* mtime; the old pass's stale
    /// observation must be dropped, not emitted as a false external
    /// change. The stat closure runs between snapshot and apply, so
    /// the interleaving is deterministic, not a timing bet.
    #[test]
    fn file_mtime_watcher_drops_stale_observation_after_resubscribe_mid_poll() {
        let dir = mtime_test_dir("resubscribe");
        let file = dir.join("sample.txt");
        std::fs::write(&file, "x").unwrap();
        set_file_mtime(&file, 1_000);
        let path = file.to_string_lossy().into_owned();
        let watcher = FileMtimeWatcher::new();
        assert_eq!(watcher.subscribe(&path), Ok(Some(1_000_000)));

        // External change on disk, not yet seen by any poll.
        set_file_mtime(&file, 2_000);

        let path_for_stat = path.clone();
        let mutated = std::cell::Cell::new(false);
        let changes = watcher.poll_once(&|_| {
            if !mutated.replace(true) {
                // Mid-pass: last ref leaves, then a fresh subscription
                // baselines on the current file (2_000_000).
                watcher.unsubscribe(&path_for_stat);
                assert_eq!(
                    watcher.subscribe(&path_for_stat),
                    Ok(Some(2_000_000)),
                    "resubscribe must baseline on the current mtime"
                );
            }
            // The stale observation this pass was built from.
            Ok(1_000_000)
        });
        assert!(
            changes.is_empty(),
            "stale observation must not emit: {changes:?}"
        );

        // The new entry's baseline is current, so a real-stat pass is
        // also quiet; a later real change still emits exactly once.
        assert!(watcher.poll_once(&|p| file_mtime_ms(p)).is_empty());
        set_file_mtime(&file, 3_000);
        assert_eq!(
            watcher.poll_once(&|p| file_mtime_ms(p)),
            vec![FileMtimeChanged {
                path: path.clone(),
                mtime_ms: 3_000_000
            }]
        );
        assert!(watcher.poll_once(&|p| file_mtime_ms(p)).is_empty());

        std::fs::remove_dir_all(&dir).ok();
    }
}
