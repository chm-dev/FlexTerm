use std::path::PathBuf;
use std::sync::atomic::AtomicBool;
use std::sync::{Arc, Mutex};

use crate::config::Config;
use crate::job::Job;
use crate::pty::Manager;
use crate::window::quake::QuakeCtl;

/// Owned by Tauri and shared by every command and by the run loop.
pub struct AppState {
    pub terminals: Manager,
    pub config: Config,
    /// Mirrors `WindowEvent::Focused`; the Alt+` toggle decides hide vs focus from it.
    pub focused: AtomicBool,
    /// Process-wide process reaper. Windows: a Job Object with
    /// `KILL_ON_JOB_CLOSE`, so detached grandchildren die with the app.
    /// Unix: a cooperative SessionReaper keyed by session id + `/proc`
    /// starttime; `kill_session` SIGKILLs on tab close, `kill_all` sweeps
    /// at app exit. `None` only when Windows creation fails.
    pub job: Option<Job>,
    /// App config directory — where `app.log` lives (`log.rs`). Kept here so
    /// deep call sites (e.g. `pty::session`) can log without plumbing the
    /// Tauri app handle.
    pub log_dir: PathBuf,
    /// Quake toggle state (animation guard + 250 ms debounce).
    pub quake: Arc<QuakeCtl>,
    /// Accelerator currently registered with the global-shortcut plugin, so
    /// `set_quake_shortcut` can unregister it before re-registering.
    pub registered_shortcut: Mutex<String>,
    /// Set once live terminals' cwds are captured into the config: shutdown
    /// emits several exit events, and later ones would see closed PTYs and
    /// overwrite the map with an empty one.
    pub cwds_captured: AtomicBool,
    /// Set by `confirm_app_close` after the renderer guards dirty buffers;
    /// `CloseRequested` only proceeds then, so all close paths funnel
    /// through that guard first.
    pub close_confirmed: AtomicBool,
    /// Registry of file-backed editor paths watched for mtime changes
    /// (pushes `file-mtime-changed`); lazily starts its watcher thread on
    /// the first `watch_file_mtime` subscribe.
    pub file_mtimes: crate::commands::files::FileMtimeWatcher,
}
