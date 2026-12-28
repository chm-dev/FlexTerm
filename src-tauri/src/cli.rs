//! `flexterm <path>[:line]` — open files / start terminals from a shell.
//!
//! The binary is its own CLI entry point: a second launch forwards its args
//! to the running instance through the single-instance plugin (see
//! `lib.rs`), which parses them here and queues the resulting requests for
//! the renderer. A first launch parses its own argv the same way in
//! `setup`. The renderer drains the queue via `take_pending_opens` (once on
//! mount and again whenever the `flexterm-open-requests` event fires) and
//! funnels each request through the existing `openFilePathInEditor` /
//! `addNewTerminal` paths — no PTY or layout logic is duplicated here.
//!
//! Disambiguation is by stat: an existing regular file opens in the editor,
//! an existing directory starts a terminal there. `--editor` / `--terminal`
//! / `--cwd` force the kind; `--shell <id>` applies to terminal requests.
//! Relative paths resolve against the launching process's cwd (the
//! single-instance callback supplies it; a first launch uses
//! `std::env::current_dir`). A path that is neither file nor directory
//! becomes an `Error` request so the renderer can toast it instead of the
//! second process failing silently.
//!
//! The pending queue is a process-global `OnceLock`, not `AppState`: the
//! single-instance callback runs during plugin init, before `setup` manages
//! state, so it cannot reach `AppState` — but it can always queue.

use serde::Serialize;
use std::path::Path;
use std::sync::{Mutex, OnceLock};

/// Event pinged (unit payload) after new requests are queued; the renderer
/// drains the queue on receipt. The queue is the source of truth, so a ping
/// that arrives before the renderer has subscribed is never lost.
pub const OPEN_REQUESTS_EVENT: &str = "flexterm-open-requests";

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum OpenRequest {
    /// Open `path` (absolute) in the editor, optionally at `line` (1-based).
    /// `from_inside` marks a launch from a FlexTerm-spawned shell (the
    /// `FLEXTERM_BIN` spawn marker was inherited): those opens land in the
    /// next tabset, while outside launches use the active/last-active one.
    #[serde(rename = "file")]
    File {
        path: String,
        line: Option<u32>,
        from_inside: bool,
    },
    /// Start a terminal in `cwd` (absolute), with `shell` when given.
    /// `from_inside` carries the same placement meaning as for `File`.
    #[serde(rename = "terminal")]
    Terminal {
        cwd: String,
        shell: Option<String>,
        from_inside: bool,
    },
    /// The argument named no file or directory; the renderer toasts this.
    #[serde(rename = "error")]
    Error { message: String },
}

static PENDING_OPENS: OnceLock<Mutex<Vec<OpenRequest>>> = OnceLock::new();

fn pending() -> &'static Mutex<Vec<OpenRequest>> {
    PENDING_OPENS.get_or_init(|| Mutex::new(Vec::new()))
}

/// Queue requests for the renderer. Append (not replace): a second launch
/// while the first is still starting must not drop earlier requests.
pub fn queue_open_requests(requests: Vec<OpenRequest>) {
    if requests.is_empty() {
        return;
    }
    if let Ok(mut guard) = pending().lock() {
        guard.extend(requests);
    }
}

/// Drain every queued request (in arrival order). Idempotent: a second
/// drain returns an empty vec, so the mount drain and the event drain can
/// both run without double-opening.
pub fn take_pending_opens() -> Vec<OpenRequest> {
    pending()
        .lock()
        .map(|mut guard| std::mem::take(&mut *guard))
        .unwrap_or_default()
}

/// Renderer drain: `{success:true, requests:[...]}` (never rejects).
#[tauri::command]
pub fn take_pending_opens_cmd() -> serde_json::Value {
    serde_json::json!({
        "success": true,
        "requests": take_pending_opens(),
    })
}

/// True for the program-name token (`flexterm` / `flexterm.exe`), which the
/// single-instance callback may include as argv[0] (Linux) and which must
/// never be treated as a path.
fn is_program_name(token: &str) -> bool {
    let base = token.rsplit(['/', '\\']).next().unwrap_or(token);
    base.eq_ignore_ascii_case("flexterm") || base.eq_ignore_ascii_case("flexterm.exe")
}

/// Does `s` look like a path for the line-suffix rule: a separator, or a
/// dot in the last segment (so `C:` and bare words are not misread, while
/// `C:/x.rs` and `main.rs` are).
fn looks_like_path(s: &str) -> bool {
    s.contains('/') || s.contains('\\') || s.rsplit(['/', '\\']).next().unwrap_or(s).contains('.')
}

/// Strip one trailing `:digits` (non-zero), if present.
fn numeric_tail(s: &str) -> Option<(String, u32)> {
    let (head, tail) = s.rsplit_once(':')?;
    if tail.is_empty() || !tail.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let n: u32 = tail.parse().ok()?;
    (n != 0).then_some((head.to_owned(), n))
}

/// Split a trailing `:line` / `:line:col` suffix off `s`, when it really
/// looks like one (see [`looks_like_path`]). Returns `(path, line)`; the
/// column, when present, is dropped (the editor reveals a line, not a
/// column).
fn split_line_suffix(s: &str) -> (String, Option<u32>) {
    let Some((head, line)) = numeric_tail(s) else {
        return (s.to_owned(), None);
    };
    // `path:42:3` — the first tail was the column; the line is in `head`.
    if let Some((base, first_line)) = numeric_tail(&head) {
        return if looks_like_path(&base) {
            (base, Some(first_line))
        } else {
            (s.to_owned(), None)
        };
    }
    if looks_like_path(&head) {
        (head, Some(line))
    } else {
        (s.to_owned(), None)
    }
}

/// Resolve `p` against `cwd` when relative; absolute paths pass through.
/// No canonicalisation: a non-existent path must still surface as an
/// `Error` naming what the user typed, and symlinks are the user's business.
fn resolve_path(p: &str, cwd: &str) -> String {
    let joined = if Path::new(p).is_absolute() || cwd.is_empty() {
        std::path::PathBuf::from(p)
    } else {
        Path::new(cwd).join(p)
    };
    // Drop `.` segments so `--cwd .` yields cwd itself and `./x` yields
    // `cwd/x`, matching what a shell would report.
    let mut out = std::path::PathBuf::new();
    for comp in joined.components() {
        if comp != std::path::Component::CurDir {
            out.push(comp.as_os_str());
        }
    }
    out.to_string_lossy().into_owned()
}

/// Build a file request from an explicit or positional argument, validating
/// against the filesystem (relative paths resolved first).
fn file_request(raw: &str, cwd: &str, from_inside: bool) -> OpenRequest {
    let (path_part, line) = split_line_suffix(raw);
    let resolved = resolve_path(&path_part, cwd);
    if Path::new(&resolved).is_file() {
        OpenRequest::File {
            path: resolved,
            line,
            from_inside,
        }
    } else {
        OpenRequest::Error {
            message: format!("{raw} is not a file"),
        }
    }
}

/// Build a terminal request, validating the directory exists.
fn terminal_request(raw: &str, cwd: &str, shell: Option<&str>, from_inside: bool) -> OpenRequest {
    let resolved = resolve_path(raw, cwd);
    if Path::new(&resolved).is_dir() {
        OpenRequest::Terminal {
            cwd: resolved,
            shell: shell.map(str::to_owned),
            from_inside,
        }
    } else {
        OpenRequest::Error {
            message: format!("{raw} is not a directory"),
        }
    }
}

/// Positional argument: file → editor, directory → terminal, else error.
fn positional_request(raw: &str, cwd: &str, shell: Option<&str>, from_inside: bool) -> OpenRequest {
    let (path_part, _) = split_line_suffix(raw);
    let resolved = resolve_path(&path_part, cwd);
    if Path::new(&resolved).is_file() {
        file_request(raw, cwd, from_inside)
    } else if Path::new(&resolved).is_dir() {
        terminal_request(raw, cwd, shell, from_inside)
    } else {
        OpenRequest::Error {
            message: format!("{raw} is not a file or directory"),
        }
    }
}

/// Split `--flag=value` into `(flag, Some(value))`; plain `--flag` yields
/// `(flag, None)`.
fn split_flag(token: &str) -> (String, Option<String>) {
    match token.split_once('=') {
        Some((flag, value)) if flag.starts_with("--") => {
            (flag.to_owned(), Some(value.to_owned()))
        }
        _ => (token.to_owned(), None),
    }
}

/// Parse CLI args (argv[0] tolerated but not required) into open requests.
/// `--toggle` / `--hidden` / `--webgl` are window flags handled elsewhere
/// and produce no requests; unknown flags are skipped. A `--shell` value
/// applies to every terminal request in this invocation, regardless of
/// position. A flag missing its value yields an `Error` request.
/// `from_inside` is stamped onto every file/terminal request: true only
/// when the launching process inherited the `FLEXTERM_BIN` spawn marker
/// (see `lib.rs`), i.e. it was typed inside a FlexTerm-spawned shell.
pub fn parse_cli_args(args: &[String], cwd: &str, from_inside: bool) -> Vec<OpenRequest> {
    let mut rest: &[String] = args;
    if rest.first().map(|t| is_program_name(t)).unwrap_or(false) {
        rest = &rest[1..];
    }
    let mut requests: Vec<OpenRequest> = Vec::new();
    let mut shell: Option<String> = None;
    let mut i = 0;
    while i < rest.len() {
        let (flag, inline_value) = split_flag(&rest[i]);
        // Value-taking flags: consume the next token when no `=` form.
        let take_value = |i: &mut usize| -> Option<String> {
            if let Some(v) = inline_value.clone() {
                return Some(v);
            }
            *i += 1;
            rest.get(*i).cloned()
        };
        match flag.as_str() {
            "--toggle" | "--hidden" | "--webgl" => {}
            "--editor" | "-e" => match take_value(&mut i) {
                Some(v) => requests.push(file_request(&v, cwd, from_inside)),
                None => requests.push(OpenRequest::Error {
                    message: format!("{flag} needs a file path"),
                }),
            },
            "--terminal" | "-t" | "--cwd" | "-C" => match take_value(&mut i) {
                Some(v) => {
                    // Terminal requests are built at the end so a later
                    // `--shell` applies to them too; stash via a marker by
                    // resolving now and patching the shell below.
                    requests.push(terminal_request(&v, cwd, shell.as_deref(), from_inside));
                }
                None => requests.push(OpenRequest::Error {
                    message: format!("{flag} needs a directory"),
                }),
            },
            "--shell" | "-s" => match take_value(&mut i) {
                Some(v) => shell = Some(v),
                None => requests.push(OpenRequest::Error {
                    message: format!("{flag} needs a shell id"),
                }),
            },
            _ if flag.starts_with('-') && flag.len() > 1 => {
                // Unknown flag: skip (forward-compatible; a future flag
                // must not turn a file open into a spurious error).
            }
            _ => requests.push(positional_request(&flag, cwd, shell.as_deref(), from_inside)),
        }
        i += 1;
    }
    if let Some(shell) = shell {
        for request in &mut requests {
            if let OpenRequest::Terminal { shell: target, .. } = request {
                if target.is_none() {
                    *target = Some(shell.clone());
                }
            }
        }
    }
    requests
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(items: &[&str]) -> Vec<String> {
        items.iter().map(|s| (*s).to_owned()).collect()
    }

    fn temp_dir(tag: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "flexterm-cli-{tag}-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn split_line_suffix_handles_line_and_line_col() {
        assert_eq!(
            split_line_suffix("src/main.rs:42"),
            ("src/main.rs".to_owned(), Some(42))
        );
        assert_eq!(
            split_line_suffix("src/main.rs:42:3"),
            ("src/main.rs".to_owned(), Some(42))
        );
        assert_eq!(
            split_line_suffix("/abs/path.rs:1"),
            ("/abs/path.rs".to_owned(), Some(1))
        );
        assert_eq!(
            split_line_suffix("C:/Users/x/main.rs:42"),
            ("C:/Users/x/main.rs".to_owned(), Some(42))
        );
        // No suffix, drive letter alone, and zero line are not suffixes.
        assert_eq!(split_line_suffix("main.rs"), ("main.rs".to_owned(), None));
        assert_eq!(split_line_suffix("C:"), ("C:".to_owned(), None));
        assert_eq!(
            split_line_suffix("main.rs:0"),
            ("main.rs:0".to_owned(), None)
        );
        assert_eq!(
            split_line_suffix("main.rs:abc"),
            ("main.rs:abc".to_owned(), None)
        );
    }

    #[test]
    fn positional_file_opens_in_editor_and_dir_opens_terminal() {
        let dir = temp_dir("pos");
        let file = dir.join("notes.txt");
        std::fs::write(&file, "hi").unwrap();
        let sub = dir.join("sub");
        std::fs::create_dir(&sub).unwrap();
        let cwd = dir.to_string_lossy().into_owned();

        assert_eq!(
            parse_cli_args(&args(&["flexterm", &file.to_string_lossy()]), &cwd, false),
            vec![OpenRequest::File {
                path: file.to_string_lossy().into_owned(),
                line: None,
                from_inside: false,
            }]
        );
        assert_eq!(
            parse_cli_args(&args(&["flexterm", &sub.to_string_lossy()]), &cwd, false),
            vec![OpenRequest::Terminal {
                cwd: sub.to_string_lossy().into_owned(),
                shell: None,
                from_inside: false,
            }]
        );
        // Relative path resolves against the supplied cwd.
        assert_eq!(
            parse_cli_args(&args(&["flexterm", "notes.txt:7"]), &cwd, false),
            vec![OpenRequest::File {
                path: file.to_string_lossy().into_owned(),
                line: Some(7),
                from_inside: false,
            }]
        );
        // argv[0] absent is fine too.
        assert_eq!(
            parse_cli_args(&args(&["notes.txt"]), &cwd, false),
            vec![OpenRequest::File {
                path: file.to_string_lossy().into_owned(),
                line: None,
                from_inside: false,
            }]
        );
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn explicit_flags_force_kind_and_shell_applies_to_terminals() {
        let dir = temp_dir("flags");
        let file = dir.join("a.rs");
        std::fs::write(&file, "").unwrap();
        let cwd = dir.to_string_lossy().into_owned();

        // --editor on a file, --cwd on the dir, --shell after them still
        // applies to the terminal request.
        assert_eq!(
            parse_cli_args(
                &args(&["--editor", "a.rs:3", "--cwd", ".", "--shell", "zsh"]),
                &cwd,
                false
            ),
            vec![
                OpenRequest::File {
                    path: file.to_string_lossy().into_owned(),
                    line: Some(3),
                    from_inside: false,
                },
                OpenRequest::Terminal {
                    cwd: cwd.clone(),
                    shell: Some("zsh".to_owned()),
                    from_inside: false,
                },
            ]
        );
        // `--flag=value` form.
        assert_eq!(
            parse_cli_args(&args(&["--editor=a.rs"]), &cwd, false),
            vec![OpenRequest::File {
                path: file.to_string_lossy().into_owned(),
                line: None,
                from_inside: false,
            }]
        );
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn from_inside_is_stamped_on_file_and_terminal_requests() {
        let dir = temp_dir("inside");
        let file = dir.join("x.rs");
        std::fs::write(&file, "").unwrap();
        let cwd = dir.to_string_lossy().into_owned();
        assert_eq!(
            parse_cli_args(&args(&["x.rs", "."]), &cwd, true),
            vec![
                OpenRequest::File {
                    path: file.to_string_lossy().into_owned(),
                    line: None,
                    from_inside: true,
                },
                OpenRequest::Terminal {
                    cwd: cwd.clone(),
                    shell: None,
                    from_inside: true,
                },
            ]
        );
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn missing_or_wrong_kind_is_an_error_request() {
        let dir = temp_dir("err");
        let cwd = dir.to_string_lossy().into_owned();
        assert_eq!(
            parse_cli_args(&args(&["nope.txt"]), &cwd, false),
            vec![OpenRequest::Error {
                message: "nope.txt is not a file or directory".to_owned()
            }]
        );
        assert_eq!(
            parse_cli_args(&args(&["--cwd", "nope"]), &cwd, false),
            vec![OpenRequest::Error {
                message: "nope is not a directory".to_owned()
            }]
        );
        assert_eq!(
            parse_cli_args(&args(&["--editor"]), &cwd, false),
            vec![OpenRequest::Error {
                message: "--editor needs a file path".to_owned()
            }]
        );
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn window_flags_and_unknown_flags_produce_no_requests() {
        assert!(parse_cli_args(&args(&["flexterm", "--toggle"]), "/tmp", false).is_empty());
        assert!(parse_cli_args(&args(&["--hidden", "--future-flag"]), "/tmp", false).is_empty());
        assert!(parse_cli_args(&[], "/tmp", false).is_empty());
    }

    #[test]
    fn pending_queue_drains_once_in_arrival_order() {
        // The queue is process-global; use unique sentinel paths so a
        // leftover from another test cannot confuse the assertion.
        let marker = format!(
            "flexterm-cli-drain-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        );
        queue_open_requests(vec![OpenRequest::File {
            path: marker.clone(),
            line: None,
            from_inside: false,
        }]);
        let drained = take_pending_opens();
        assert!(
            drained.contains(&OpenRequest::File {
                path: marker,
                line: None,
                from_inside: false,
            }),
            "queued request missing: {drained:?}"
        );
        // The sentinel itself is gone after the drain.
        assert!(!take_pending_opens().iter().any(|r| matches!(
            r,
            OpenRequest::File { path, .. } if path.contains("flexterm-cli-drain-")
        )));
    }
}
