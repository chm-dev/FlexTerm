//! `create_terminal` / `write_terminal` / `resize_terminal` / `close_terminal`,
//! plus `pty_data_ack`, `get_terminal_cwd` and `get_terminal_metadata`.
//! The commands are **synchronous**: the renderer attaches its input handler
//! and fires the first resize from `create_terminal`'s `.then()`. Resolving
//! before the PTY existed would hit "Terminal not found" and leave the
//! terminal stuck at the 80×30 spawn size until the next resize event.

use std::sync::{Arc, Mutex};

use portable_pty::PtySize;
use serde_json::{json, Value};
use tauri::ipc::Channel;
use tauri::State;

use super::{err, ok};
use crate::pty::manager::{Reserve, SinksHolder};
use crate::pty::session::{self, ExitEvent, Sinks};
use crate::shells;
use crate::state::AppState;

const INITIAL_COLS: u16 = 80;
const INITIAL_ROWS: u16 = 30;

/// Is `p` a directory this shell can actually start in? A Windows-local
/// path must exist on disk; a leading `/` is a Linux path, accepted only
/// by a `wsl` shell and only when safe to embed in the spawn hook.
/// On Unix any absolute existing directory is valid.
#[cfg(windows)]
fn spawn_cwd_is_valid(shell: &shells::ShellDef, p: &str) -> bool {
    if p.starts_with('/') {
        shell.id == "wsl" && shells::wsl_cwd_is_safe(p)
    } else {
        std::path::Path::new(p).is_dir()
    }
}

#[cfg(not(windows))]
fn spawn_cwd_is_valid(_shell: &shells::ShellDef, p: &str) -> bool {
    let path = std::path::Path::new(p);
    path.is_absolute() && path.is_dir()
}

#[tauri::command]
// One parameter per frontend invoke argument; bundling them would
// change the IPC signature.
#[allow(clippy::too_many_arguments)]
pub fn create_terminal(
    state: State<'_, AppState>,
    app: tauri::AppHandle,
    terminal_id: String,
    shell_id: Option<String>,
    on_data: Channel<String>,
    on_exit: Channel<ExitEvent>,
    // Unix ms of the renderer's last scrollback capture: on reattach,
    // everything the PTY produced *after* this timestamp is replayed
    // (output made while no page was listening). `None` replays nothing.
    // Fallback only: `since_seq` below is preferred when present.
    since_ms: Option<u64>,
    // Spawn directory inherited from another terminal (split / new tab).
    // `None` or a non-directory → the shell default (home). The cwd persisted
    // at the last app exit wins over this (stale creation-time) value when
    // the backend has one for this id.
    cwd: Option<String>,
    // Ack watermark: the last PTY slice seq the renderer had parsed when it
    // captured scrollback. Preferred over `since_ms`: a slice still queued
    // in xterm at capture time is unacked, so its seq is above this even
    // when its wall-clock timestamp is not.
    since_seq: Option<u64>,
) -> Value {
    // The Channels live in a shared holder from the start, so a recreate
    // that lands while this spawn is still in flight can swap them in
    // instead of having them dropped.
    let holder: SinksHolder = Arc::new(Mutex::new(Some(Sinks {
        data: on_data,
        exit: on_exit,
    })));

    let generation = state.terminals.next_generation();
    match state
        .terminals
        .reserve(&terminal_id, generation, Arc::clone(&holder))
    {
        Reserve::Reserved => {}
        Reserve::Ready(terminal) => {
            if let Some(sinks) = holder.lock().unwrap().take() {
                terminal.reattach(sinks, since_ms, since_seq);
            }
            return ok(&[("existed", json!(true))]);
        }
        // A spawn for this id is in flight: hand it the new Channels so the
        // finished terminal streams to the remounted component.
        Reserve::Starting(in_flight) => {
            if let Some(sinks) = holder.lock().unwrap().take() {
                *in_flight.lock().unwrap() = Some(sinks);
            }
            return ok(&[("existed", json!(true))]);
        }
    }

    // Custom profiles resolve alongside the built-ins; a missing
    // executable falls through to the default shell. A disabled built-in
    // (explicit id or stale default) also falls through to the first
    // enabled shell — already-running terminals are unaffected.
    let Some(shell) = shells::get(
        shell_id.as_deref(),
        &state.config.get_custom_shells(),
        &state.config.get_settings().disabled_shells,
    ) else {
        state.terminals.close(&terminal_id);
        return err("No valid shell configuration found");
    };

    let initial = PtySize {
        rows: INITIAL_ROWS,
        cols: INITIAL_COLS,
        pixel_width: 0,
        pixel_height: 0,
    };

    // Only spawn in the inherited cwd when it is a real directory — a stale
    // path must not fail the spawn; it falls back to the shell default.
    // A WSL terminal's Linux cwd is passed through (baked into the spawn
    // hook as a `cd`) when it is a safe absolute Linux path.
    // The cwd this terminal had at the last app exit wins over the
    // renderer's `cwd` argument, which for a restored tab is the
    // creation-time value (the user may have `cd`ed since). A split/new
    // tab has a fresh id with no stored entry, so its explicit `cwd`
    // still applies; a stored path that no longer exists falls through
    // to the explicit one, then to the shell default.
    let spawn_cwd = state
        .config
        .get_terminal_cwd(&terminal_id)
        .filter(|p| spawn_cwd_is_valid(&shell, p))
        .or_else(|| cwd.filter(|p| spawn_cwd_is_valid(&shell, p)));

    match session::spawn(
        terminal_id.clone(),
        generation,
        &shell,
        spawn_cwd.as_deref(),
        holder,
        initial,
        state.terminals.clone(),
        state.job.as_ref(),
        state.log_dir.as_path(),
    ) {
        Ok(terminal) => {
            if let Some(orphan) =
                state
                    .terminals
                    .install(&terminal_id, generation, Arc::clone(&terminal))
            {
                orphan.close();
            } else {
                // Push cwd + metadata changes from a dedicated watcher
                // thread (change-only `terminal-cwd-changed` /
                // `terminal-metadata-changed`). Only a live install gets
                // one; reattach (`existed:true`) reuses the original.
                session::start_terminal_watcher(&app, &state.terminals, &terminal);
            }
            ok(&[("existed", json!(false))])
        }
        Err(e) => {
            state.terminals.close(&terminal_id);
            err(format!("Failed to spawn terminal: {e}"))
        }
    }
}

/// The renderer acked one PTY slice (`"<seq>:<base64>"`) after
/// `terminal.write`'s parse callback fired, releasing one ack-credit
/// in the coalescer's window. Unknown ids and duplicate or bypass
/// (replay/exit) seqs are harmless no-ops, so this always resolves
/// `{success:true}`. Seqs come from a process-global counter, so a
/// late ack from a previous component for a reused terminal id can
/// never match a seq pending in the new session's gate.
#[tauri::command]
pub fn pty_data_ack(state: State<'_, AppState>, terminal_id: String, seq: u64) -> Value {
    if let Some(terminal) = state.terminals.ready(&terminal_id) {
        terminal.ack_data(seq);
    }
    ok(&[])
}

#[tauri::command]
pub fn write_terminal(state: State<'_, AppState>, terminal_id: String, data: String) -> Value {
    match state.terminals.ready(&terminal_id) {
        Some(terminal) => {
            terminal.write(data.into_bytes());
            ok(&[])
        }
        None => err("Terminal not found"),
    }
}

#[tauri::command]
pub fn resize_terminal(
    state: State<'_, AppState>,
    terminal_id: String,
    cols: u16,
    rows: u16,
) -> Value {
    match state.terminals.ready(&terminal_id) {
        Some(terminal) => {
            terminal.resize(cols, rows);
            ok(&[])
        }
        None => err("Terminal not found"),
    }
}

#[tauri::command]
pub fn close_terminal(state: State<'_, AppState>, terminal_id: String) -> Value {
    if state.terminals.close(&terminal_id) {
        ok(&[])
    } else {
        err("Terminal not found")
    }
}

/// The working directory of a terminal, for a split or new tab to
/// inherit. Windows: pwsh/wps via OSC 7 prompt hooks, wsl via a bash
/// `PROMPT_COMMAND` hook; cmd and `bash.exe` custom shells are read
/// live from the child process's PEB. Unix: every shell via
/// `/proc/<pid>/cwd`. `{success:true, cwd:null}` when no cwd can be
/// read yet — the renderer then passes no cwd and the new terminal
/// spawns in home. A WSL terminal reports a Linux path, inherited
/// by a wsl split via `cd`.
#[tauri::command]
pub fn get_terminal_cwd(state: State<'_, AppState>, terminal_id: String) -> Value {
    match state.terminals.ready(&terminal_id) {
        Some(terminal) => ok(&[(
            "cwd",
            match terminal.cwd() {
                Some(c) => json!(c),
                None => Value::Null,
            },
        )]),
        None => err("Terminal not found"),
    }
}

/// One-shot status-bar metadata for a terminal: the shell's pid on
/// both OSes, plus the foreground state on Unix (busy + foreground
/// process name). `busy`/`foregroundPid`/`foregroundName` are `null`
/// on Windows and when the probe fails. `{success:false}` for unknown
/// or still-spawning ids, mirroring `get_terminal_cwd`.
#[tauri::command]
pub fn get_terminal_metadata(state: State<'_, AppState>, terminal_id: String) -> Value {
    match state.terminals.ready(&terminal_id) {
        Some(terminal) => {
            let (busy, foreground_pid, foreground_name) = match terminal.foreground() {
                Some(f) => (
                    json!(f.busy),
                    json!(f.pid),
                    f.name.map_or(Value::Null, |name| json!(name)),
                ),
                None => (Value::Null, Value::Null, Value::Null),
            };
            ok(&[
                (
                    "pid",
                    if terminal.pid != 0 {
                        json!(terminal.pid)
                    } else {
                        Value::Null
                    },
                ),
                ("busy", busy),
                ("foregroundPid", foreground_pid),
                ("foregroundName", foreground_name),
            ])
        }
        None => err("Terminal not found"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    fn shell(id: &str) -> shells::ShellDef {
        shells::ShellDef {
            id: id.to_owned(),
            name: id.to_owned(),
            executable: id.to_owned(),
            args: Vec::new(),
            cwd: "${HOMEPATH}".to_owned(),
            env: Default::default(),
            icon: id.to_owned(),
        }
    }

    fn temp_dir(tag: &str) -> PathBuf {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir =
            std::env::temp_dir().join(format!("fct-cwd-gate-{tag}-{}-{nanos}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn spawn_cwd_accepts_an_existing_absolute_directory() {
        let dir = temp_dir("ok");
        let p = dir.to_string_lossy().into_owned();
        #[cfg(windows)]
        let s = shell("cmd");
        #[cfg(not(windows))]
        let s = shell("bash");
        assert!(
            spawn_cwd_is_valid(&s, &p),
            "{p} should be a valid spawn cwd"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn spawn_cwd_rejects_nonexistent_relative_and_non_directory_paths() {
        let dir = temp_dir("bad");
        let p = dir.to_string_lossy().into_owned();
        #[cfg(windows)]
        let s = shell("cmd");
        #[cfg(not(windows))]
        let s = shell("bash");
        let missing = dir.join("missing").to_string_lossy().into_owned();
        assert!(
            !spawn_cwd_is_valid(&s, &missing),
            "nonexistent must be rejected"
        );
        assert!(
            !spawn_cwd_is_valid(&s, "relative/path"),
            "relative must be rejected"
        );
        assert!(!spawn_cwd_is_valid(&s, ""), "empty must be rejected");

        let file = dir.join("not-a-dir.txt");
        std::fs::write(&file, b"x").unwrap();
        let file = file.to_string_lossy().into_owned();
        assert!(!spawn_cwd_is_valid(&s, &file), "a file must be rejected");
        let _ = std::fs::remove_dir_all(&p);
    }

    /// Windows keeps the WSL exception: a leading `/` is a Linux path,
    /// accepted only by `wsl` and only when safe to embed in the spawn hook.
    #[cfg(windows)]
    #[test]
    fn spawn_cwd_windows_accepts_a_safe_linux_path_only_for_wsl() {
        let wsl = shell("wsl");
        let cmd = shell("cmd");
        assert!(spawn_cwd_is_valid(&wsl, "/home/user"));
        assert!(!spawn_cwd_is_valid(&cmd, "/home/user"));
        assert!(!spawn_cwd_is_valid(&wsl, "/home/x'; rm -rf /"));

        let dir = temp_dir("win");
        let p = dir.to_string_lossy().into_owned();
        assert!(spawn_cwd_is_valid(&cmd, &p));
        assert!(spawn_cwd_is_valid(&wsl, &p));
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// On Unix an absolute existing directory is valid for any shell.
    #[cfg(not(windows))]
    #[test]
    fn spawn_cwd_unix_accepts_an_absolute_directory_for_any_shell() {
        let dir = temp_dir("linux");
        let p = dir.to_string_lossy().into_owned();
        for id in ["bash", "zsh", "fish", "sh", "wsl", "custom-1"] {
            assert!(spawn_cwd_is_valid(&shell(id), &p), "{id} should accept {p}");
        }
        assert!(spawn_cwd_is_valid(&shell("bash"), "/"));
        assert!(!spawn_cwd_is_valid(&shell("bash"), "/definitely/not/a/dir"));
        assert!(!spawn_cwd_is_valid(&shell("bash"), "relative"));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
