//! The shell list is an **ordered** array, not a map: the renderer maps
//! it in order and the fallback shell is "whatever is available", so
//! order is explicit here. Windows keeps cmd/pwsh/wps/wsl, `where`
//! existence checks and OSC 7 cwd hooks. Unix: bash/zsh/fish/sh,
//! `$SHELL` detected and reordered first, `/etc/shells` extras after
//! the defaults, and a pure PATH/executable-bit scan instead of
//! spawning `which`. Cwd there comes from `/proc/<pid>/cwd`.

use std::collections::BTreeMap;
use std::path::Path;
#[cfg(not(windows))]
use std::path::PathBuf;
use std::sync::Mutex;

#[cfg(windows)]
use std::process::Command;

/// `CREATE_NO_WINDOW` — `where` must never flash a console.
#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[derive(Clone, Debug, serde::Serialize)]
pub struct ShellDef {
    pub id: String,
    pub name: String,
    pub executable: String,
    pub args: Vec<String>,
    pub cwd: String,
    pub env: BTreeMap<String, String>,
    pub icon: String,
}

impl ShellDef {
    fn new(id: &str, name: &str, executable: &str, args: &[&str], icon: &str) -> Self {
        Self {
            id: id.to_owned(),
            name: name.to_owned(),
            executable: executable.to_owned(),
            args: args.iter().map(|s| (*s).to_owned()).collect(),
            cwd: "${HOMEPATH}".to_owned(),
            env: BTreeMap::new(),
            icon: icon.to_owned(),
        }
    }
}

#[cfg(windows)]
fn defaults() -> Vec<ShellDef> {
    vec![
        ShellDef::new("cmd", "Command Prompt", "cmd.exe", &["/k"], "cmd"),
        ShellDef::new(
            "powershell",
            "PowerShell 7",
            "pwsh.exe",
            &["-NoExit"],
            "powershell",
        ),
        ShellDef::new(
            "wps",
            "Windows PowerShell",
            "powershell.exe",
            &["-NoExit"],
            "powershell",
        ),
        ShellDef::new("wsl", "WSL", "wsl.exe", &[], "wsl"),
    ]
}

#[cfg(not(windows))]
fn defaults() -> Vec<ShellDef> {
    vec![
        ShellDef::new("bash", "Bash", "bash", &[], "bash"),
        ShellDef::new("zsh", "Zsh", "zsh", &[], "zsh"),
        ShellDef::new("fish", "Fish", "fish", &[], "fish"),
        ShellDef::new("sh", "Sh", "sh", &[], "sh"),
    ]
}

/// Expands `${VAR}` placeholders. `HOMEPATH` maps to the real home
/// directory — the `HOMEPATH` *env var* is only the relative part.
/// An unresolvable placeholder is left verbatim.
pub fn resolve_env_variables(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut rest = s;

    while let Some(start) = rest.find("${") {
        out.push_str(&rest[..start]);
        match rest[start + 2..].find('}') {
            Some(end) => {
                let var = &rest[start + 2..start + 2 + end];
                let value = if var == "HOMEPATH" {
                    home_dir()
                } else {
                    std::env::var(var).ok()
                };
                match value {
                    Some(v) => out.push_str(&v),
                    None => out.push_str(&rest[start..start + 2 + end + 1]),
                }
                rest = &rest[start + 2 + end + 1..];
            }
            None => {
                out.push_str(&rest[start..]);
                rest = "";
            }
        }
    }

    out.push_str(rest);
    out
}

#[cfg(windows)]
fn home_dir() -> Option<String> {
    std::env::var_os("USERPROFILE")
        .or_else(|| std::env::var_os("HOME"))
        .map(|p| p.to_string_lossy().into_owned())
}

#[cfg(not(windows))]
fn home_dir() -> Option<String> {
    std::env::var_os("HOME").map(|p| p.to_string_lossy().into_owned())
}

/// Absolute paths are checked on disk, bare names through `where`.
#[cfg(windows)]
fn shell_exists(executable: &str) -> bool {
    let path = Path::new(executable);
    if path.is_absolute() {
        return path.exists();
    }

    let mut cmd = Command::new("where");
    cmd.arg(executable)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    matches!(cmd.status(), Ok(status) if status.success())
}

/// Unix: a regular file (following symlinks) with at least one execute bit.
#[cfg(not(windows))]
fn is_executable_file(path: &Path) -> bool {
    use std::os::unix::fs::PermissionsExt;

    std::fs::metadata(path)
        .map(|meta| meta.is_file() && meta.permissions().mode() & 0o111 != 0)
        .unwrap_or(false)
}

/// Unix: search a colon-separated `PATH` value for a bare name. Pure
/// (the caller injects the PATH), so tests use temp dirs.
#[cfg(not(windows))]
fn find_executable_in_path(name: &str, path_var: &str) -> Option<std::path::PathBuf> {
    for dir in std::env::split_paths(path_var) {
        if dir.as_os_str().is_empty() {
            continue;
        }
        let candidate = dir.join(name);
        if is_executable_file(&candidate) {
            return Some(candidate);
        }
    }
    None
}

#[cfg(not(windows))]
fn shell_exists(executable: &str) -> bool {
    let path = Path::new(executable);
    if path.is_absolute() {
        return is_executable_file(path);
    }
    std::env::var_os("PATH")
        .map(|path_var| find_executable_in_path(executable, &path_var.to_string_lossy()).is_some())
        .unwrap_or(false)
}

/// Unix: the absolute path to advertise in `SHELL` for the selected
/// shell. An absolute executable is used as-is; a bare name is resolved
/// through `PATH`; if it cannot be resolved the configured executable
/// is kept (the spawn itself will fail with a clear error).
#[cfg(not(windows))]
pub fn resolve_executable(executable: &str) -> String {
    if Path::new(executable).is_absolute() {
        return executable.to_owned();
    }
    std::env::var_os("PATH")
        .and_then(|path_var| find_executable_in_path(executable, &path_var.to_string_lossy()))
        .map(|p| p.to_string_lossy().into_owned())
        .unwrap_or_else(|| executable.to_owned())
}

/// Unix: prepend `$HOME/bin` and `$HOME/.local/bin` to `current_path`
/// (inserted at the front, so `.local/bin` ends up first), returning
/// the augmented value — or `None` when nothing would change.
/// Non-login shells never run `~/.profile`, so the inherited desktop
/// `PATH` often lacks these dirs and per-user tools (e.g.
/// `oh-my-posh` in `~/.local/bin`) would not resolve. Only existing,
/// non-duplicate directories are added. Pure: `exists` is injected.
#[cfg(not(windows))]
pub fn with_user_bin_dirs(
    home: &Path,
    current_path: &std::ffi::OsStr,
    exists: &dyn Fn(&Path) -> bool,
) -> Option<std::ffi::OsString> {
    let mut parts: Vec<std::path::PathBuf> = std::env::split_paths(current_path).collect();
    let original = parts.clone();
    for dir in [home.join("bin"), home.join(".local/bin")] {
        if exists(&dir) && !parts.iter().any(|p| p == &dir) {
            parts.insert(0, dir);
        }
    }
    if parts == original {
        return None;
    }
    std::env::join_paths(parts).ok()
}

#[cfg(not(windows))]
pub fn augment_user_bin_path() -> Option<std::ffi::OsString> {
    let home = std::env::var_os("HOME")?;
    if home.is_empty() {
        return None;
    }
    let current = std::env::var_os("PATH").unwrap_or_default();
    with_user_bin_dirs(Path::new(&home), &current, &|dir| dir.is_dir())
}

/// Cwd-tracking hooks: each Windows built-in shell gets a spawn-time
/// hook reporting its directory over OSC 7, parsed by the PTY reader
/// so a split or new tab can inherit it. Custom shells get no hook.
/// - **pwsh/wps**: a `-Command` preamble wraps `prompt`, chaining to
///   the user's prompt and installed after the profile loads. The hook
///   parses as a single line: every statement must end with `; `.
/// - **cmd**: `cmd /k` gains a `prompt` template opening with OSC 7;
///   an `if defined PROMPT` guard chains to a user-set `%PROMPT%`.
/// - **wsl**: defines `__fc_osc7`, exports it and `PROMPT_COMMAND`,
///   then `exec -l bash`, which imports both and fires the hook on
///   every prompt. An inherited Linux cwd is prepended as `cd`.
///
/// Unix built-ins get their own `flt` startup mechanisms; no OSC 7
/// hook is injected — cwd is read from `/proc/<pid>/cwd`.
#[cfg(windows)]
const CWD_HOOK: &str = concat!(
    "$__fc_orig = $function:prompt; ",
    "$function:global:prompt = { ",
    "try { ",
    "$e = [char]27; $b = [char]7; ",
    "[Console]::Write(\"$e]7;file:///\" + ((Get-Location).Path -replace '\\\\','/') + $b) ",
    "} catch {}; ",
    "if ($__fc_orig) { & $__fc_orig } else { \"PS $(Get-Location)> \" } ",
    "}; ",
    "function global:flt { & $env:FLEXTERM_BIN --from-inside @args } ",
);

/// cmd.exe prompt template opening with an OSC 7 file URI. `$e` is ESC,
/// `$p` the current drive+path, `$g` `>`. The `if defined PROMPT` guard
/// preserves a user-set `%PROMPT%`.
#[cfg(windows)]
const CMD_CWD_HOOK: &str =
    "if defined PROMPT (prompt $e]7;file:///$p$e\\%PROMPT%) else (prompt $e]7;file:///$p$e\\$p$g) & doskey flt=%FLEXTERM_BIN% --from-inside $*";

/// bash hook for WSL. Defines `__fc_osc7` (OSC 7 file URI for `$PWD`),
/// exports the function and `PROMPT_COMMAND` so the `exec -l bash`
/// login shell imports both. `\033`/`\007` are literal — `printf`
/// interprets them.
#[cfg(windows)]
const WSL_CWD_HOOK: &str = r#"__fc_osc7() { printf '\033]7;file://%s\007' "$PWD"; }; export -f __fc_osc7; PROMPT_COMMAND=__fc_osc7; export PROMPT_COMMAND; flt() { [ -n "${FLEXTERM_BIN_WSL:-}" ] && "$FLEXTERM_BIN_WSL" --from-inside "$@"; }; export -f flt; exec -l bash"#;

/// A Linux cwd is safe to embed in the WSL spawn command (single-quoted)
/// when absolute, bounded and free of characters that could break out
/// of the quotes. Everything else is rejected — the split falls back
/// to the shell default rather than risking a broken spawn.
#[cfg_attr(not(windows), allow(dead_code))]
pub fn wsl_cwd_is_safe(p: &str) -> bool {
    !p.is_empty()
        && p.starts_with('/')
        && p.len() <= 4096
        && !p
            .chars()
            .any(|c| c == '\'' || c == '"' || c == '`' || c == '$' || c == '\\' || c < ' ')
}

/// Returns `shell` with the OSC 7 cwd hook added (Windows only).
/// `inherited_cwd` is baked into the WSL hook as a `cd`; for other
/// shells it is ignored (the caller passes it to CreateProcess).
/// Unix: no hooks are injected — cwd comes from `/proc/<pid>/cwd`.
/// Custom profiles never match here, so they get no hook.
pub fn with_cwd_hook(shell: &ShellDef, inherited_cwd: Option<&str>) -> ShellDef {
    #[cfg(windows)]
    {
        let mut out = shell.clone();
        match shell.id.as_str() {
            "powershell" | "wps" => {
                out.args.push("-Command".to_owned());
                out.args.push(CWD_HOOK.to_owned());
            }
            "cmd" => {
                out.args.push(CMD_CWD_HOOK.to_owned());
            }
            "wsl" => {
                out.args.push("-e".to_owned());
                out.args.push("bash".to_owned());
                out.args.push("-c".to_owned());
                let hook = match inherited_cwd {
                    Some(p) if wsl_cwd_is_safe(p) => {
                        format!("cd -- '{p}' 2>/dev/null; {WSL_CWD_HOOK}")
                    }
                    _ => WSL_CWD_HOOK.to_owned(),
                };
                out.args.push(hook);
            }
            _ => {}
        }
        out
    }
    #[cfg(not(windows))]
    {
        let _ = inherited_cwd;
        shell.clone()
    }
}

/// Convert a Windows path to its WSL `/mnt/<drive>/…` form. `None`
/// for UNC / relative paths.
#[cfg(any(windows, test))]
pub fn windows_path_to_wsl(path: &str) -> Option<String> {
    let bytes = path.as_bytes();
    if bytes.len() < 3 || !bytes[0].is_ascii_alphabetic() || bytes[1] != b':' {
        return None;
    }
    let rest = &path[2..];
    if !rest.starts_with('\\') && !rest.starts_with('/') {
        return None;
    }
    let drive = (bytes[0] as char).to_ascii_lowercase();
    let tail = rest.trim_start_matches(['\\', '/']).replace('\\', "/");
    Some(format!("/mnt/{drive}/{tail}"))
}

#[cfg(not(windows))]
pub const FLT_FISH_INIT: &str = "function flt; \"$FLEXTERM_BIN\" --from-inside $argv; end";

#[cfg(not(windows))]
pub fn bash_hook_content() -> &'static str {
    "if [ -f \"$HOME/.bashrc\" ]; then\n  . \"$HOME/.bashrc\"\nfi\nflt() { \"$FLEXTERM_BIN\" --from-inside \"$@\"; }\n"
}

/// `flt` hook file for bash: read via `--rcfile` instead of `~/.bashrc`,
/// so it sources the user's real `.bashrc` first, then defines `flt`.
#[cfg(not(windows))]
pub fn sh_hook_content() -> &'static str {
    "flt() { \"$FLEXTERM_BIN\" --from-inside \"$@\"; }\n"
}

/// `flt` wrapper `.zshrc` for the `ZDOTDIR` redirect: sources the user's
/// real `.zshrc` (via `$HOME`), then defines `flt`. The other startup
/// files are symlinked into the dotdir by `prepare_zsh_dotdir`.
#[cfg(not(windows))]
fn zsh_hook_content() -> &'static str {
    "if [ -f \"$HOME/.zshrc\" ]; then\n  source \"$HOME/.zshrc\"\nfi\nflt() { \"$FLEXTERM_BIN\" --from-inside \"$@\"; }\n"
}

/// Write `content` to `dir/file_name` when missing or changed; returns
/// the path on success. Shared by the bash / sh hook files.
#[cfg(not(windows))]
fn prepare_hook_file(dir: &Path, file_name: &str, content: &str) -> Option<PathBuf> {
    let path = dir.join(file_name);
    let current = std::fs::read_to_string(&path).ok();
    if current.as_deref() != Some(content) {
        std::fs::write(&path, content).ok()?;
    }
    Some(path)
}

#[cfg(not(windows))]
pub fn prepare_bash_hook_file(dir: &Path) -> Option<PathBuf> {
    prepare_hook_file(dir, "flexterm-bashrc.sh", bash_hook_content())
}

#[cfg(not(windows))]
pub fn prepare_sh_hook_file(dir: &Path) -> Option<PathBuf> {
    prepare_hook_file(dir, "flexterm-sh-hook", sh_hook_content())
}

/// Prepare the `ZDOTDIR` redirect for zsh: symlinks the user's
/// `.zshenv` / `.zprofile` / `.zlogin` into `dir/flexterm-zsh` (so the
/// redirect hides nothing) and writes a `.zshrc` wrapper. `None`
/// when there is no home dir.
#[cfg(not(windows))]
pub fn prepare_zsh_dotdir(dir: &Path, home: &Path) -> Option<PathBuf> {
    let dotdir = dir.join("flexterm-zsh");
    std::fs::create_dir_all(&dotdir).ok()?;
    for name in [".zshenv", ".zprofile", ".zlogin"] {
        let target = home.join(name);
        let link = dotdir.join(name);
        if target.exists() && !link.exists() {
            let _ = std::os::unix::fs::symlink(&target, &link);
        }
    }
    let _ = prepare_hook_file(&dotdir, ".zshrc", zsh_hook_content());
    Some(dotdir)
}

/// Unix: `path.basename`-like shell id (`/bin/bash` → `bash`). `None`
/// when the path has no file name.
#[cfg(not(windows))]
fn shell_basename(path: &str) -> Option<&str> {
    Path::new(path)
        .file_name()
        .and_then(|name| name.to_str())
        .filter(|name| !name.is_empty())
}

/// Shells that must never be offered or reserved as usable shells
/// (`/etc/shells` commonly lists them for disabled login accounts).
#[cfg(not(windows))]
fn is_disabled_shell_name(name: &str) -> bool {
    matches!(name, "nologin" | "false")
}

#[cfg(not(windows))]
fn capitalize(name: &str) -> String {
    let mut chars = name.chars();
    match chars.next() {
        Some(first) => first.to_uppercase().collect::<String>() + chars.as_str(),
        None => String::new(),
    }
}

/// Unix `$SHELL` detection: the path must name an existing executable
/// and its basename must not be `nologin`/`false`. When the basename
/// is a default id **and** that default's bare executable is on PATH,
/// the default's definition is reused (reordered first); otherwise the
/// exact `$SHELL` path becomes the executable, so an off-PATH
/// `$SHELL=/opt/zsh/bin/zsh` is not replaced by a bare `zsh` that
/// cannot spawn. Pure: `exists` is injected.
#[cfg(not(windows))]
fn detected_shell(
    shell_env: Option<&str>,
    defaults: &[ShellDef],
    exists: &dyn Fn(&str) -> bool,
) -> Option<ShellDef> {
    let shell_path = shell_env.filter(|s| !s.is_empty())?;
    let name = shell_basename(shell_path)?;
    if is_disabled_shell_name(name) || !exists(shell_path) {
        return None;
    }
    if let Some(def) = defaults
        .iter()
        .find(|def| def.id == name && exists(&def.executable))
    {
        return Some(def.clone());
    }
    Some(ShellDef {
        id: name.to_owned(),
        name: capitalize(name),
        executable: shell_path.to_owned(),
        args: Vec::new(),
        cwd: "${HOMEPATH}".to_owned(),
        env: BTreeMap::new(),
        icon: name.to_owned(),
    })
}

/// Unix `/etc/shells` parser: trim each line, drop blanks, `#`
/// comments, non-absolute entries and `nologin`/`false` basenames.
#[cfg(not(windows))]
fn parse_etc_shells(content: &str) -> Vec<String> {
    content
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty() && !line.starts_with('#'))
        .filter(|line| Path::new(line).is_absolute())
        .filter(|line| !shell_basename(line).is_some_and(is_disabled_shell_name))
        .map(str::to_owned)
        .collect()
}

#[cfg(not(windows))]
fn etc_shells() -> Vec<String> {
    std::fs::read_to_string("/etc/shells")
        .map(|content| parse_etc_shells(&content))
        .unwrap_or_default()
}

/// Unix available-shell construction: detected `$SHELL` first (its
/// default definition when the basename matches a default id), then
/// the remaining existing defaults in order, then `/etc/shells`
/// extras. Dedupe is by id against everything already emitted;
/// `nologin`/`false` and non-executable entries are skipped.
#[cfg(not(windows))]
fn build_available(
    defaults: Vec<ShellDef>,
    shell_env: Option<&str>,
    etc_shells: &[String],
    exists: &dyn Fn(&str) -> bool,
) -> Vec<ShellDef> {
    let mut out: Vec<ShellDef> = Vec::new();

    if let Some(detected) = detected_shell(shell_env, &defaults, exists) {
        out.push(detected);
    }
    for shell in defaults {
        if exists(&shell.executable) && !out.iter().any(|s| s.id == shell.id) {
            out.push(shell);
        }
    }

    let mut extra_ids: Vec<String> = Vec::new();
    for line in etc_shells {
        let Some(name) = shell_basename(line) else {
            continue;
        };
        if is_disabled_shell_name(name)
            || !Path::new(line).is_absolute()
            || !exists(line)
            || out.iter().any(|s| s.id == name)
            || extra_ids.iter().any(|id| id == name)
        {
            continue;
        }
        extra_ids.push(name.to_owned());
        out.push(ShellDef {
            id: name.to_owned(),
            name: capitalize(name),
            executable: line.clone(),
            args: Vec::new(),
            cwd: "${HOMEPATH}".to_owned(),
            env: BTreeMap::new(),
            icon: name.to_owned(),
        });
    }

    out
}

/// Unix default selection: the `$SHELL` basename when it is available,
/// else the first available built-in. `get` adds the custom fallback.
#[cfg(not(windows))]
fn select_default(available: &[ShellDef], shell_env: Option<&str>) -> Option<ShellDef> {
    shell_env
        .and_then(shell_basename)
        .and_then(|id| available.iter().find(|s| s.id == id))
        .or_else(|| available.first())
        .cloned()
}

/// Detection probe: existence checks spawn `where` (Windows) or scan
/// PATH (Unix), so callers that can block must not call it on the
/// main thread.
fn compute_available() -> Vec<ShellDef> {
    #[cfg(windows)]
    {
        defaults()
            .into_iter()
            .filter(|shell| shell_exists(&shell.executable))
            .collect()
    }
    #[cfg(not(windows))]
    {
        let shell_env = std::env::var("SHELL").ok();
        build_available(
            defaults(),
            shell_env.as_deref(),
            &etc_shells(),
            &|executable| shell_exists(executable),
        )
    }
}

/// Available shells, in order, from the process cache (computed lazily
/// on first use). The picker refreshes it via [`refresh_available`] so
/// a shell installed mid-session appears on the next picker open.
static AVAILABLE_CACHE: Mutex<Option<Vec<ShellDef>>> = Mutex::new(None);

pub fn available() -> Vec<ShellDef> {
    let mut cache = AVAILABLE_CACHE.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(cached) = &*cache {
        return cached.clone();
    }
    let detected = compute_available();
    cache.replace(detected.clone());
    detected
}

/// Re-probe and replace the cache, returning the fresh list. Picker
/// commands call this from a worker thread, keeping detection off the
/// main thread.
pub fn refresh_available() -> Vec<ShellDef> {
    let detected = compute_available();
    *AVAILABLE_CACHE.lock().unwrap_or_else(|e| e.into_inner()) = Some(detected.clone());
    detected
}

/// A user-defined shell profile, stored under the top-level `shells`
/// key of `config.json` as a plain ordered list of additions.
/// Unlike the Electron shape (a map that could override built-ins),
/// built-ins are immutable here.
#[derive(Clone, Debug, PartialEq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomShell {
    /// Backend-assigned `custom-N` when the renderer sends none; reserved
    /// and duplicate ids are rejected by [`normalize_custom`].
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub executable: String,
    #[serde(default)]
    pub args: Vec<String>,
}

impl CustomShell {
    /// The picker/spawn view. `cwd` follows the built-in convention
    /// (home via `${HOMEPATH}`); custom shells get no OSC 7 hook, and
    /// on Unix `/proc/<pid>/cwd` covers every shell anyway.
    fn to_shell_def(&self) -> ShellDef {
        ShellDef {
            id: self.id.clone(),
            name: self.name.clone(),
            executable: self.executable.clone(),
            args: self.args.clone(),
            cwd: "${HOMEPATH}".to_owned(),
            env: BTreeMap::new(),
            icon: "custom".to_owned(),
        }
    }
}

#[cfg(windows)]
fn is_builtin_id(id: &str) -> bool {
    matches!(id, "cmd" | "powershell" | "wps" | "wsl")
}

/// Unix built-in ids: the defaults plus every shell actually exposed
/// by `$SHELL` detection and `/etc/shells` extras, so a custom profile
/// cannot shadow one and make the picker ambiguous.
#[cfg(not(windows))]
fn is_builtin_id(id: &str) -> bool {
    defaults().iter().any(|shell| shell.id == id) || available().iter().any(|shell| shell.id == id)
}

/// Validate and normalise a stored profile list before it is persisted:
/// trim name/executable, reject empty name/executable, reserved or
/// duplicate ids, and assign `custom-N` ids (first free number) to
/// entries that carry none. Pure.
pub fn normalize_custom(input: &[CustomShell]) -> Result<Vec<CustomShell>, String> {
    // Reserved ids: the defaults on Windows (no `where` probe here); on
    // Unix the defaults plus every exposed built-in (`$SHELL` detection
    // and `/etc/shells` extras).
    #[cfg(windows)]
    let mut used: Vec<String> = defaults().iter().map(|s| s.id.clone()).collect();
    #[cfg(not(windows))]
    let mut used: Vec<String> = defaults()
        .iter()
        .chain(available().iter())
        .map(|s| s.id.clone())
        .collect();
    used.sort();
    used.dedup();
    let mut out = Vec::new();
    let mut next = 1;
    for shell in input {
        let name = shell.name.trim().to_owned();
        let executable = shell.executable.trim().to_owned();
        if name.is_empty() {
            return Err("shell name must not be empty".to_owned());
        }
        if executable.is_empty() {
            return Err("shell executable must not be empty".to_owned());
        }
        let mut id = shell.id.trim().to_owned();
        if id.is_empty() {
            loop {
                let candidate = format!("custom-{next}");
                next += 1;
                if !used.contains(&candidate) {
                    id = candidate;
                    break;
                }
            }
        } else if is_builtin_id(&id) {
            return Err(format!(
                "'{id}' is a built-in shell id and cannot be reused"
            ));
        } else if used.contains(&id) {
            return Err(format!("duplicate shell id '{id}'"));
        }
        used.push(id.clone());
        out.push(CustomShell {
            id,
            name,
            executable,
            args: shell.args.clone(),
        });
    }
    Ok(out)
}

/// Load-time counterpart of [`normalize_custom`]: hand-edited documents
/// bypass save validation, so drop profiles with empty name/executable,
/// reserved built-in ids, or duplicate ids (first wins) instead of
/// letting a custom profile shadow a built-in.
pub fn sanitize_custom(input: &[CustomShell]) -> Vec<CustomShell> {
    let mut seen: Vec<&str> = Vec::new();
    let mut out = Vec::new();
    for shell in input {
        let id = shell.id.trim();
        if id.is_empty()
            || shell.name.trim().is_empty()
            || shell.executable.trim().is_empty()
            || is_builtin_id(id)
            || seen.contains(&id)
        {
            continue;
        }
        seen.push(id);
        out.push(shell.clone());
    }
    out
}

/// Whether `id` is in the user's `disabledShells` list. Pure, so the
/// picker filter and the spawn resolution share one definition.
pub fn is_disabled(id: &str, disabled_shells: &[String]) -> bool {
    disabled_shells.iter().any(|d| d == id)
}

/// Keep the shells whose id is not disabled, preserving order. The
/// picker list and [`get`] filter through this so a disabled shell
/// can never leak into a picker or a spawn.
pub fn filter_enabled<'a>(shells: &'a [ShellDef], disabled_shells: &[String]) -> Vec<&'a ShellDef> {
    shells
        .iter()
        .filter(|shell| !is_disabled(&shell.id, disabled_shells))
        .collect()
}

/// Is there a custom profile that would actually spawn? Used by the
/// last-shell guard: disabling every built-in is only safe when a
/// usable custom profile remains.
pub fn has_usable_custom(custom: &[CustomShell]) -> bool {
    custom.iter().any(|shell| shell_exists(&shell.executable))
}

/// Last-shell guard shared by `save_settings` and `save_shells`: at least
/// one enabled built-in or one usable custom profile must remain — an
/// empty detected list protects nothing, so it is not an exemption.
pub fn has_any_usable_shell(
    detected: &[ShellDef],
    disabled_shells: &[String],
    custom: &[CustomShell],
) -> bool {
    !filter_enabled(detected, disabled_shells).is_empty() || has_usable_custom(custom)
}

/// The picker list — built-ins (existence-filtered and minus
/// `disabled_shells`) followed by the user profiles whose executable
/// exists. Custom profiles are never filtered by `disabledShells`,
/// and profiles whose executable is missing are hidden rather than
/// offered as dead entries.
pub fn available_with_custom(custom: &[CustomShell], disabled_shells: &[String]) -> Vec<ShellDef> {
    let detected = available();
    let mut out: Vec<ShellDef> = filter_enabled(&detected, disabled_shells)
        .into_iter()
        .cloned()
        .collect();
    for shell in custom {
        // Never emit duplicate ids, even from a hand-edited config that
        // bypassed `normalize_custom`.
        if out.iter().any(|existing| existing.id == shell.id) {
            continue;
        }
        let def = shell.to_shell_def();
        if shell_exists(&def.executable) {
            out.push(def);
        }
    }
    out
}

/// The requested id if available (built-in first, then a custom
/// profile), otherwise the default: on Windows `cmd` then the first
/// available; on Unix the `$SHELL` basename when available, then the
/// first available built-in, then the first existing custom profile.
/// A requested or default built-in in `disabled_shells` is treated
/// as unavailable and falls through to the next enabled choice, so a
/// disabled shell is never launched. Custom profiles ignore
/// `disabled_shells`.
pub fn get(
    shell_id: Option<&str>,
    custom: &[CustomShell],
    disabled_shells: &[String],
) -> Option<ShellDef> {
    let detected = available();
    let enabled: Vec<ShellDef> = filter_enabled(&detected, disabled_shells)
        .into_iter()
        .cloned()
        .collect();

    if let Some(id) = shell_id {
        if let Some(shell) = enabled.iter().find(|s| s.id == id) {
            return Some(shell.clone());
        }
        if let Some(shell) = custom
            .iter()
            .find(|s| s.id == id && shell_exists(&s.executable))
        {
            return Some(shell.to_shell_def());
        }
    }

    #[cfg(windows)]
    let default = enabled
        .iter()
        .find(|s| s.id == "cmd")
        .cloned()
        .or_else(|| enabled.first().cloned());
    #[cfg(not(windows))]
    let default = select_default(&enabled, std::env::var("SHELL").ok().as_deref());

    default.or_else(|| {
        custom
            .iter()
            .find(|s| shell_exists(&s.executable))
            .map(CustomShell::to_shell_def)
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn profile(id: &str, name: &str, executable: &str) -> CustomShell {
        CustomShell {
            id: id.to_owned(),
            name: name.to_owned(),
            executable: executable.to_owned(),
            args: vec![],
        }
    }

    #[test]
    fn normalize_assigns_missing_ids() {
        let out = normalize_custom(&[
            profile("", " Git Bash ", " bash.exe "),
            profile("my-shell", "My Shell", "shell.exe"),
            profile("", "Second", "two.exe"),
        ])
        .unwrap();

        assert_eq!(out[0].id, "custom-1");
        assert_eq!(out[0].name, "Git Bash");
        assert_eq!(out[0].executable, "bash.exe");
        assert_eq!(out[1].id, "my-shell");
        assert_eq!(out[2].id, "custom-2");
    }

    #[test]
    fn normalize_rejects_reserved_duplicate_and_empty() {
        #[cfg(windows)]
        for id in ["cmd", "powershell", "wps", "wsl"] {
            assert!(normalize_custom(&[profile(id, "X", "x.exe")]).is_err());
        }
        #[cfg(not(windows))]
        for id in ["bash", "zsh", "fish", "sh"] {
            let err = normalize_custom(&[profile(id, "X", "x")]).unwrap_err();
            assert!(err.contains("built-in"), "{id}: {err}");
        }
        assert!(normalize_custom(&[
            profile("custom-1", "A", "a.exe"),
            profile("custom-1", "B", "b.exe")
        ])
        .is_err());
        assert!(normalize_custom(&[profile("", "  ", "x.exe")]).is_err());
        assert!(normalize_custom(&[profile("", "Name", " ")])
            .unwrap_err()
            .contains("executable"));
    }

    /// An explicit id may not collide with an auto-assigned one (the
    /// first free number is consumed in list order, so the explicit id
    /// then reads as a duplicate and the whole save is rejected).
    #[test]
    fn normalize_rejects_explicit_id_colliding_with_auto_assignment() {
        assert!(
            normalize_custom(&[profile("", "A", "a.exe"), profile("custom-1", "B", "b.exe")])
                .is_err()
        );
    }

    #[test]
    fn wsl_cwd_safety() {
        assert!(wsl_cwd_is_safe("/home/user"));
        assert!(wsl_cwd_is_safe("/mnt/c/dev/AI/FlexClaude2_RUST"));
        assert!(wsl_cwd_is_safe("/home/my dir/project"));
        assert!(!wsl_cwd_is_safe(""));
        assert!(!wsl_cwd_is_safe("C:\\Users")); // Windows path
        assert!(!wsl_cwd_is_safe("relative/path")); // not absolute
        assert!(!wsl_cwd_is_safe("/home/user'; rm -rf /")); // quote breakout
        assert!(!wsl_cwd_is_safe("/home/$(whoami)")); // command substitution
        assert!(!wsl_cwd_is_safe("/home/user\n/etc")); // newline
        assert!(!wsl_cwd_is_safe(&"/".repeat(5000))); // over the length cap
    }

    #[cfg(windows)]
    #[test]
    fn with_cwd_hook_per_shell() {
        let cmd = ShellDef::new("cmd", "Command Prompt", "cmd.exe", &["/k"], "cmd");
        assert_eq!(with_cwd_hook(&cmd, None).args, vec!["/k", CMD_CWD_HOOK]);

        let pwsh = ShellDef::new(
            "powershell",
            "PowerShell 7",
            "pwsh.exe",
            &["-NoExit"],
            "powershell",
        );
        let hooked = with_cwd_hook(&pwsh, None);
        assert_eq!(hooked.args.len(), 3);
        assert_eq!(hooked.args[1], "-Command");
        assert_eq!(hooked.args[2], CWD_HOOK);

        let wsl = ShellDef::new("wsl", "WSL", "wsl.exe", &[], "wsl");
        assert_eq!(
            with_cwd_hook(&wsl, None).args,
            vec!["-e", "bash", "-c", WSL_CWD_HOOK]
        );

        let custom = ShellDef::new("custom-1", "Git Bash", "bash.exe", &[], "custom");
        assert_eq!(with_cwd_hook(&custom, None).args, Vec::<String>::new());
    }

    #[cfg(windows)]
    #[test]
    fn with_cwd_hook_wsl_inherits_cwd() {
        let wsl = ShellDef::new("wsl", "WSL", "wsl.exe", &[], "wsl");

        let hooked = with_cwd_hook(&wsl, Some("/home/user/proj"));
        assert_eq!(hooked.args.len(), 4);
        assert_eq!(
            hooked.args[3],
            format!("cd -- '/home/user/proj' 2>/dev/null; {WSL_CWD_HOOK}")
        );

        assert_eq!(with_cwd_hook(&wsl, Some("C:\\Users")).args[3], WSL_CWD_HOOK);
        assert_eq!(
            with_cwd_hook(&wsl, Some("/home/x'; rm -rf /")).args[3],
            WSL_CWD_HOOK
        );
    }

    #[cfg(not(windows))]
    fn unique_temp_dir(tag: &str) -> std::path::PathBuf {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir =
            std::env::temp_dir().join(format!("fct-shells-{tag}-{}-{nanos}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    /// `flt` shortcut hooks: forward `$FLEXTERM_BIN` with `--from-inside`
    /// ahead of the user's args; bash / zsh chain to the real startup file.
    #[cfg(not(windows))]
    #[test]
    fn flt_hook_contents_forward_flexterm_bin() {
        assert!(bash_hook_content().contains(". \"$HOME/.bashrc\""));
        assert!(bash_hook_content().contains("flt() { \"$FLEXTERM_BIN\" --from-inside \"$@\"; }"));
        assert_eq!(
            sh_hook_content(),
            "flt() { \"$FLEXTERM_BIN\" --from-inside \"$@\"; }\n"
        );
        assert!(FLT_FISH_INIT.contains("function flt"));
        assert!(FLT_FISH_INIT.contains("\"$FLEXTERM_BIN\" --from-inside $argv"));
        assert!(zsh_hook_content().contains("source \"$HOME/.zshrc\""));
        assert!(zsh_hook_content().contains("flt() { \"$FLEXTERM_BIN\" --from-inside \"$@\"; }"));
    }

    #[cfg(not(windows))]
    #[test]
    fn prepare_hook_files_write_once() {
        let dir = unique_temp_dir("flt-hooks");
        let bash = prepare_bash_hook_file(&dir).unwrap();
        assert_eq!(std::fs::read_to_string(&bash).unwrap(), bash_hook_content());
        assert_eq!(prepare_bash_hook_file(&dir).unwrap(), bash);
        let sh = prepare_sh_hook_file(&dir).unwrap();
        assert_eq!(std::fs::read_to_string(&sh).unwrap(), sh_hook_content());
        std::fs::remove_dir_all(&dir).ok();
    }

    #[cfg(not(windows))]
    #[test]
    fn prepare_zsh_dotdir_symlinks_and_wraps() {
        let dir = unique_temp_dir("flt-zsh");
        let home = dir.join("home");
        std::fs::create_dir_all(&home).unwrap();
        std::fs::write(home.join(".zshrc"), "echo hi\n").unwrap();
        std::fs::write(home.join(".zshenv"), "export X=1\n").unwrap();
        let dotdir = prepare_zsh_dotdir(&dir, &home).unwrap();
        assert!(dotdir.join(".zshenv").exists());
        assert_eq!(
            std::fs::read_to_string(dotdir.join(".zshrc")).unwrap(),
            zsh_hook_content()
        );
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn windows_path_to_wsl_converts_drive_paths() {
        assert_eq!(
            windows_path_to_wsl(r"C:\Users\u\flexterm.exe").as_deref(),
            Some("/mnt/c/Users/u/flexterm.exe")
        );
        assert_eq!(
            windows_path_to_wsl("D:/tools/flexterm.exe").as_deref(),
            Some("/mnt/d/tools/flexterm.exe")
        );
        assert_eq!(windows_path_to_wsl(r"\\server\share\flexterm.exe"), None);
        assert_eq!(windows_path_to_wsl("relative.exe"), None);
    }

    /// Unix defaults mirror the Electron `DEFAULT_SHELLS_UNIX`: order,
    /// names, icons, args, cwd and env.
    #[cfg(not(windows))]
    #[test]
    fn unix_defaults_match_electron_order_and_names() {
        let defaults = defaults();
        let ids: Vec<&str> = defaults.iter().map(|s| s.id.as_str()).collect();
        assert_eq!(ids, vec!["bash", "zsh", "fish", "sh"]);
        let names: Vec<&str> = defaults.iter().map(|s| s.name.as_str()).collect();
        assert_eq!(names, vec!["Bash", "Zsh", "Fish", "Sh"]);
        for shell in &defaults {
            assert_eq!(shell.executable, shell.id);
            assert_eq!(shell.icon, shell.id);
            assert_eq!(shell.cwd, "${HOMEPATH}");
            assert!(shell.args.is_empty());
            assert!(shell.env.is_empty());
        }
    }

    /// User-bin PATH augmentation (non-login shells): both `$HOME/bin` and
    /// `$HOME/.local/bin` are prepended, `.local/bin` first.
    #[cfg(not(windows))]
    #[test]
    fn with_user_bin_dirs_prepends_both_dirs_local_bin_first() {
        let home = Path::new("/home/user");
        let out = with_user_bin_dirs(
            home,
            std::ffi::OsStr::new("/usr/local/bin:/usr/bin:/bin"),
            &|_| true,
        )
        .unwrap();
        assert_eq!(
            out,
            std::ffi::OsString::from(
                "/home/user/.local/bin:/home/user/bin:/usr/local/bin:/usr/bin:/bin"
            )
        );
    }

    /// Only existing dirs are added; a dir already on the path is not
    /// duplicated, and when nothing changes the result is `None`.
    #[cfg(not(windows))]
    #[test]
    fn with_user_bin_dirs_skips_missing_and_already_present() {
        let home = Path::new("/home/user");
        let out = with_user_bin_dirs(home, std::ffi::OsStr::new("/usr/bin"), &|dir| {
            dir == Path::new("/home/user/.local/bin")
        })
        .unwrap();
        assert_eq!(
            out,
            std::ffi::OsString::from("/home/user/.local/bin:/usr/bin")
        );

        let none = with_user_bin_dirs(
            home,
            std::ffi::OsStr::new("/home/user/.local/bin:/home/user/bin:/usr/bin"),
            &|_| true,
        );
        assert!(none.is_none());

        let none = with_user_bin_dirs(home, std::ffi::OsStr::new("/usr/bin"), &|_| false);
        assert!(none.is_none());
    }

    /// `/etc/shells`: comments, blank lines, `nologin`/`false` and
    /// non-absolute entries are dropped; surviving paths are trimmed and
    /// returned in file order.
    #[cfg(not(windows))]
    #[test]
    fn etc_shells_parser_filters_comments_and_disabled_shells() {
        let content = concat!(
            "# /etc/shells: valid login shells\n",
            "\n",
            "  /bin/bash  \n",
            "/usr/bin/zsh\n",
            "/usr/sbin/nologin\n",
            "/bin/false\n",
            "/usr/bin/false\n",
            "relative/zsh\n",
            "/usr/bin/dash\n",
        );
        assert_eq!(
            parse_etc_shells(content),
            vec!["/bin/bash", "/usr/bin/zsh", "/usr/bin/dash"]
        );
    }

    /// PATH scan: only regular files with an execute bit qualify;
    /// directories and non-executable files are skipped, and later PATH
    /// dirs are searched when an earlier one has a non-executable match.
    #[cfg(not(windows))]
    #[test]
    fn path_scan_requires_a_regular_executable_file() {
        use std::os::unix::fs::PermissionsExt;

        let dir = unique_temp_dir("path");
        let first = dir.join("first");
        let second = dir.join("second");
        std::fs::create_dir_all(&first).unwrap();
        std::fs::create_dir_all(&second).unwrap();

        let exec = second.join("myshell");
        std::fs::write(&exec, b"#!/bin/sh\n").unwrap();
        std::fs::set_permissions(&exec, std::fs::Permissions::from_mode(0o755)).unwrap();
        let noexec = first.join("myshell");
        std::fs::write(&noexec, b"#!/bin/sh\n").unwrap();
        std::fs::set_permissions(&noexec, std::fs::Permissions::from_mode(0o644)).unwrap();
        std::fs::create_dir(first.join("adir")).unwrap();

        let path_var = std::env::join_paths([&first, &second])
            .unwrap()
            .to_string_lossy()
            .into_owned();
        // The non-executable entry in the first dir does not shadow the
        // executable one in the second.
        assert_eq!(
            find_executable_in_path("myshell", &path_var),
            Some(exec.clone())
        );
        assert_eq!(find_executable_in_path("missing", &path_var), None);
        assert_eq!(find_executable_in_path("adir", &path_var), None);
        assert!(is_executable_file(&second.join("myshell")));
        assert!(!is_executable_file(&noexec));
        assert!(!is_executable_file(&first.join("adir")));

        assert!(shell_exists(exec.to_str().unwrap()));
        assert!(!shell_exists(noexec.to_str().unwrap()));

        std::fs::remove_dir_all(&dir).ok();
    }

    /// A detected `$SHELL` whose basename matches a default id goes first
    /// and, when that default's bare executable is on PATH, uses the
    /// default's definition; the remaining available defaults follow.
    #[cfg(not(windows))]
    #[test]
    fn detected_default_shell_is_reordered_first_with_default_definition() {
        let exists = |executable: &str| {
            matches!(
                executable,
                "bash" | "zsh" | "sh" | "/usr/bin/zsh" | "/usr/bin/dash"
            )
        };
        let etc = vec![
            "/usr/bin/zsh".to_owned(),
            "/bin/bash".to_owned(),
            "/usr/bin/dash".to_owned(),
        ];
        let out = build_available(defaults(), Some("/usr/bin/zsh"), &etc, &exists);
        let ids: Vec<&str> = out.iter().map(|s| s.id.as_str()).collect();
        assert_eq!(ids, vec!["zsh", "bash", "sh", "dash"]);
        // The default definition: bare `zsh` executable, default name/icon.
        assert_eq!(out[0].executable, "zsh");
        assert_eq!(out[0].name, "Zsh");
        assert_eq!(out[0].icon, "zsh");
        // /etc/shells extras: capitalized basename, exact path, no args.
        assert_eq!(out[3].name, "Dash");
        assert_eq!(out[3].executable, "/usr/bin/dash");
        assert!(out[3].args.is_empty());
    }

    /// A default-id `$SHELL` whose bare executable is NOT on PATH uses the
    /// exact `$SHELL` path instead of the default's bare executable
    /// (which would not spawn); reorder and id-dedupe rules still apply.
    #[cfg(not(windows))]
    #[test]
    fn detected_default_shell_off_path_uses_exact_shell_path() {
        let exists = |executable: &str| {
            matches!(
                executable,
                "bash" | "sh" | "/opt/zsh/bin/zsh" | "/usr/bin/dash"
            )
        };
        let etc = vec!["/opt/zsh/bin/zsh".to_owned(), "/usr/bin/dash".to_owned()];
        let out = build_available(defaults(), Some("/opt/zsh/bin/zsh"), &etc, &exists);
        let ids: Vec<&str> = out.iter().map(|s| s.id.as_str()).collect();
        assert_eq!(ids, vec!["zsh", "bash", "sh", "dash"]);
        assert_eq!(out[0].executable, "/opt/zsh/bin/zsh");
        assert_eq!(out[0].name, "Zsh");
        assert_eq!(out[0].icon, "zsh");
        assert_eq!(out[0].cwd, "${HOMEPATH}");
        assert!(out[0].args.is_empty());
        assert!(out[0].env.is_empty());
    }

    /// A detected `$SHELL` outside the defaults becomes a shell of its
    /// own: id/icon = basename, capitalized name, exact path, no args.
    /// Detection requires the executable to exist and rejects
    /// `nologin`/`false`.
    #[cfg(not(windows))]
    #[test]
    fn detected_unknown_shell_uses_exact_path_and_rejects_disabled() {
        let exists = |executable: &str| {
            matches!(
                executable,
                "bash" | "sh" | "/opt/custom/ksh" | "/usr/sbin/nologin" | "/bin/false"
            )
        };
        let out = build_available(defaults(), Some("/opt/custom/ksh"), &[], &exists);
        let ids: Vec<&str> = out.iter().map(|s| s.id.as_str()).collect();
        assert_eq!(ids, vec!["ksh", "bash", "sh"]);
        assert_eq!(out[0].name, "Ksh");
        assert_eq!(out[0].executable, "/opt/custom/ksh");
        assert_eq!(out[0].icon, "ksh");
        assert_eq!(out[0].cwd, "${HOMEPATH}");
        assert!(out[0].args.is_empty());
        assert!(out[0].env.is_empty());

        // Disabled or missing $SHELL paths are ignored (defaults only).
        for shell in ["/usr/sbin/nologin", "/bin/false", "/does/not/exist"] {
            let out = build_available(defaults(), Some(shell), &[], &exists);
            let ids: Vec<&str> = out.iter().map(|s| s.id.as_str()).collect();
            assert_eq!(ids, vec!["bash", "sh"], "$SHELL={shell}");
        }
    }

    /// `/etc/shells` extras are added after the available defaults; entries
    /// whose id is already present, whose file is not executable, or whose
    /// basename is disabled are skipped.
    #[cfg(not(windows))]
    #[test]
    fn etc_shells_extras_append_after_defaults_without_duplicate_ids() {
        let exists = |executable: &str| {
            matches!(
                executable,
                "bash" | "sh" | "/usr/bin/dash" | "/bin/rbash" | "/usr/bin/false"
            )
        };
        let etc = vec![
            "/bin/bash".to_owned(),
            "/usr/bin/dash".to_owned(),
            "/bin/rbash".to_owned(),
            "/usr/bin/dash".to_owned(),
            "/usr/bin/false".to_owned(),
            "/usr/sbin/nologin".to_owned(),
            "/missing/ksh".to_owned(),
        ];
        let out = build_available(defaults(), None, &etc, &exists);
        let ids: Vec<&str> = out.iter().map(|s| s.id.as_str()).collect();
        assert_eq!(ids, vec!["bash", "sh", "dash", "rbash"]);
    }

    #[cfg(not(windows))]
    #[test]
    fn unix_default_selection_prefers_detected_shell_then_first_available() {
        let shell = |id: &str| ShellDef::new(id, id, id, &[], id);
        let available = [shell("bash"), shell("zsh"), shell("sh")];

        // Detected basename available → it wins even when not first.
        assert_eq!(
            select_default(&available, Some("/bin/zsh")).unwrap().id,
            "zsh"
        );
        // Detected basename unavailable → first available (defaults order).
        assert_eq!(
            select_default(&available, Some("/opt/ksh")).unwrap().id,
            "bash"
        );
        assert_eq!(select_default(&available, None).unwrap().id, "bash");
        assert_eq!(select_default(&available, Some("")).unwrap().id, "bash");
        assert!(select_default(&[], Some("/bin/bash")).is_none());
    }

    /// Unix reserves the defaults and every exposed built-in (including
    /// `/etc/shells` extras and a non-default `$SHELL`); custom ids stay free.
    #[cfg(not(windows))]
    #[test]
    fn unix_reserved_ids_include_exposed_builtins() {
        for shell in available() {
            assert!(
                normalize_custom(&[profile(&shell.id, "Dup", shell.executable.as_str())]).is_err(),
                "'{}' is an exposed built-in and must be reserved",
                shell.id
            );
        }
        assert!(normalize_custom(&[profile("my-shell", "Mine", "dash")]).is_ok());
    }

    /// `available_with_custom` never emits duplicate ids, even with a
    /// stored custom profile that collides with a built-in or profile.
    #[cfg(not(windows))]
    #[test]
    fn available_with_custom_never_duplicates_ids() {
        let custom = vec![
            profile("bash", "Shadow", "bash"),
            profile("custom-1", "Mine", "bash"),
            profile("custom-1", "Mine Again", "bash"),
        ];
        let merged = available_with_custom(&custom, &[]);
        let mut ids: Vec<String> = merged.iter().map(|s| s.id.clone()).collect();
        let mut deduped = ids.clone();
        deduped.sort();
        deduped.dedup();
        ids.sort();
        assert_eq!(ids, deduped, "duplicate ids in merged list");
        assert_eq!(
            merged.iter().filter(|s| s.id == "bash").count(),
            1,
            "only the built-in bash should be listed"
        );
        assert!(merged.iter().any(|s| s.id == "custom-1"));
    }

    #[test]
    fn filter_enabled_preserves_detection_order() {
        let shells = [
            ShellDef::new("bash", "Bash", "bash", &[], "bash"),
            ShellDef::new("zsh", "Zsh", "zsh", &[], "zsh"),
            ShellDef::new("fish", "Fish", "fish", &[], "fish"),
            ShellDef::new("sh", "Sh", "sh", &[], "sh"),
        ];
        let disabled = vec!["zsh".to_owned(), "sh".to_owned()];
        let ids: Vec<&str> = filter_enabled(&shells, &disabled)
            .iter()
            .map(|s| s.id.as_str())
            .collect();
        assert_eq!(ids, vec!["bash", "fish"]);
        assert_eq!(filter_enabled(&shells, &[]).len(), 4);
        assert!(filter_enabled(
            &shells,
            &[
                "bash".to_owned(),
                "zsh".to_owned(),
                "fish".to_owned(),
                "sh".to_owned()
            ]
        )
        .is_empty());
        assert!(is_disabled("zsh", &disabled) && !is_disabled("bash", &disabled));
    }

    /// `available_with_custom` never emits a disabled built-in, keeps the
    /// enabled ones in detection order, and still appends custom profiles
    /// (never filtered by `disabledShells`).
    #[test]
    fn available_with_custom_excludes_disabled_builtins_but_keeps_customs() {
        let all = available();
        if all.is_empty() {
            return; // no shells detected on this host: nothing to filter
        }
        let custom = vec![profile("custom-1", "Mine", all[0].executable.as_str())];
        let disabled: Vec<String> = all[1..].iter().map(|s| s.id.clone()).collect();
        let merged = available_with_custom(&custom, &disabled);
        let ids: Vec<&str> = merged.iter().map(|s| s.id.as_str()).collect();
        assert_eq!(ids, vec![all[0].id.as_str(), "custom-1"]);
        for id in &disabled {
            assert!(!merged.iter().any(|s| &s.id == id), "disabled {id} leaked");
        }
        let unfiltered = available_with_custom(&custom, &[]);
        assert_eq!(
            unfiltered[..all.len()]
                .iter()
                .map(|s| s.id.as_str())
                .collect::<Vec<_>>(),
            all.iter().map(|s| s.id.as_str()).collect::<Vec<_>>()
        );
    }

    /// `get` never returns a disabled built-in — a disabled request falls
    /// through to an enabled shell, and disabling every detected built-in
    /// (no customs) yields `None` rather than a disabled spawn. Custom
    /// profiles ignore the disabled list.
    #[test]
    fn get_never_returns_a_disabled_builtin() {
        let all = available();
        if all.is_empty() {
            return;
        }
        let disabled = vec![all[0].id.clone()];
        let resolved = get(Some(all[0].id.as_str()), &[], &disabled);
        assert_ne!(
            resolved.as_ref().map(|s| s.id.as_str()),
            Some(all[0].id.as_str())
        );
        let auto = get(None, &[], &disabled);
        assert_ne!(
            auto.as_ref().map(|s| s.id.as_str()),
            Some(all[0].id.as_str())
        );

        let all_disabled: Vec<String> = all.iter().map(|s| s.id.clone()).collect();
        assert!(get(Some(&all[0].id), &[], &all_disabled).is_none());
        assert!(get(None, &[], &all_disabled).is_none());
    }

    /// Load-time sanitising drops reserved built-in ids, duplicates and
    /// empty name/executable, keeping the first valid profile.
    #[test]
    fn sanitize_custom_drops_reserved_duplicate_and_empty() {
        #[cfg(windows)]
        let reserved = "cmd";
        #[cfg(not(windows))]
        let reserved = "bash";
        let input = vec![
            profile(reserved, "Shadow", "x"),
            profile("custom-1", "Mine", "x"),
            profile("custom-1", "Dup", "y"),
            profile("custom-2", "  ", "y"),
            profile("custom-3", "NoExec", " "),
            profile("custom-4", "Good", "z"),
        ];
        let out = sanitize_custom(&input);
        let ids: Vec<&str> = out.iter().map(|s| s.id.as_str()).collect();
        assert_eq!(ids, vec!["custom-1", "custom-4"]);
    }

    #[test]
    fn refresh_available_replaces_the_cache() {
        let refreshed = refresh_available();
        let cached = available();
        let cached_ids: Vec<String> = cached.iter().map(|s| s.id.clone()).collect();
        let refreshed_ids: Vec<String> = refreshed.iter().map(|s| s.id.clone()).collect();
        assert_eq!(cached_ids, refreshed_ids);
    }

    /// The shared last-shell guard: enabled built-ins or a usable custom
    /// profile satisfy it; no detected shells with no usable custom does not.
    #[test]
    fn has_any_usable_shell_guard() {
        let detected = vec![ShellDef::new("bash", "Bash", "bash", &[], "bash")];
        assert!(!has_any_usable_shell(&[], &["bash".to_owned()], &[]));
        assert!(has_any_usable_shell(&detected, &[], &[]));
        assert!(!has_any_usable_shell(&detected, &["bash".to_owned()], &[]));
        // A usable custom (its executable exists on this host) satisfies it.
        if let Some(real) = available().first() {
            let usable = vec![profile("custom-1", "Mine", &real.executable)];
            assert!(has_any_usable_shell(
                &detected,
                &["bash".to_owned()],
                &usable
            ));
        }
    }

    /// Unix injects no OSC 7 prompt hooks: the shell comes back unchanged,
    /// custom or built-in.
    #[cfg(not(windows))]
    #[test]
    fn unix_with_cwd_hook_is_a_noop() {
        let bash = ShellDef::new("bash", "Bash", "bash", &[], "bash");
        let hooked = with_cwd_hook(&bash, Some("/tmp/project"));
        assert!(hooked.args.is_empty());
        assert_eq!(hooked.executable, "bash");

        let custom = ShellDef::new(
            "custom-1",
            "My Shell",
            "/opt/myshell",
            &["--login"],
            "custom",
        );
        let hooked = with_cwd_hook(&custom, Some("/tmp/project"));
        assert_eq!(hooked.args, vec!["--login"]);
        assert_eq!(hooked.executable, "/opt/myshell");
    }
}
