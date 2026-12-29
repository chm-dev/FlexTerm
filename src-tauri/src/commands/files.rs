//! Text file I/O for file-backed editor tabs, file-manager reveal/open
//! (Explorer on Windows, FileManager1/`xdg-open` on Linux), and
//! file-mtime change detection. Not `tauri-plugin-fs`: it throws on I/O
//! errors (these commands never reject) and would need a `**` scope for
//! arbitrary user-picked paths. Guards: paths used verbatim (only
//! whitespace-only rejected), regular file ≤ 20 MiB, writes reject
//! symlinks and go through same-directory temp + `sync_all` + rename,
//! creating missing parents. UTF-8 only; blocking commands run on the
//! blocking pool.

use serde_json::Value;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};

use super::{err, ok};
use crate::state::AppState;

/// Read and write guard: refuse files larger than this (bytes).
const MAX_FILE_SIZE: u64 = 20 * 1024 * 1024;

fn read_text_file_inner(path: &str) -> Value {
    if path.trim().is_empty() {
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

#[tauri::command]
pub async fn read_text_file(path: String) -> Value {
    tauri::async_runtime::spawn_blocking(move || read_text_file_inner(&path))
        .await
        .unwrap_or_else(|_| err("read worker thread failed"))
}

/// Pure write (no AppState), so tests need no Tauri runtime and the
/// command can refresh the mtime baseline after success. Guards mirror
/// the read path plus symlink rejection: `rename` would replace the
/// link itself. The write is atomic (same-directory temp, `sync_all`,
/// rename), so a crash mid-write leaves the old file intact.
fn write_text_file_impl(path: String, content: String) -> Value {
    if path.trim().is_empty() {
        return err("empty path");
    }
    if content.len() as u64 > MAX_FILE_SIZE {
        return err(format!("content is larger than {MAX_FILE_SIZE} bytes"));
    }
    let p = Path::new(&path);
    if let Some(parent) = p.parent() {
        if !parent.as_os_str().is_empty() && !parent.exists() {
            if let Err(e) = std::fs::create_dir_all(parent) {
                return err(format!("cannot create {}: {e}", parent.display()));
            }
        }
    }
    match std::fs::symlink_metadata(p) {
        Ok(m) => {
            if m.file_type().is_symlink() {
                return err(format!("{path} is a symlink"));
            }
            if !m.is_file() {
                return err(format!("{path} is not a regular file"));
            }
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
        Err(e) => return err(format!("cannot stat {path}: {e}")),
    }
    match write_atomic(p, content.as_bytes()) {
        Ok(()) => ok(&[]),
        Err(e) => err(format!("cannot write {path}: {e}")),
    }
}

/// Write `content` to `target` via a unique temp file in the target's
/// directory, fsync, then rename. The temp name is pid + counter so
/// concurrent saves of the same file do not share one temp.
fn write_atomic(target: &Path, content: &[u8]) -> std::io::Result<()> {
    use std::io::Write as _;
    static COUNTER: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let dir = target
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));
    let file_name = target
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| "file".to_owned());
    let mut last_err = std::io::Error::other("no temp file");
    for attempt in 0..16 {
        let n = COUNTER.fetch_add(1, Ordering::SeqCst);
        let tmp = dir.join(format!(
            ".{file_name}.flexterm-tmp-{}-{n}-{attempt}",
            std::process::id()
        ));
        let mut file = match std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&tmp)
        {
            Ok(f) => f,
            Err(e) => {
                last_err = e;
                continue;
            }
        };
        let result = (|| -> std::io::Result<()> {
            file.write_all(content)?;
            file.sync_all()
        })();
        drop(file);
        if let Err(e) = result {
            let _ = std::fs::remove_file(&tmp);
            return Err(e);
        }
        match std::fs::rename(&tmp, target) {
            Ok(()) => return Ok(()),
            Err(e) => {
                last_err = e;
                let _ = std::fs::remove_file(&tmp);
            }
        }
    }
    Err(last_err)
}

#[tauri::command]
pub async fn write_text_file(app: AppHandle, path: String, content: String) -> Value {
    let key = path.clone();
    let result = tauri::async_runtime::spawn_blocking(move || write_text_file_impl(path, content))
        .await
        .unwrap_or_else(|_| err("write worker thread failed"));
    if result["success"] == Value::Bool(true) {
        // The app's own Save must not read as an external change:
        // refresh the watcher's baseline to the just-written mtime.
        app.state::<AppState>().file_mtimes.note_written(&key);
    }
    result
}

/// Last-modified time as ms since the Unix epoch. Guards mirror
/// `read_text_file` minus the size cap (statting is harmless); split
/// from `get_file_mtime` so they are unit-testable without Tauri.
fn file_mtime_ms(path: &str) -> Result<u64, String> {
    if path.trim().is_empty() {
        return Err("empty path".to_owned());
    }
    let p = Path::new(path);
    let m = std::fs::metadata(p).map_err(|e| format!("cannot stat {path}: {e}"))?;
    if !m.is_file() {
        return Err(format!("{path} is not a regular file"));
    }
    let modified = m
        .modified()
        .map_err(|e| format!("cannot read mtime of {path}: {e}"))?;
    let millis = modified
        .duration_since(std::time::UNIX_EPOCH)
        .map_err(|e| format!("mtime of {path} is before the Unix epoch: {e}"))?
        .as_millis();
    Ok(millis as u64)
}

/// External-change detection: the renderer records this mtime when a
/// tab opens and re-records it after its own Save; a differing mtime
/// means the file changed on disk. A missing/unreadable file resolves
/// to `{success:false}` — "unknown", never a change.
#[tauri::command]
pub fn get_file_mtime(path: String) -> Value {
    match file_mtime_ms(&path) {
        Ok(ms) => ok(&[("mtimeMs", Value::Number(serde_json::Number::from(ms)))]),
        Err(e) => err(e),
    }
}

/// Push-based file-mtime tracking: editors subscribe via
/// `watch_file_mtime`/`unwatch_file_mtime` and one watcher thread stats
/// every watched path every 3 s, emitting `file-mtime-changed` only on
/// change. A stat failure is "unknown" (never a change); keys are the
/// path exactly as subscribed, so event paths match the renderer's.
/// Refcounted per path; `write_text_file` refreshes the baseline so
/// own Saves never emit. Polling (not OS events): atomic-save /
/// network-fs hazards make OS events riskier.
pub const FILE_MTIME_CHANGED_EVENT: &str = "file-mtime-changed";

/// Watcher cadence (3 s).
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
    /// Entry-instance identity (preserved across refcount bumps).
    /// A poll pass applies observations only to the same instance, so
    /// a mid-pass unsubscribe+resubscribe cannot get stale data.
    generation: u64,
    /// Mounted editors watching this path.
    refs: u32,
    /// Last mtime observed; `None` = never statted successfully. The
    /// first successful stat only sets the baseline, never emits.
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

    /// Subscribe to `path` (verbatim key). Returns the current mtime
    /// when statted, else `None`, so the renderer baselines without a
    /// racing extra call. A repeat subscribe only bumps the refcount
    /// and must not reset `last_known`.
    pub fn subscribe(&self, path: &str) -> Result<Option<u64>, String> {
        if path.trim().is_empty() {
            return Err("empty path".to_owned());
        }
        let current = file_mtime_ms(path).ok();
        let mut entries = self.entries.lock().unwrap();
        match entries.get_mut(path) {
            Some(entry) => entry.refs = entry.refs.saturating_add(1),
            None => {
                let generation = self.next_generation.fetch_add(1, Ordering::SeqCst) + 1;
                entries.insert(
                    path.to_owned(),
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

    /// Drop one subscription; remove the entry when the last leaves.
    /// Idempotent: unknown/empty paths are no-ops.
    pub fn unsubscribe(&self, path: &str) {
        let mut entries = self.entries.lock().unwrap();
        let drop_entry = match entries.get_mut(path) {
            Some(entry) if entry.refs > 1 => {
                entry.refs -= 1;
                false
            }
            Some(_) => true,
            None => return,
        };
        if drop_entry {
            entries.remove(path);
        }
    }

    /// One poll pass: snapshot `(generation, last_known)`, stat outside
    /// the lock, then apply only if generation *and* `last_known` are
    /// unchanged — dropping stale observations from mid-pass
    /// unsubscribe+resubscribe or own-save refreshes. A changed stat
    /// from a known value emits once; a failed stat leaves
    /// `last_known` untouched.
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

    /// Record the just-written mtime as the baseline, so the app's own
    /// Save never emits. No-op for unwatched paths / failed stat;
    /// generation-guarded like `poll_once`.
    pub fn note_written(&self, path: &str) {
        let Some(generation) = self
            .entries
            .lock()
            .unwrap()
            .get(path)
            .map(|entry| entry.generation)
        else {
            return;
        };
        let Ok(ms) = file_mtime_ms(path) else {
            return;
        };
        if let Some(entry) = self.entries.lock().unwrap().get_mut(path) {
            if entry.generation == generation {
                entry.last_known = Some(ms);
            }
        }
    }

    /// Start the single watcher thread (idempotent; it stays running
    /// for the app's life — exiting on empty would race a subscribe).
    /// Emits change-only events via `AppHandle`.
    pub fn ensure_started(&self, app: &AppHandle) {
        if self.started.swap(true, Ordering::SeqCst) {
            return;
        }
        let watcher = self.clone();
        let app_for_error = app.clone();
        let app = app.clone();
        if let Err(e) = std::thread::Builder::new()
            .name("file-mtime-watcher".to_owned())
            .spawn(move || loop {
                for change in watcher.poll_once(&|p| file_mtime_ms(p)) {
                    let _ = app.emit(FILE_MTIME_CHANGED_EVENT, change);
                }
                std::thread::sleep(FILE_MTIME_WATCH_INTERVAL);
            })
        {
            // Reset so a later subscribe retries.
            self.started.store(false, Ordering::SeqCst);
            if let Ok(config_dir) = app_for_error.path().app_config_dir() {
                crate::log::line(
                    &config_dir,
                    &format!("WARN: file-mtime-watcher spawn failed: {e}"),
                );
            }
            eprintln!("WARN: file-mtime-watcher spawn failed: {e}");
        }
    }

    #[cfg(test)]
    fn len(&self) -> usize {
        self.entries.lock().unwrap().len()
    }
}

/// Subscribe an editor to push mtime changes, returning the current
/// mtime (or `mtimeMs:null`) for immediate baselining; later
/// `file-mtime-changed` events carry `{path, mtimeMs}` on change only.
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

/// Drop one `watch_file_mtime` subscription. Idempotent;
/// `{success:true}` even for unknown paths.
#[tauri::command]
pub fn unwatch_file_mtime(state: State<'_, AppState>, path: String) -> Value {
    state.file_mtimes.unsubscribe(&path);
    ok(&[])
}

/// Guard: non-empty path that stats as an existing regular file (no
/// size cap — revealing a large file is harmless). Split from the
/// command so it is unit-testable without spawning Explorer.
fn validate_reveal_path(path: &str) -> Result<std::path::PathBuf, String> {
    if path.trim().is_empty() {
        return Err("empty path".to_owned());
    }
    let p = std::path::Path::new(path);
    match std::fs::metadata(p) {
        Err(e) => Err(format!("cannot stat {path}: {e}")),
        Ok(m) if !m.is_file() => Err(format!("{path} is not a regular file")),
        Ok(_) => Ok(p.to_path_buf()),
    }
}

/// Reveal a file in the file manager (`explorer /select,<path>` on
/// Windows; FileManager1 `ShowItems` on Linux, falling back to the
/// parent directory). Fire-and-forget: `explorer.exe` exits non-zero
/// even on success, so only a launch failure is reported.
#[tauri::command]
pub async fn reveal_file_in_explorer(path: String) -> Value {
    tauri::async_runtime::spawn_blocking(move || {
        let p = match validate_reveal_path(&path) {
            Ok(p) => p,
            Err(e) => return err(e),
        };
        match reveal_in_explorer(&p) {
            Ok(()) => ok(&[]),
            Err(e) => err(e),
        }
    })
    .await
    .unwrap_or_else(|_| err("reveal worker thread failed"))
}

/// Guard: non-empty path that stats as an existing directory. Split
/// from the command so it is unit-testable without spawning Explorer;
/// a WSL cwd fails the `is_dir` stat on Windows by design.
fn validate_explorer_dir_path(path: &str) -> Result<std::path::PathBuf, String> {
    if path.trim().is_empty() {
        return Err("empty path".to_owned());
    }
    let p = std::path::Path::new(path);
    match std::fs::metadata(p) {
        Err(e) => Err(format!("cannot stat {path}: {e}")),
        Ok(m) if !m.is_dir() => Err(format!("{path} is not a directory")),
        Ok(_) => Ok(p.to_path_buf()),
    }
}

/// Open a directory in the file manager (`explorer "<path>"` on
/// Windows; FileManager1 `ShowFolders` on Linux, falling back to
/// `xdg-open`). Fire-and-forget like `reveal_file_in_explorer`:
/// `explorer.exe` exits non-zero even on success.
#[tauri::command]
pub async fn open_path_in_explorer(path: String) -> Value {
    tauri::async_runtime::spawn_blocking(move || {
        let p = match validate_explorer_dir_path(&path) {
            Ok(p) => p,
            Err(e) => return err(e),
        };
        match open_dir_in_explorer(&p) {
            Ok(()) => ok(&[]),
            Err(e) => err(e),
        }
    })
    .await
    .unwrap_or_else(|_| err("open worker thread failed"))
}

/// Explorer only recognises backslash paths: a quoted forward-slash
/// parameter is silently ignored (default folder opens) while
/// `ShellExecuteW` still reports success, so normalise first. Compiled
/// on every platform so the pure normalization stays unit-testable.
#[cfg(any(windows, test))]
fn explorer_param_path(path: &Path) -> String {
    path.display().to_string().replace('/', "\\")
}

/// Launch Explorer via `ShellExecuteW` so parameters reach
/// CreateProcess verbatim; `Command::arg` would re-quote the whole
/// argument and Explorer's parser rejects it.
#[cfg(windows)]
fn shell_execute_explorer(parameters: &str) -> Result<(), String> {
    use windows::core::PCWSTR;
    use windows::Win32::UI::Shell::ShellExecuteW;
    use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

    let wide: Vec<u16> = parameters
        .encode_utf16()
        .chain(std::iter::once(0))
        .collect();
    let verb: Vec<u16> = "open".encode_utf16().chain(std::iter::once(0)).collect();
    let file: Vec<u16> = "explorer.exe"
        .encode_utf16()
        .chain(std::iter::once(0))
        .collect();

    // SAFETY: standard ShellExecuteW usage; wide buffers outlive the call.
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
    // `ShellExecuteW` returns HINSTANCE: > 32 means success, <= 32 is
    // an error code, so compare the pointer as `isize`.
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

// Linux: FileManager1 over the session D-Bus, `xdg-open` fallback.
// Reveal must *select* the item, which `xdg-open` cannot do, so it
// tries `ShowItems` first and falls back to the parent directory.
// D-Bus calls run bounded by `FILE_MANAGER_TIMEOUT` on a worker
// thread, so a hung file manager blocks neither caller nor UI.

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

/// Escape hatch: a non-empty value other than `0` skips FileManager1
/// and uses the `xdg-open` fallback.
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

/// Backend to try first; pure so the force-fallback decision is
/// unit-testable without the process environment.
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
/// `.`/`..` and symlinks), else joined onto the current directory.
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
/// outside the RFC 3986 unreserved set plus `/`. Raw bytes, so
/// non-UTF-8 names encode correctly.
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

/// FileManager1 `ShowItems`/`ShowFolders` body: the URIs and an
/// empty startup-notification id (valid; the app has none).
#[cfg(target_os = "linux")]
fn filemanager1_call_args(uris: &[String]) -> (Vec<String>, String) {
    (uris.to_vec(), String::new())
}

/// `xdg-open` argument: the plain path, not a `file://` URI.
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

/// Spawn `xdg-open` fire-and-forget; a detached reaper waits on the
/// child so a finished handler is not left as a zombie.
#[cfg(target_os = "linux")]
fn spawn_xdg_open(path: &Path) -> Result<(), String> {
    let mut child = std::process::Command::new("xdg-open")
        .args(xdg_open_args(path))
        .spawn()
        .map_err(|e| format!("cannot launch xdg-open for {}: {e}", path.display()))?;
    if let Err(e) = std::thread::Builder::new()
        .name("xdg-open-reaper".to_owned())
        .spawn(move || {
            let _ = child.wait();
        })
    {
        // No reaper: still better than blocking the caller on `wait`.
        eprintln!("WARN: xdg-open reaper spawn failed: {e}");
    }
    Ok(())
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

/// Run `op` on a detached worker thread, waiting at most `timeout`
/// (duplicated from `commands::clipboard`); a stuck `op` yields a
/// timeout error and the worker detaches until it returns.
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
            (
                vec!["file:///a".to_owned(), "file:///b".to_owned()],
                String::new()
            )
        );
        assert_eq!(
            xdg_open_args(Path::new("/home/chm/dir")),
            vec![std::ffi::OsString::from("/home/chm/dir")]
        );
    }

    #[test]
    fn force_fallback_env_and_backend_selection() {
        assert!(!force_xdg_fallback_from_env_value(None));
        assert!(!force_xdg_fallback_from_env_value(Some(
            std::ffi::OsStr::new("")
        )));
        assert!(!force_xdg_fallback_from_env_value(Some(
            std::ffi::OsStr::new("0")
        )));
        assert!(force_xdg_fallback_from_env_value(Some(
            std::ffi::OsStr::new("1")
        )));
        assert!(force_xdg_fallback_from_env_value(Some(
            std::ffi::OsStr::new("true")
        )));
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
        assert!(
            started.elapsed() < Duration::from_millis(250),
            "{:?}",
            started.elapsed()
        );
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

        let nested = dir.join("sub").join("deep").join("sample.txt");
        let res = write_text_file_impl(nested.to_string_lossy().into_owned(), "hello".into());
        assert_eq!(res["success"], true, "{res}");

        let res = read_text_file_inner(&nested.to_string_lossy());
        assert_eq!(res["success"], true, "{res}");
        assert_eq!(res["content"], "hello");

        write_text_file_impl(path.to_string_lossy().into_owned(), "old content".into());
        write_text_file_impl(path.to_string_lossy().into_owned(), "new".into());
        let res = read_text_file_inner(&path.to_string_lossy());
        assert_eq!(res["content"], "new");

        assert_eq!(read_text_file_inner("  ")["success"], false);
        assert_eq!(
            write_text_file_impl(String::new(), "x".into())["success"],
            false
        );
        let missing = dir.join("nope.txt");
        assert_eq!(
            read_text_file_inner(&missing.to_string_lossy())["success"],
            false
        );
        assert_eq!(
            read_text_file_inner(&dir.to_string_lossy())["success"],
            false
        );

        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn write_guards_cap_dir_and_spaced_names() {
        let dir = std::env::temp_dir().join(format!(
            "fs-guards-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("sample.txt");
        let big = "x".repeat((MAX_FILE_SIZE + 1) as usize);
        assert_eq!(
            write_text_file_impl(path.to_string_lossy().into_owned(), big)["success"],
            false
        );
        assert!(!path.exists());
        assert_eq!(
            write_text_file_impl(dir.to_string_lossy().into_owned(), "x".into())["success"],
            false
        );
        let spaced = dir.join(" spaced name.txt ");
        assert_eq!(
            write_text_file_impl(spaced.to_string_lossy().into_owned(), "ok".into())["success"],
            true
        );
        let res = read_text_file_inner(&spaced.to_string_lossy());
        assert_eq!(res["content"], "ok", "{res}");
        assert!(file_mtime_ms(&spaced.to_string_lossy()).unwrap() > 0);
        let leftovers: Vec<_> = std::fs::read_dir(&dir)
            .unwrap()
            .filter_map(|e| e.ok())
            .map(|e| e.file_name().to_string_lossy().into_owned())
            .filter(|n| n.contains("flexterm-tmp"))
            .collect();
        assert!(leftovers.is_empty(), "{leftovers:?}");
        std::fs::remove_dir_all(&dir).ok();
    }

    #[cfg(unix)]
    #[test]
    fn write_rejects_symlink_target() {
        let dir = std::env::temp_dir().join(format!(
            "fs-symlink-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let target = dir.join("target.txt");
        std::fs::write(&target, "original").unwrap();
        let link = dir.join("link.txt");
        std::os::unix::fs::symlink(&target, &link).unwrap();
        assert_eq!(
            write_text_file_impl(link.to_string_lossy().into_owned(), "hacked".into())["success"],
            false
        );
        assert_eq!(std::fs::read_to_string(&target).unwrap(), "original");
        std::fs::remove_dir_all(&dir).ok();
    }

    /// Path guard only; the spawn is untestable (`cargo test` must not
    /// open real Explorer windows, and it exits non-zero on success).
    #[test]
    fn reveal_path_guard() {
        let dir = std::env::temp_dir().join(format!("f15-reveal-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("sample.txt");
        std::fs::write(&file, "x").unwrap();

        assert!(validate_reveal_path(&file.to_string_lossy()).is_ok());
        assert!(validate_reveal_path("").is_err());
        assert!(validate_reveal_path("   ").is_err());
        let missing = dir.join("nope.txt");
        assert!(validate_reveal_path(&missing.to_string_lossy()).is_err());
        assert!(validate_reveal_path(&dir.to_string_lossy()).is_err());

        std::fs::remove_dir_all(&dir).ok();
    }

    /// Directory guard only; the launch is untestable for the same
    /// reason as the reveal guard above.
    #[test]
    fn explorer_dir_path_guard() {
        let dir = std::env::temp_dir().join(format!("f17-explorer-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("sample.txt");
        std::fs::write(&file, "x").unwrap();

        assert!(validate_explorer_dir_path(&dir.to_string_lossy()).is_ok());
        assert!(validate_explorer_dir_path("").is_err());
        assert!(validate_explorer_dir_path("   ").is_err());
        let missing = dir.join("nope");
        assert!(validate_explorer_dir_path(&missing.to_string_lossy()).is_err());
        assert!(validate_explorer_dir_path(&file.to_string_lossy()).is_err());
        assert!(validate_explorer_dir_path("/home/user").is_err());

        std::fs::remove_dir_all(&dir).ok();
    }

    /// Forward slashes become backslashes; a forward-slash UNC becomes
    /// a real UNC. No spawn.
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
        assert_eq!(
            explorer_param_path(Path::new("C:/Users\\chm2")),
            r"C:\Users\chm2"
        );
    }

    /// Mtime read + guards (the comparison is renderer logic).
    #[test]
    fn file_mtime_guard_and_change() {
        let dir = std::env::temp_dir().join(format!("f14-mtime-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("sample.txt");
        std::fs::write(&file, "x").unwrap();

        let res = get_file_mtime(file.to_string_lossy().into_owned());
        assert_eq!(res["success"], true, "{res}");
        let ms = res["mtimeMs"].as_u64().expect("mtimeMs is a number");
        assert!(ms > 0, "mtime should be positive, got {ms}");

        let known = std::time::SystemTime::UNIX_EPOCH + std::time::Duration::from_secs(1_000);
        // `set_modified` needs write access (Win32 SetFileTime requires
        // FILE_WRITE_ATTRIBUTES), so open the handle for writing, not reading.
        let f = std::fs::OpenOptions::new().write(true).open(&file).unwrap();
        f.set_modified(known).unwrap();
        let res2 = get_file_mtime(file.to_string_lossy().into_owned());
        assert_eq!(res2["success"], true, "{res2}");
        assert_eq!(res2["mtimeMs"].as_u64(), Some(1_000_000));

        assert_eq!(get_file_mtime(String::new())["success"], false);
        assert_eq!(get_file_mtime("  ".to_string())["success"], false);
        let missing = dir.join("nope.txt");
        assert_eq!(
            get_file_mtime(missing.to_string_lossy().into_owned())["success"],
            false
        );
        assert_eq!(
            get_file_mtime(dir.to_string_lossy().into_owned())["success"],
            false
        );

        std::fs::remove_dir_all(&dir).ok();
    }

    // FileMtimeWatcher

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

    /// Regression: a mid-pass unsubscribe+resubscribe must not receive
    /// the old pass's stale observation. The stat closure runs between
    /// snapshot and apply, so the interleaving is deterministic.
    #[test]
    fn file_mtime_watcher_drops_stale_observation_after_resubscribe_mid_poll() {
        let dir = mtime_test_dir("resubscribe");
        let file = dir.join("sample.txt");
        std::fs::write(&file, "x").unwrap();
        set_file_mtime(&file, 1_000);
        let path = file.to_string_lossy().into_owned();
        let watcher = FileMtimeWatcher::new();
        assert_eq!(watcher.subscribe(&path), Ok(Some(1_000_000)));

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
            Ok(1_000_000)
        });
        assert!(
            changes.is_empty(),
            "stale observation must not emit: {changes:?}"
        );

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
