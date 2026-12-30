//! Foreground-process probe for a terminal's shell, for the status-bar
//! metadata. **Unix:** `tcgetpgrp` on a dup of the PTY master fd gives
//! the foreground process group; the shell is a session leader, so a
//! foreground group different from the shell pid means a job is running.
//! The process name is the basename of `/proc/<fg>/exe`, falling back to
//! `/proc/<fg>/comm` (15-char truncated). **Windows:** ConPTY exposes no
//! foreground query and `GetConsoleProcessList` only sees the current
//! console (this app has none), so there is no busy/name signal — the
//! stub returns `None` and the status bar shows the PID alone.
//! Shells without job control keep the child in the shell's group, so
//! they read as idle even while a command runs; that is inherent to
//! `tcgetpgrp`, not a race.

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Foreground {
    /// Pid of the foreground process-group leader.
    pub pid: u32,
    /// The foreground group is not the shell itself.
    pub busy: bool,
    /// Executable name of the foreground process, when readable.
    pub name: Option<String>,
}

/// State character (field 3) of a `/proc/<pid>/stat` line, parsed after
/// the last `)` so a `comm` containing spaces or `)` cannot shift it.
/// `test` keeps it (and its test) alive on Windows, where the Unix
/// `foreground_of` is cfg'd out.
#[cfg(any(not(windows), test))]
fn proc_state(stat: &str) -> Option<char> {
    let tail = &stat[stat.rfind(')')? + 1..];
    tail.split_whitespace().next()?.chars().next()
}

/// Basename of an `/proc/<pid>/exe` target. A removed binary reports a
/// trailing ` (deleted)`; strip it only when the literal path does not
/// exist, so a real file named that way keeps its name. See `proc_state`
/// for the `test` cfg.
#[cfg(any(not(windows), test))]
fn name_from_exe_target(target: &std::path::Path) -> Option<String> {
    let raw = target.to_str()?;
    let base = raw.rsplit('/').find(|s| !s.is_empty())?;
    let base = match base.strip_suffix(" (deleted)") {
        Some(stripped) if !std::path::Path::new(raw).exists() => stripped,
        _ => base,
    };
    if base.is_empty() {
        None
    } else {
        Some(base.to_owned())
    }
}

/// Process name: `/proc/<pid>/exe` basename, else `/proc/<pid>/comm`.
/// `None` on EPERM (other user's process), races, or a missing entry.
#[cfg(not(windows))]
fn process_name(pid: u32) -> Option<String> {
    if let Ok(target) = std::fs::read_link(format!("/proc/{pid}/exe")) {
        if let Some(name) = name_from_exe_target(&target) {
            return Some(name);
        }
    }
    let comm = std::fs::read_to_string(format!("/proc/{pid}/comm")).ok()?;
    let name = comm.trim();
    (!name.is_empty()).then(|| name.to_owned())
}

/// Foreground state for `shell_pid` on the master `fd`. `None` when the
/// fd is unusable or the foreground group cannot be read; a zombie
/// foreground process reads as idle (it is already finished).
#[cfg(not(windows))]
pub fn foreground_of(shell_pid: u32, fd: Option<std::os::unix::io::RawFd>) -> Option<Foreground> {
    let fd = fd?;
    let fg = unsafe { libc::tcgetpgrp(fd) };
    if fg <= 0 {
        return None;
    }
    let fg = fg as u32;
    if fg == shell_pid {
        return Some(Foreground {
            pid: fg,
            busy: false,
            name: None,
        });
    }
    if let Ok(raw) = std::fs::read(format!("/proc/{fg}/stat")) {
        if matches!(
            proc_state(&String::from_utf8_lossy(&raw)),
            Some('Z') | Some('X')
        ) {
            return Some(Foreground {
                pid: fg,
                busy: false,
                name: None,
            });
        }
    }
    Some(Foreground {
        pid: fg,
        busy: true,
        name: process_name(fg),
    })
}

/// No foreground signal exists on ConPTY; PID-only metadata.
#[cfg(windows)]
pub fn foreground_of(_shell_pid: u32, _fd: Option<()>) -> Option<Foreground> {
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn proc_state_parses_after_last_paren() {
        assert_eq!(proc_state("1234 (bash) S 1 1234"), Some('S'));
        assert_eq!(proc_state("1234 (my (weird) shell) Z 1 1234"), Some('Z'));
        assert_eq!(proc_state("1234 (bash)"), None);
        assert_eq!(proc_state("garbage"), None);
    }

    #[test]
    fn exe_target_basename_and_deleted_suffix() {
        assert_eq!(
            name_from_exe_target(std::path::Path::new("/usr/bin/cargo")),
            Some("cargo".to_owned())
        );
        assert_eq!(
            name_from_exe_target(std::path::Path::new("/usr/bin/cargo (deleted)")),
            Some("cargo".to_owned())
        );
        assert_eq!(name_from_exe_target(std::path::Path::new("/")), None);
        assert_eq!(
            name_from_exe_target(std::path::Path::new("/usr/bin/")),
            Some("bin".to_owned())
        );
    }

    #[cfg(not(windows))]
    #[test]
    fn foreground_of_without_fd_is_unknown() {
        assert_eq!(foreground_of(1234, None), None);
    }

    /// Live: a process spawned on a PTY is its own foreground group
    /// leader, so the probe reports idle with no name.
    #[cfg(not(windows))]
    #[test]
    fn foreground_of_pty_child_reports_idle() {
        use portable_pty::{native_pty_system, CommandBuilder, PtySize};

        let pair = native_pty_system()
            .openpty(PtySize {
                rows: 24,
                cols: 80,
                pixel_width: 0,
                pixel_height: 0,
            })
            .expect("openpty");
        let mut cmd = CommandBuilder::new("sleep");
        cmd.arg("30");
        let child = pair.slave.spawn_command(cmd).expect("spawn sleep");
        let pid = child.process_id().expect("child pid");
        drop(pair.slave);
        let fd = pair.master.as_raw_fd().expect("master fd");
        let probed = foreground_of(pid, Some(fd));
        let _ = child.clone_killer().kill();
        drop(pair.master);
        assert_eq!(
            probed,
            Some(Foreground {
                pid,
                busy: false,
                name: None
            })
        );
    }
}
