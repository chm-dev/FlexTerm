//! `flexterm <path>[:line]` — open files / start terminals from a shell.
//! A second launch forwards its args via the single-instance plugin, which
//! parses them here and queues requests for the renderer (which drains
//! via `take_pending_opens`). Disambiguation is by stat: file → editor,
//! directory → terminal; `--editor`/`--terminal`/`--cwd` force the kind,
//! `--shell` applies to terminals. `--from-inside` marks a launch typed
//! in a FlexTerm-spawned shell: the callback runs in the first instance,
//! so the launching shell cannot be detected from its environment.
//! Relative paths resolve against the launching process's cwd. The
//! pending queue is a process-global `OnceLock`, not `AppState`: the
//! single-instance callback runs before `setup` manages state.

use serde::Serialize;
use std::path::Path;
use std::sync::{Mutex, OnceLock};

/// Event pinged after requests are queued; the renderer drains on
/// receipt. The queue is the source of truth, so an early ping is
/// never lost.
pub const OPEN_REQUESTS_EVENT: &str = "flexterm-open-requests";

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    tag = "kind"
)]
pub enum OpenRequest {
    /// Open `path` (absolute) in the editor, optionally at `line` (1-based).
    /// `from_inside`: launches from a FlexTerm-spawned shell land in the
    /// next tabset; outside launches use the active one. `rename_all_fields`
    /// is required: `rename_all` alone does not rename struct-variant
    /// fields, so the renderer would miss `fromInside`.
    #[serde(rename = "file")]
    File {
        path: String,
        line: Option<u32>,
        from_inside: bool,
    },
    /// Start a terminal in `cwd` (absolute), with `shell` when given.
    /// `from_inside` means the same as for `File`.
    #[serde(rename = "terminal")]
    Terminal {
        cwd: String,
        shell: Option<String>,
        from_inside: bool,
    },
    /// The argument named no file or directory; rendered as a toast.
    #[serde(rename = "error")]
    Error { message: String },
}

static PENDING_OPENS: OnceLock<Mutex<Vec<OpenRequest>>> = OnceLock::new();

fn pending() -> &'static Mutex<Vec<OpenRequest>> {
    PENDING_OPENS.get_or_init(|| Mutex::new(Vec::new()))
}

/// Queue requests, appending: a second launch must not drop earlier
/// requests still starting.
pub fn queue_open_requests(requests: Vec<OpenRequest>) {
    if requests.is_empty() {
        return;
    }
    if let Ok(mut guard) = pending().lock() {
        guard.extend(requests);
    }
}

/// Drain every queued request in arrival order. Idempotent, so the
/// mount and event drains cannot double-open.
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

/// True for the program-name token (`flexterm[.exe]`), which may appear
/// as argv[0] and must never be treated as a path.
fn is_program_name(token: &str) -> bool {
    let base = token.rsplit(['/', '\\']).next().unwrap_or(token);
    base.eq_ignore_ascii_case("flexterm") || base.eq_ignore_ascii_case("flexterm.exe")
}

/// Path-like for the line-suffix rule: a separator, or a dot in the
/// last segment (so `C:` and bare words are not misread).
fn looks_like_path(s: &str) -> bool {
    s.contains('/') || s.contains('\\') || s.rsplit(['/', '\\']).next().unwrap_or(s).contains('.')
}

/// Strip one trailing non-zero `:digits`, if present.
fn numeric_tail(s: &str) -> Option<(String, u32)> {
    let (head, tail) = s.rsplit_once(':')?;
    if tail.is_empty() || !tail.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let n: u32 = tail.parse().ok()?;
    (n != 0).then_some((head.to_owned(), n))
}

/// Split a trailing `:line` / `:line:col` suffix off `s` (see
/// [`looks_like_path`]). The column is dropped: the editor reveals a
/// line, not a column.
fn split_line_suffix(s: &str) -> (String, Option<u32>) {
    let Some((head, line)) = numeric_tail(s) else {
        return (s.to_owned(), None);
    };
    // `path:42:3`: the first tail was the column; the line is in `head`.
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

/// Resolve `p` against `cwd` when relative. No canonicalisation: a
/// non-existent path must surface as an `Error` naming what was typed.
fn resolve_path(p: &str, cwd: &str) -> String {
    let joined = if Path::new(p).is_absolute() || cwd.is_empty() {
        std::path::PathBuf::from(p)
    } else {
        Path::new(cwd).join(p)
    };
    // Drop `.` segments so `--cwd .` yields cwd itself.
    let mut out = std::path::PathBuf::new();
    for comp in joined.components() {
        if comp != std::path::Component::CurDir {
            out.push(comp.as_os_str());
        }
    }
    out.to_string_lossy().into_owned()
}

/// Build a file request, validating against the filesystem.
fn file_request(raw: &str, cwd: &str, from_inside: bool) -> OpenRequest {
    let (path_part, line) = split_line_suffix(raw);
    let resolved = resolve_path(&path_part, cwd);
    if Path::new(&resolved).is_file() {
        return OpenRequest::File {
            path: resolved,
            line,
            from_inside,
        };
    }
    // Bare names (`Makefile:12`) carry no separator/dot for
    // `split_line_suffix`; retry with the numeric tail stripped. A
    // literal `Makefile:12` file already won the primary pass.
    if let Some((head, line)) = split_numeric_suffix(raw) {
        let resolved = resolve_path(&head, cwd);
        if Path::new(&resolved).is_file() {
            return OpenRequest::File {
                path: resolved,
                line,
                from_inside,
            };
        }
    }
    OpenRequest::Error {
        message: format!("{raw} is not a file"),
    }
}

/// Build a terminal request, validating the directory exists. A
/// trailing `:line` is stripped first: `<dir>:42` names the directory.
fn terminal_request(raw: &str, cwd: &str, shell: Option<&str>, from_inside: bool) -> OpenRequest {
    let (path_part, _) = split_line_suffix(raw);
    let resolved = resolve_path(&path_part, cwd);
    if Path::new(&resolved).is_dir() {
        return OpenRequest::Terminal {
            cwd: resolved,
            shell: shell.map(str::to_owned),
            from_inside,
        };
    }
    if let Some((head, _)) = split_numeric_suffix(raw) {
        let resolved = resolve_path(&head, cwd);
        if Path::new(&resolved).is_dir() {
            return OpenRequest::Terminal {
                cwd: resolved,
                shell: shell.map(str::to_owned),
                from_inside,
            };
        }
    }
    OpenRequest::Error {
        message: format!("{raw} is not a directory"),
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
        // Bare `sub:42` / `Makefile:12`: neither primary pass matched;
        // delegate so the numeric-suffix retry in each builder applies.
        if let Some((head, _)) = split_numeric_suffix(raw) {
            let resolved = resolve_path(&head, cwd);
            if Path::new(&resolved).is_file() {
                return file_request(raw, cwd, from_inside);
            }
            if Path::new(&resolved).is_dir() {
                return terminal_request(raw, cwd, shell, from_inside);
            }
        }
        OpenRequest::Error {
            message: format!("{raw} is not a file or directory"),
        }
    }
}

/// Strip a trailing `:digits` / `:digits:digits` with no
/// separator/dot requirement (`sub:42`, `Makefile:12`). A
/// single-letter head is a drive (`C:42`), never a line suffix.
fn split_numeric_suffix(raw: &str) -> Option<(String, Option<u32>)> {
    let (head, line) = numeric_tail(raw)?;
    if let Some((base, first_line)) = numeric_tail(&head) {
        return (!is_drive_letter(&base)).then_some((base, Some(first_line)));
    }
    (!is_drive_letter(&head)).then_some((head, Some(line)))
}

fn is_drive_letter(s: &str) -> bool {
    s.len() == 1 && s.bytes().next().is_some_and(|b| b.is_ascii_alphabetic())
}

/// Split `--flag=value` into `(flag, Some(value))`; plain `--flag` yields
/// `(flag, None)`.
fn split_flag(token: &str) -> (String, Option<String>) {
    match token.split_once('=') {
        Some((flag, value)) if flag.starts_with("--") => (flag.to_owned(), Some(value.to_owned())),
        _ => (token.to_owned(), None),
    }
}

/// Parse CLI args (argv[0] tolerated) into open requests. Window flags
/// (`--toggle`/`--hidden`/`--webgl`) and unknown flags produce none.
/// The last `--shell` wins for every terminal request, regardless of
/// position; a flag missing its value yields an `Error` request.
pub fn parse_cli_args(args: &[String], cwd: &str) -> Vec<OpenRequest> {
    let mut rest: &[String] = args;
    if rest.first().map(|t| is_program_name(t)).unwrap_or(false) {
        rest = &rest[1..];
    }
    let from_inside = rest
        .iter()
        .any(|token| token == "--from-inside" || token.starts_with("--from-inside="));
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
            "--toggle" | "--hidden" | "--webgl" | "--from-inside" => {}
            "--editor" | "-e" => match take_value(&mut i) {
                Some(v) => requests.push(file_request(&v, cwd, from_inside)),
                None => requests.push(OpenRequest::Error {
                    message: format!("{flag} needs a file path"),
                }),
            },
            "--terminal" | "-t" | "--cwd" | "-C" => match take_value(&mut i) {
                Some(v) => {
                    // Resolve now, patch the shell below so a later
                    // `--shell` still applies.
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
                // Unknown flag: skip, so a future flag cannot turn a
                // file open into a spurious error.
            }
            _ => requests.push(positional_request(
                &flag,
                cwd,
                shell.as_deref(),
                from_inside,
            )),
        }
        i += 1;
    }
    // Re-apply unconditionally: a later `--shell` must win over the
    // shell attached at build time.
    if let Some(shell) = shell {
        for request in &mut requests {
            if let OpenRequest::Terminal { shell: target, .. } = request {
                *target = Some(shell.clone());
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
            parse_cli_args(&args(&["flexterm", &file.to_string_lossy()]), &cwd),
            vec![OpenRequest::File {
                path: file.to_string_lossy().into_owned(),
                line: None,
                from_inside: false,
            }]
        );
        assert_eq!(
            parse_cli_args(&args(&["flexterm", &sub.to_string_lossy()]), &cwd),
            vec![OpenRequest::Terminal {
                cwd: sub.to_string_lossy().into_owned(),
                shell: None,
                from_inside: false,
            }]
        );
        assert_eq!(
            parse_cli_args(&args(&["flexterm", "notes.txt:7"]), &cwd),
            vec![OpenRequest::File {
                path: file.to_string_lossy().into_owned(),
                line: Some(7),
                from_inside: false,
            }]
        );
        assert_eq!(
            parse_cli_args(&args(&["notes.txt"]), &cwd),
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

        assert_eq!(
            parse_cli_args(
                &args(&["--editor", "a.rs:3", "--cwd", ".", "--shell", "zsh"]),
                &cwd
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
        assert_eq!(
            parse_cli_args(&args(&["--editor=a.rs"]), &cwd),
            vec![OpenRequest::File {
                path: file.to_string_lossy().into_owned(),
                line: None,
                from_inside: false,
            }]
        );
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn from_inside_flag_is_stamped_on_file_and_terminal_requests() {
        let dir = temp_dir("inside");
        let file = dir.join("x.rs");
        std::fs::write(&file, "").unwrap();
        let cwd = dir.to_string_lossy().into_owned();
        assert_eq!(
            parse_cli_args(&args(&["--from-inside", "x.rs", "."]), &cwd),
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
        assert_eq!(
            parse_cli_args(&args(&["x.rs"]), &cwd),
            vec![OpenRequest::File {
                path: file.to_string_lossy().into_owned(),
                line: None,
                from_inside: false,
            }]
        );
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn open_requests_serialise_from_inside_as_from_inside() {
        // The renderer reads `fromInside`; `rename_all` alone would emit
        // the Rust field name `from_inside` for struct-variant fields.
        let json = serde_json::to_value(OpenRequest::File {
            path: "/tmp/x.rs".to_owned(),
            line: Some(3),
            from_inside: true,
        })
        .unwrap();
        assert_eq!(json["kind"], "file");
        assert_eq!(json["fromInside"], true);
        assert!(json.get("from_inside").is_none(), "{json}");
        let json = serde_json::to_value(OpenRequest::Terminal {
            cwd: "/tmp".to_owned(),
            shell: None,
            from_inside: false,
        })
        .unwrap();
        assert_eq!(json["fromInside"], false);
    }

    #[test]
    fn directory_with_line_suffix_opens_terminal_in_the_directory() {
        let dir = temp_dir("dirline");
        let sub = dir.join("sub");
        std::fs::create_dir(&sub).unwrap();
        let cwd = dir.to_string_lossy().into_owned();
        let raw = format!("{}:42", sub.display());
        assert_eq!(
            parse_cli_args(&args(&[&raw]), &cwd),
            vec![OpenRequest::Terminal {
                cwd: sub.to_string_lossy().into_owned(),
                shell: None,
                from_inside: false,
            }]
        );
        assert_eq!(
            parse_cli_args(&args(&["--cwd", &raw]), &cwd),
            vec![OpenRequest::Terminal {
                cwd: sub.to_string_lossy().into_owned(),
                shell: None,
                from_inside: false,
            }]
        );
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn explicit_shell_flag_wins_regardless_of_position() {
        let dir = temp_dir("shellprec");
        let cwd = dir.to_string_lossy().into_owned();
        assert_eq!(
            parse_cli_args(&args(&["--shell", "zsh", "--cwd", "."]), &cwd),
            vec![OpenRequest::Terminal {
                cwd: cwd.clone(),
                shell: Some("zsh".to_owned()),
                from_inside: false,
            }]
        );
        assert_eq!(
            parse_cli_args(
                &args(&["--shell", "bash", "--cwd", ".", "--shell", "fish"]),
                &cwd
            ),
            vec![OpenRequest::Terminal {
                cwd,
                shell: Some("fish".to_owned()),
                from_inside: false,
            }]
        );
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn missing_or_wrong_kind_is_an_error_request() {
        let dir = temp_dir("err");
        let cwd = dir.to_string_lossy().into_owned();
        assert_eq!(
            parse_cli_args(&args(&["nope.txt"]), &cwd),
            vec![OpenRequest::Error {
                message: "nope.txt is not a file or directory".to_owned()
            }]
        );
        assert_eq!(
            parse_cli_args(&args(&["--cwd", "nope"]), &cwd),
            vec![OpenRequest::Error {
                message: "nope is not a directory".to_owned()
            }]
        );
        assert_eq!(
            parse_cli_args(&args(&["--editor"]), &cwd),
            vec![OpenRequest::Error {
                message: "--editor needs a file path".to_owned()
            }]
        );
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn window_flags_and_unknown_flags_produce_no_requests() {
        assert!(parse_cli_args(&args(&["flexterm", "--toggle"]), "/tmp").is_empty());
        assert!(parse_cli_args(&args(&["--hidden", "--future-flag"]), "/tmp").is_empty());
        assert!(parse_cli_args(&[], "/tmp").is_empty());
    }

    #[test]
    fn bare_names_with_line_suffix_open_the_stripped_path() {
        let dir = temp_dir("bareline");
        let sub = dir.join("sub");
        std::fs::create_dir(&sub).unwrap();
        let makefile = dir.join("Makefile");
        std::fs::write(&makefile, "x").unwrap();
        // A literal colon-named file must still win over line stripping.
        let colon_file = dir.join("foo:42");
        std::fs::write(&colon_file, "x").unwrap();
        let cwd = dir.to_string_lossy().into_owned();

        assert_eq!(
            parse_cli_args(&args(&["sub:42"]), &cwd),
            vec![OpenRequest::Terminal {
                cwd: sub.to_string_lossy().into_owned(),
                shell: None,
                from_inside: false,
            }]
        );
        assert_eq!(
            parse_cli_args(&args(&["--cwd", "sub:42"]), &cwd),
            vec![OpenRequest::Terminal {
                cwd: sub.to_string_lossy().into_owned(),
                shell: None,
                from_inside: false,
            }]
        );
        assert_eq!(
            parse_cli_args(&args(&["Makefile:12"]), &cwd),
            vec![OpenRequest::File {
                path: makefile.to_string_lossy().into_owned(),
                line: Some(12),
                from_inside: false,
            }]
        );
        assert_eq!(
            parse_cli_args(&args(&["Makefile:12:3"]), &cwd),
            vec![OpenRequest::File {
                path: makefile.to_string_lossy().into_owned(),
                line: Some(12),
                from_inside: false,
            }]
        );
        assert_eq!(
            parse_cli_args(&args(&["--editor", "Makefile:12"]), &cwd),
            vec![OpenRequest::File {
                path: makefile.to_string_lossy().into_owned(),
                line: Some(12),
                from_inside: false,
            }]
        );
        assert_eq!(
            parse_cli_args(&args(&["foo:42"]), &cwd),
            vec![OpenRequest::File {
                path: colon_file.to_string_lossy().into_owned(),
                line: None,
                from_inside: false,
            }]
        );
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn relative_and_spaced_directories_open_terminals() {
        let dir = temp_dir("relspaced");
        let sub = dir.join("my dir");
        std::fs::create_dir(&sub).unwrap();
        let cwd = dir.to_string_lossy().into_owned();
        assert_eq!(
            parse_cli_args(&args(&["my dir"]), &cwd),
            vec![OpenRequest::Terminal {
                cwd: sub.to_string_lossy().into_owned(),
                shell: None,
                from_inside: false,
            }]
        );
        assert_eq!(
            parse_cli_args(&args(&["--from-inside", "my dir"]), &cwd),
            vec![OpenRequest::Terminal {
                cwd: sub.to_string_lossy().into_owned(),
                shell: None,
                from_inside: true,
            }]
        );
        std::fs::remove_dir_all(&dir).ok();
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
        assert!(!take_pending_opens().iter().any(|r| matches!(
            r,
            OpenRequest::File { path, .. } if path.contains("flexterm-cli-drain-")
        )));
    }
}
