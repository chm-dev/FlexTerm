//! One terminal = four threads and a mailbox.
//! ```text
//!   command ──PtyCmd──▶ owner ──▶ master/writer
//!                          │
//!                          └── drop master ──▶ reader ─▶ coalescer ─▶ JS Channel
//!   waiter ──wait()──▶ ChildExited ──▶ owner
//! ```
//! Plain threads, no runtime: the Windows reader blocks in a Win32
//! pipe read, the Unix reader in `poll()` over the master fd plus a
//! wakeup socket, and the waiter blocks in `wait()`.
//! Two `portable-pty` behaviours on Windows shape this:
//! * The reader gets **no EOF when the shell exits** — EOF only arrives
//!   after the master is dropped. Hence the mandatory waiter thread.
//! * The last output can arrive *after* `wait()` returns. Hence the exit
//!   event is emitted by the coalescer after the reader disconnects,
//!   never by the waiter, so "last output, then exit" ordering holds.
//!
//! Unix: the reader polls the master alongside a wakeup socket the
//! owner signals when it stops (`ChildExited` after `wait()` / `Close`).
//! Master EOF/EIO only stops reading the master: the reader keeps
//! waiting for that wake, so the exit event is always emitted after
//! the waiter stored `exit_code` (an ordinary exit carries its real
//! code).

use std::collections::{HashSet, VecDeque};
use std::io::{ErrorKind, Read, Write};
#[cfg(not(windows))]
use std::os::unix::io::{AsRawFd, FromRawFd};
#[cfg(not(windows))]
use std::os::unix::net::UnixStream;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc::{self, sync_channel, Sender};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use base64::prelude::{Engine as _, BASE64_STANDARD};
use portable_pty::{native_pty_system, ChildKiller, CommandBuilder, ExitStatus, PtySize};
use tauri::ipc::Channel;
use tauri::Emitter;

use super::Manager;
use crate::job::Job;
use crate::shells;
use crate::shells::ShellDef;

const READ_BUF: usize = 8 * 1024;
/// Upper bound on one outgoing slice: whatever the reader has queued is
/// merged into a batch, then sent immediately in `MAX_BATCH` slices.
/// The bound is the Tauri `Channel<String>` direct-`eval` threshold,
/// not throughput. Tauri serializes a channel payload as JSON and
/// delivers it inline via `eval` only when the serialized form is
/// `< MAX_JSON_DIRECT_EXECUTE_THRESHOLD` (8192 bytes); at/above it the
/// payload goes through a fetch round-trip, which piles up under a
/// flood. A slice is `"<seq>:<base64>"`, so the JSON form adds two
/// quote bytes. Worst case for `MAX_BATCH` raw bytes: base64 is
/// `4 * ceil(6000 / 3) = 8000` chars, plus a 20-digit `u64` seq and
/// the `:` (21 bytes) plus the two quotes = 8023 < 8192.
const MAX_BATCH: usize = 6000;

/// Bounded ack credit window. The coalescer may have at most this many
/// live slices in flight (sent, not yet acked by the renderer after
/// `terminal.write`'s parse callback) before it blocks on the
/// [`DataGate`]; the block backpressures the reader via
/// `sync_channel(64)` and then the child on write, instead of letting
/// the IPC queue grow without bound. 16 slices ≈ 96 KiB in flight.
/// The exit flush and reattach replay bypass the window, and a reader
/// disconnect switches a live flush to bypass too ([`DataGate::begin_drain`]);
/// a renderer that never acks blocks the coalescer by design, with no
/// timeout that would silently drop the bound.
const CREDIT_WINDOW: usize = 16;

/// Cap on the replay buffer, in bytes: output produced while no
/// renderer is listening — the page is reloading, a remount is in
/// flight — is kept here and replayed to the reattached page instead
/// of being lost. 256 KiB is a few seconds of very heavy output; the
/// renderer's persisted scrollback covers anything older than this.
const REPLAY_MAX_BYTES: usize = 256 * 1024;

/// Bounds on the Unix reader's post-wake drain: a surviving
/// background job can keep writing to the tty, keeping the master
/// readable forever. Without a bound the reader would never drop
/// `chunk_tx`, so the exit event would never fire. 75 ms / 256 KiB is
/// far more than a shell's final output (normally already buffered
/// when the wake arrives) but caps both latency and memory.
#[cfg(not(windows))]
const DRAIN_BUDGET: std::time::Duration = std::time::Duration::from_millis(75);
#[cfg(not(windows))]
const DRAIN_MAX_BYTES: usize = 256 * 1024;

/// Bounded log of recent output batches, oldest first. Each entry carries
/// both its slice `seq` (the ack watermark the renderer reports at
/// capture) and its capture timestamp (wall-clock fallback for entries
/// saved before seq watermarks existed).
struct ReplayBuf {
    chunks: VecDeque<(u64, u64, Vec<u8>)>,
    bytes: usize,
}

impl ReplayBuf {
    fn new() -> Self {
        Self {
            chunks: VecDeque::new(),
            bytes: 0,
        }
    }

    fn push(&mut self, seq: u64, at_ms: u64, payload: &[u8]) {
        self.bytes += payload.len();
        self.chunks.push_back((seq, at_ms, payload.to_vec()));
        while self.bytes > REPLAY_MAX_BYTES {
            if let Some((_, _, old)) = self.chunks.pop_front() {
                self.bytes -= old.len();
            }
        }
    }

    /// Chunks with a seq strictly after `since_seq`, oldest first. The seq
    /// watermark is exact: a slice still queued in xterm at capture time is
    /// unacked, so its seq is above the watermark even when its wall-clock
    /// timestamp is not — a timestamp cutoff would skip it.
    fn newer_than_seq<'a>(
        &'a self,
        since_seq: u64,
    ) -> impl Iterator<Item = &'a (u64, u64, Vec<u8>)> + 'a {
        self.chunks
            .iter()
            .skip_while(move |(seq, _, _)| *seq <= since_seq)
    }

    /// Wall-clock fallback for entries saved before seq watermarks existed.
    fn newer_than_ms<'a>(
        &'a self,
        since_ms: u64,
    ) -> impl Iterator<Item = &'a (u64, u64, Vec<u8>)> + 'a {
        self.chunks
            .iter()
            .skip_while(move |(_, ts, _)| *ts <= since_ms)
    }
}

/// Credit gate for live PTY slices. Seqs come from a process-global
/// counter (unique, send-ordered); `pending` is a set of unacked live
/// seqs, so out-of-order/unknown acks are no-ops and a late ack for a
/// reused id can never match a new session's gate. `acquire` blocks at
/// `CREDIT_WINDOW` until an ack, close, or reader drain. The gate mutex
/// is never held across `Channel::send` or the sinks lock; `flush` and
/// `reattach` both take sinks → replay, in that order.
/// Outcome of [`DataGate::acquire`]: a credit was reserved, the gate is
/// draining (reader gone — send without a credit), or the session is
/// closed (stop sending).
#[derive(Debug, PartialEq, Eq)]
enum AcquireOutcome {
    Granted(u64),
    Bypass(u64),
    Closed,
}

/// Process-global slice-seq allocator: starts at 1, `0` is never sent,
/// every gate / bypass path draws from it via `fetch_add(1)`. Global
/// uniqueness is what makes `pty_data_ack` id-only lookups safe under
/// terminal-id reuse. `Relaxed` suffices — the counter only needs
/// atomic uniqueness/monotonicity.
static NEXT_SEQ: AtomicU64 = AtomicU64::new(1);

fn alloc_seq() -> u64 {
    NEXT_SEQ.fetch_add(1, Ordering::Relaxed)
}

struct DataGate {
    state: Mutex<GateState>,
    credit: Condvar,
}

struct GateState {
    pending: HashSet<u64>,
    closed: bool,
    /// Set by the reader thread just before it drops `chunk_tx`
    /// (reader disconnect). `acquire` then returns `Bypass` instead of
    /// blocking, so the coalescer can finish the current batch and reach
    /// the `recv()` `Err` branch even when the window is full and no acks
    /// are coming. Sticky for the life of the gate; `closed` still takes
    /// precedence over it.
    draining: bool,
}

impl DataGate {
    fn new() -> Self {
        Self {
            state: Mutex::new(GateState {
                pending: HashSet::new(),
                closed: false,
                draining: false,
            }),
            credit: Condvar::new(),
        }
    }

    /// Reserve a credit and allocate the next live seq, blocking while
    /// the window is full. Returns `Granted` with the seq in `pending`
    /// until [`Self::ack`] or [`Self::discard`] removes it; `Bypass`
    /// (seq allocated, never in `pending`) once the reader is draining;
    /// or `Closed` when the session is closed.
    fn acquire(&self) -> AcquireOutcome {
        let mut state = self.state.lock().unwrap();
        loop {
            if state.closed {
                return AcquireOutcome::Closed;
            }
            if state.draining {
                return AcquireOutcome::Bypass(alloc_seq());
            }
            if state.pending.len() < CREDIT_WINDOW {
                let seq = alloc_seq();
                state.pending.insert(seq);
                return AcquireOutcome::Granted(seq);
            }
            state = self.credit.wait(state).unwrap();
        }
    }

    /// Allocate the next seq without taking a credit. Used by the exit
    /// flush and reattach replay, which must never wait for acks. The
    /// seq still comes from the global counter, so ordering is preserved.
    fn next_seq_bypass(&self) -> u64 {
        alloc_seq()
    }

    /// Release the credit held by `seq`. `true` when it freed a credit;
    /// `false` for unknown, duplicate, bypass or stale seqs (no-op).
    fn ack(&self, seq: u64) -> bool {
        let mut state = self.state.lock().unwrap();
        if state.pending.remove(&seq) {
            self.credit.notify_one();
            true
        } else {
            false
        }
    }

    /// Drop a reserved credit without an ack — the slice was never sent
    /// (no sinks, or the `Channel::send` failed), so no ack will arrive.
    fn discard(&self, seq: u64) {
        let mut state = self.state.lock().unwrap();
        if state.pending.remove(&seq) {
            self.credit.notify_one();
        }
    }

    /// Wake a coalescer blocked on credit so it can exit promptly.
    fn close(&self) {
        let mut state = self.state.lock().unwrap();
        state.closed = true;
        self.credit.notify_all();
    }

    /// Reader disconnect: wake a coalescer blocked on credit so it can
    /// finish the current batch as `Bypass` and reach the exit path
    /// without waiting for acks. Called by the reader thread *before*
    /// it drops `chunk_tx`, so the wake always precedes the coalescer's
    /// `recv()` `Err`. Idempotent.
    fn begin_drain(&self) {
        let mut state = self.state.lock().unwrap();
        state.draining = true;
        self.credit.notify_all();
    }

    /// A reattach replaces the consumer: acks for slices sent to the old
    /// page will never arrive, so drop every pending credit and wake the
    /// coalescer. The seq counter is untouched, and stale acks from the
    /// old page are no-ops because their seqs are no longer pending.
    fn reattach_reset(&self) {
        let mut state = self.state.lock().unwrap();
        state.pending.clear();
        self.credit.notify_all();
    }
}

/// Encode one slice as the wire payload `"<seq>:<base64>"`. The base64
/// alphabet contains no `:`, so the renderer splits unambiguously on
/// the first colon.
fn encode_data_slice(seq: u64, slice: &[u8]) -> String {
    format!("{seq}:{}", BASE64_STANDARD.encode(slice))
}

/// Upper bound on a single OSC 7 payload; anything longer aborts the
/// scan (guards against a stray `\x1b]7;` swallowing the stream).
const OSC7_MAX_PAYLOAD: usize = 4096;

/// Incremental scanner for OSC 7 (`ESC ] 7 ; file://host/path BEL/ST`),
/// the shell's way of reporting its working directory. No built-in
/// shell emits it natively under ConPTY; `shells::with_cwd_hook` adds
/// a hook to each, and any shell with integration of its own works
/// without changes here.
/// Stateful by design: the reader delivers arbitrary chunks, so a
/// sequence can split across them — including between `\x1b` and `]`.
pub struct Osc7Scanner {
    state: OscState,
    payload: Vec<u8>,
}

enum OscState {
    Idle,
    Esc,
    Bracket,
    Start,
    Payload,
    PayloadEsc,
}

impl Osc7Scanner {
    pub fn new() -> Self {
        Self {
            state: OscState::Idle,
            payload: Vec::new(),
        }
    }

    pub fn scan(&mut self, chunk: &[u8]) -> Vec<String> {
        // Fast path: while idle, a chunk with no `ESC` cannot start a
        // sequence, so skip the byte loop entirely. Only valid when idle
        // — mid-sequence states must still scan `ESC`-free chunks.
        if matches!(self.state, OscState::Idle) && !chunk.contains(&0x1b) {
            return Vec::new();
        }
        let mut found: Option<Vec<String>> = None;
        for &b in chunk {
            match self.state {
                OscState::Idle => {
                    if b == 0x1b {
                        self.state = OscState::Esc;
                    }
                }
                OscState::Esc => {
                    self.state = if b == b']' {
                        OscState::Bracket
                    } else {
                        OscState::Idle
                    };
                }
                OscState::Bracket => {
                    self.state = if b == b'7' {
                        OscState::Start
                    } else {
                        OscState::Idle
                    };
                }
                OscState::Start => {
                    if b == b';' {
                        self.payload.clear();
                        self.state = OscState::Payload;
                    } else {
                        self.state = OscState::Idle;
                    }
                }
                OscState::Payload => {
                    if b == 0x07 {
                        if let Some(p) = parse_osc7_payload(&self.payload) {
                            found.get_or_insert_with(Vec::new).push(p);
                        }
                        self.state = OscState::Idle;
                    } else if b == 0x1b {
                        self.state = OscState::PayloadEsc;
                    } else if self.payload.len() < OSC7_MAX_PAYLOAD {
                        self.payload.push(b);
                    } else {
                        self.state = OscState::Idle;
                    }
                }
                OscState::PayloadEsc => {
                    if b == b'\\' {
                        if let Some(p) = parse_osc7_payload(&self.payload) {
                            found.get_or_insert_with(Vec::new).push(p);
                        }
                        self.state = OscState::Idle;
                    } else if b == 0x1b {
                        // `\x1b\x1b`: the second one may open a new sequence.
                        self.state = OscState::Esc;
                    } else {
                        // Any other escape (e.g. a title OSC) aborts this one.
                        self.state = OscState::Idle;
                    }
                }
            }
        }
        found.unwrap_or_default()
    }
}

impl Default for Osc7Scanner {
    fn default() -> Self {
        Self::new()
    }
}

/// `file://host/path` payload → a usable cwd, or `None` when it is not
/// one we can use. Only the empty-host form (`file:///...`) is
/// accepted: a non-empty host means a remote path with no local
/// mapping. Two shapes are recognised:
/// - **Windows drive path** (`C:/...` or `C:\...`): backslashes
///   normalised to `/`.
/// - **Unix path** (`file:///home/...`, the WSL hook): the leading `/`
///   consumed as the authority separator is restored.
///
/// The path is percent-decoded (lenient: an invalid `%xx` stays
/// literal). UNC paths and anything else are skipped.
fn parse_osc7_payload(payload: &[u8]) -> Option<String> {
    let s = std::str::from_utf8(payload).ok()?;
    let rest = s.strip_prefix("file://")?;
    let slash = rest.find('/')?;
    if !rest[..slash].is_empty() {
        return None; // remote host — cannot map to a local path
    }
    let path = percent_decode(&rest[slash + 1..])?;
    let bytes = path.as_bytes();
    // Windows drive path: `C:/...` or `C:\...`.
    if bytes.len() >= 3 && bytes[1] == b':' && (bytes[2] == b'/' || bytes[2] == b'\\') {
        return Some(path.replace('\\', "/"));
    }
    // Unix path (WSL): `file:///home/...` — restore the leading `/`
    // consumed as the authority separator. UNC (`\\...`) is not a Unix path.
    if slash == 0 && !bytes.is_empty() && bytes[0] != b'/' && bytes[0] != b'\\' {
        return Some(format!("/{path}"));
    }
    None
}

fn percent_decode(s: &str) -> Option<String> {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(hi), Some(lo)) = (
                (bytes[i + 1] as char).to_digit(16),
                (bytes[i + 2] as char).to_digit(16),
            ) {
                out.push((hi * 16 + lo) as u8);
                i += 3;
                continue;
            }
            // Invalid `%xx`: fall through so the '%' stays literal.
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8(out).ok()
}

/// Exit code reported to the renderer for a finished child. A signal
/// death has no process exit code (`exit_code()` falls back to 1), so
/// report the shell convention `128 + signal` (SIGKILL → 137); normal
/// exits keep their real code. Windows has no signal concept, so
/// `signal_num()` is always `None` there.
fn renderer_exit_code(status: &ExitStatus) -> i32 {
    exit_code_for(status.signal_num(), status.exit_code())
}

fn exit_code_for(signal: Option<i32>, code: u32) -> i32 {
    match signal {
        Some(signal) => 128 + signal,
        None => code as i32,
    }
}

/// Kill a just-spawned child on a post-spawn setup failure. The
/// vendored `portable-pty` `Child` has no `Drop`, so an early return
/// here would orphan a live shell.
fn kill_spawned_child(killer: &mut Box<dyn ChildKiller + Send + Sync>) {
    let _ = killer.kill();
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// The two Channels a terminal pushes into, behind a `Mutex` so a
/// remounted component can swap them without restarting the PTY.
/// Output is `"<seq>:<base64>"`, **not** raw bytes: raw payloads travel
/// as JSON byte arrays (or a fetch round-trip) and parse laggy, while
/// base64 is a single string decoded natively. The seq is the ack
/// credit-window key; `MAX_BATCH` keeps the JSON form under 8192 bytes.
#[derive(Clone)]
pub struct Sinks {
    pub data: Channel<String>,
    pub exit: Channel<ExitEvent>,
}

/// Payload of the terminal-exit event. The renderer only cares that
/// it fired; the code is here for debugging.
#[derive(Clone, Copy, Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExitEvent {
    pub exit_code: Option<i32>,
}

pub enum PtyCmd {
    Write(Vec<u8>),
    Resize {
        cols: u16,
        rows: u16,
    },
    ChildExited,
    /// Explicit close: same teardown, but no exit event is emitted because
    /// the renderer has already unmounted the component.
    Close,
}

pub struct Terminal {
    /// Identity of the shell, kept for diagnostics: the orphan-process
    /// check compares these against what is left running.
    #[allow(dead_code)]
    pub id: String,
    #[allow(dead_code)]
    pub generation: u64,
    #[allow(dead_code)]
    pub pid: u32,
    /// `child.clone_killer()`, taken before the child moved to the waiter.
    killer: Mutex<Box<dyn ChildKiller + Send + Sync>>,
    /// Unix SessionReaper handle, kept only when the shell's session was
    /// successfully registered at spawn. `close()` kills the whole
    /// session through it; `None` falls back to `killer` (the
    /// portable-pty SIGHUP, which only reaches the shell itself).
    #[cfg(not(windows))]
    job: Option<Job>,
    tx: Sender<PtyCmd>,
    sinks: Arc<Mutex<Option<Sinks>>>,
    closing: Arc<AtomicBool>,
    /// Set by `close()`; tells the coalescer to stay quiet about the exit.
    replay: Arc<Mutex<ReplayBuf>>,
    /// Recent output kept for reattach replay — see `ReplayBuf`.
    gate: Arc<DataGate>,
    /// Live-slice seq counter + ack credit window. Held by the coalescer
    /// (acquire), the `pty_data_ack` command (ack), the reader
    /// (`begin_drain` on exit), and `close`/`reattach` (wake/reset).
    cwd: Arc<Mutex<Option<String>>>,
    /// Primary cwd source (see [`super::peb_cwd`]): on Windows the PEB
    /// for `cmd` and `bash.exe` custom shells; on Unix every shell, via
    /// `/proc/<pid>/cwd`. Computed once at spawn from the shell id /
    /// executable.
    peb_eligible: bool,
    /// Unix: a dup of the master fd for the metadata watcher to
    /// `tcgetpgrp` on. A query only — never read or written — and closed
    /// with the terminal. `None` (dup failed) means PID-only metadata.
    #[cfg(not(windows))]
    fg_fd: Option<std::fs::File>,
}

impl Terminal {
    /// Point an existing terminal at new Channels and replay, in order,
    /// everything the renderer's last scrollback capture had not yet
    /// acked. Restored scrollback and replay are complementary by
    /// construction: chunks at or below the ack watermark are already
    /// in the restored scrollback, chunks above it were produced while
    /// no page was listening. `since_seq` is preferred; `since_ms` is the
    /// wall-clock fallback for entries saved before seq watermarks.
    /// Runs under the sinks lock: the coalescer's next flush (newer
    /// output) needs the same lock, so replayed — older — chunks can
    /// never arrive after live ones.
    pub fn reattach(&self, sinks: Sinks, since_ms: Option<u64>, since_seq: Option<u64>) {
        // The new page is a fresh consumer, so acks for slices sent to the
        // old page will never arrive. Release every pending credit (gate
        // before sinks, as in `flush`) so a coalescer blocked on the old
        // page's window wakes and resumes against the new sinks.
        self.gate.reattach_reset();
        let mut guard = self.sinks.lock().unwrap();
        // Clone out from under the replay lock before sending: sends are
        // webview round-trips and must not hold the replay lock.
        let replayed: Vec<Vec<u8>> = if let Some(since_seq) = since_seq {
            self.replay
                .lock()
                .unwrap()
                .newer_than_seq(since_seq)
                .map(|(_, _, payload)| payload.clone())
                .collect()
        } else if let Some(since_ms) = since_ms {
            self.replay
                .lock()
                .unwrap()
                .newer_than_ms(since_ms)
                .map(|(_, _, payload)| payload.clone())
                .collect()
        } else {
            Vec::new()
        };
        // Replay bypasses the credit window: it is bounded by
        // `REPLAY_MAX_BYTES` and must not stall behind live acks. Replay
        // entries are already ≤ `MAX_BATCH`; the chunk loop is a defensive
        // bound. Bypass seqs come from the shared counter, so they stay
        // monotonic with live seqs, and acks for them are no-ops.
        'replay: for payload in &replayed {
            for slice in payload.chunks(MAX_BATCH) {
                let seq = self.gate.next_seq_bypass();
                if sinks.data.send(encode_data_slice(seq, slice)).is_err() {
                    break 'replay; // Page is gone again; nothing more to do.
                }
            }
        }
        *guard = Some(sinks);
    }

    /// The renderer parsed the slice with `seq`. Release one credit;
    /// unknown/duplicate/bypass seqs are harmless no-ops.
    pub fn ack_data(&self, seq: u64) {
        self.gate.ack(seq);
    }

    pub fn write(&self, bytes: Vec<u8>) {
        let _ = self.tx.send(PtyCmd::Write(bytes));
    }

    pub fn resize(&self, cols: u16, rows: u16) {
        let _ = self.tx.send(PtyCmd::Resize { cols, rows });
    }

    /// Close the ConPTY and kill the shell as a backup. The result of
    /// `kill()` is deliberately ignored — it must never become the
    /// command's `error`.
    /// Unix: kill the shell's whole session through the SessionReaper
    /// instead of portable-pty's SIGHUP-to-the-shell killer. Falls back
    /// to that killer only when the session was not registered.
    pub fn close(&self) {
        self.closing.store(true, Ordering::SeqCst);
        // Wake a coalescer blocked on the ack credit window so it exits
        // promptly instead of waiting for acks from a page that is going
        // away. Done before the owner teardown; `flush` with a closed gate
        // stops sending and the reader still drains to the exit flush.
        self.gate.close();
        let _ = self.tx.send(PtyCmd::Close);
        #[cfg(not(windows))]
        {
            if let Some(job) = &self.job {
                job.kill_session(self.pid);
                return;
            }
        }
        let _ = self.killer.lock().unwrap().kill();
    }

    /// The shell's current working directory, for a split to inherit.
    /// Windows: PEB-eligible shells (`cmd`, `bash.exe` custom shells) are
    /// queried live from the child process's PEB — `cd` is visible on the
    /// next call and Clink / rc-file interference cannot hide it. If the
    /// PEB read fails, fall back to the OSC 7 tracker; all other shells
    /// use the tracker alone (PowerShell's PEB never tracks
    /// `Set-Location`).
    /// Unix: every shell is read live from `/proc/<pid>/cwd`; the OSC 7
    /// tracker remains the fallback when the process is gone.
    pub fn cwd(&self) -> Option<String> {
        if self.peb_eligible {
            if let Some(cwd) = super::peb_cwd::query_process_cwd(self.pid) {
                return Some(cwd);
            }
        }
        self.cwd.lock().unwrap().clone()
    }

    /// Foreground-process state for the status-bar metadata: on Unix the
    /// foreground group of this terminal's PTY; `None` on Windows (no
    /// ConPTY foreground query) or when the probe fd is unavailable.
    pub fn foreground(&self) -> Option<super::foreground::Foreground> {
        #[cfg(not(windows))]
        {
            let fd = self.fg_fd.as_ref()?.as_raw_fd();
            super::foreground::foreground_of(self.pid, Some(fd))
        }
        #[cfg(windows)]
        {
            super::foreground::foreground_of(self.pid, None)
        }
    }
}

/// Push-based cwd tracking: a per-terminal watcher polls the *same*
/// source as [`Terminal::cwd`] at 500 ms and emits only on change.
/// It never holds the sinks or manager locks while polling/emitting
/// (only `cwd`'s, briefly), and runs on its own thread via
/// `AppHandle::emit`. Nested `su`/`ssh` report the spawned shell's cwd.
pub const TERMINAL_CWD_CHANGED_EVENT: &str = "terminal-cwd-changed";

const CWD_WATCH_INTERVAL: Duration = Duration::from_millis(500);

/// Payload of the `terminal-cwd-changed` event. `cwd` is always a
/// string: a failed read is "unknown", never a change, so the
/// watcher never emits a null that could clear a good displayed
/// path on a transient read failure. The first successful poll
/// emits the initial cwd; afterwards only changes emit.
#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalCwdChanged {
    pub terminal_id: String,
    pub cwd: String,
}

/// Change-only decision for one watcher poll: emit `current` only when
/// it is a real value different from the last emitted one. A `None`
/// (unknown) never emits and never clears `last`; the first `Some`
/// always emits.
fn cwd_change_to_emit(last: &mut Option<String>, current: Option<String>) -> Option<String> {
    let next = current?;
    if last.as_deref() == Some(next.as_str()) {
        return None;
    }
    *last = Some(next.clone());
    Some(next)
}

/// Payload of the `terminal-metadata-changed` event: the shell's pid
/// (always present — a poll with no pid never emits) plus the
/// foreground state when the platform can report it. `busy`/`name`
/// are `None` on Windows and whenever the probe fails, so a transient
/// failure never clears a good displayed value. Emitted change-only.
pub const TERMINAL_METADATA_CHANGED_EVENT: &str = "terminal-metadata-changed";

#[derive(Clone, Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalMetadataChanged {
    pub terminal_id: String,
    pub pid: u32,
    pub busy: Option<bool>,
    pub foreground_pid: Option<u32>,
    pub foreground_name: Option<String>,
}

/// What one watcher poll reports for the metadata fields. `None` when
/// the shell pid is unknown (0), which never emits.
#[derive(Clone, Debug, PartialEq, Eq)]
struct MetadataSnapshot {
    pid: u32,
    busy: Option<bool>,
    foreground_pid: Option<u32>,
    foreground_name: Option<String>,
}

/// Snapshot of a terminal's metadata fields. The pid is static, so a
/// `None` foreground (Windows / probe failure) still yields a
/// PID-only snapshot that emits once.
fn metadata_snapshot(
    pid: u32,
    foreground: Option<&super::foreground::Foreground>,
) -> Option<MetadataSnapshot> {
    if pid == 0 {
        return None;
    }
    Some(MetadataSnapshot {
        pid,
        busy: foreground.map(|f| f.busy),
        foreground_pid: foreground.map(|f| f.pid),
        foreground_name: foreground.and_then(|f| f.name.clone()),
    })
}

/// Change-only decision for one metadata poll: emit only when the
/// snapshot differs from the last emitted one. A `None` (unknown pid)
/// never emits and never clears `last`.
fn metadata_change_to_emit(
    last: &mut Option<MetadataSnapshot>,
    current: Option<MetadataSnapshot>,
) -> Option<MetadataSnapshot> {
    let next = current?;
    if last.as_ref() == Some(&next) {
        return None;
    }
    *last = Some(next.clone());
    Some(next)
}

/// The watcher loop, factored over the poll and emit closures so the
/// change-only and generation-guard behaviour is unit-testable.
/// Checks `closing` and [`Manager::is_current`] before every poll
/// and again before every emit, so a closed terminal stops at once
/// and a recreated id (new generation/pid) is never emitted for —
/// including a close that lands while a poll itself is running. Cwd
/// and metadata are polled and emitted independently on the same
/// cadence; neither blocks the other.
fn run_terminal_watcher<FC, FM, EC, EM>(
    terminal: Arc<Terminal>,
    manager: Manager,
    interval: Duration,
    mut poll_cwd: FC,
    mut poll_metadata: FM,
    mut emit_cwd: EC,
    mut emit_metadata: EM,
) where
    FC: FnMut() -> Option<String>,
    FM: FnMut() -> Option<MetadataSnapshot>,
    EC: FnMut(String),
    EM: FnMut(MetadataSnapshot),
{
    let mut last_cwd: Option<String> = None;
    let mut last_metadata: Option<MetadataSnapshot> = None;
    loop {
        if terminal.closing.load(Ordering::SeqCst) {
            break;
        }
        if !manager.is_current(&terminal.id, terminal.generation, terminal.pid) {
            break;
        }
        let cwd_to_emit = cwd_change_to_emit(&mut last_cwd, poll_cwd());
        let metadata_to_emit = metadata_change_to_emit(&mut last_metadata, poll_metadata());
        if cwd_to_emit.is_none() && metadata_to_emit.is_none() {
            std::thread::sleep(interval);
            continue;
        }
        // Re-check before emitting: a close (or a recreate of the id)
        // that landed while a poll was running must not still emit for
        // the old generation — the pre-poll check alone leaves that window.
        if terminal.closing.load(Ordering::SeqCst)
            || !manager.is_current(&terminal.id, terminal.generation, terminal.pid)
        {
            break;
        }
        if let Some(cwd) = cwd_to_emit {
            emit_cwd(cwd);
        }
        if let Some(metadata) = metadata_to_emit {
            emit_metadata(metadata);
        }
        std::thread::sleep(interval);
    }
}

/// Start the terminal watcher for a freshly installed terminal. Called
/// only after [`Manager::install`] succeeds (a spawn closed mid-flight
/// gets no watcher; an `existed:true` reattach reuses the original).
/// Spawn failure is non-fatal: the one-shot `get_terminal_cwd` /
/// `get_terminal_metadata` still work, push is best-effort.
pub fn start_terminal_watcher(app: &tauri::AppHandle, manager: &Manager, terminal: &Arc<Terminal>) {
    let terminal = Arc::clone(terminal);
    let manager = manager.clone();
    let poll_cwd_terminal = Arc::clone(&terminal);
    let poll_metadata_terminal = Arc::clone(&terminal);
    let cwd_app = app.clone();
    let metadata_app = app.clone();
    let cwd_id = terminal.id.clone();
    let metadata_id = terminal.id.clone();
    let _ = std::thread::Builder::new()
        .name(format!("pty-watcher-{}", terminal.id))
        .spawn(move || {
            run_terminal_watcher(
                terminal,
                manager,
                CWD_WATCH_INTERVAL,
                move || poll_cwd_terminal.cwd(),
                move || {
                    metadata_snapshot(
                        poll_metadata_terminal.pid,
                        poll_metadata_terminal.foreground().as_ref(),
                    )
                },
                move |cwd| {
                    let _ = cwd_app.emit(
                        TERMINAL_CWD_CHANGED_EVENT,
                        TerminalCwdChanged {
                            terminal_id: cwd_id.clone(),
                            cwd,
                        },
                    );
                },
                move |metadata| {
                    let _ = metadata_app.emit(
                        TERMINAL_METADATA_CHANGED_EVENT,
                        TerminalMetadataChanged {
                            terminal_id: metadata_id.clone(),
                            pid: metadata.pid,
                            busy: metadata.busy,
                            foreground_pid: metadata.foreground_pid,
                            foreground_name: metadata.foreground_name,
                        },
                    );
                },
            );
        });
}

/// Read one chunk from the Unix master fd. `EIO` means the last slave
/// closed — the same EOF convention as the vendored `PtyFd`.
#[cfg(not(windows))]
fn read_pty_chunk(reader: &mut std::fs::File, buf: &mut [u8]) -> std::io::Result<usize> {
    loop {
        match reader.read(buf) {
            Ok(n) => return Ok(n),
            Err(e) if e.kind() == ErrorKind::Interrupted => continue,
            Err(e) if e.raw_os_error() == Some(libc::EIO) => return Ok(0),
            Err(e) => return Err(e),
        }
    }
}

/// OSC 7 scan + forward one reader chunk; `false` means the coalescer
/// is gone.
#[cfg(not(windows))]
fn forward_pty_chunk(
    chunk: &[u8],
    scanner: &mut Osc7Scanner,
    cwd: &Mutex<Option<String>>,
    chunk_tx: &std::sync::mpsc::SyncSender<Vec<u8>>,
) -> bool {
    for path in scanner.scan(chunk) {
        *cwd.lock().unwrap() = Some(path);
    }
    chunk_tx.send(chunk.to_vec()).is_ok()
}

#[allow(clippy::too_many_arguments)]
pub fn spawn(
    id: String,
    generation: u64,
    shell: &ShellDef,
    // Explicit spawn directory (inherited from the terminal being
    // split off). `None` keeps the shell default — home. For a Windows
    // shell the caller validates it is a real directory; for WSL it may
    // be a Linux path, baked into the spawn hook as a `cd` (not a valid
    // CreateProcess cwd, so it is skipped below).
    cwd: Option<&str>,
    // Shared sink holder — the same `Arc` the manager's `Starting` slot
    // holds, so a recreate landing mid-spawn swaps the Channels and the
    // coalescer picks them up on its next flush.
    sinks: super::manager::SinksHolder,
    initial: PtySize,
    manager: Manager,
    // App-wide job: the shell and everything it spawns are killed when
    // the app process ends. `None` = job creation failed at startup; the
    // spawn still succeeds (behaviour degrades).
    job: Option<&Job>,
    log_dir: &std::path::Path,
) -> Result<Arc<Terminal>, String> {
    let pty_system = native_pty_system();
    let pair = pty_system
        .openpty(initial)
        .map_err(|e| format!("openpty failed: {e}"))?;

    // `CommandBuilder` starts from the process environment, so this only
    // adds or overrides. `TERM` is set by hand because there is no
    // `name` option to derive it from. This is the interactive
    // non-login shell (no `-l`), so `TERM`/`COLORTERM` advertise a
    // 256-colour truecolor terminal before any `shell.env` overrides.
    let peb_eligible = super::peb_cwd::peb_cwd_eligible(&shell.id, &shell.executable);
    // PEB/proc eligibility (Windows cmd / bash.exe, every Unix shell):
    // decided on the un-hooked shell — `with_cwd_hook` never rewrites
    // id or executable.
    // Only the non-Windows hook match below mutates `shell`.
    #[cfg_attr(windows, allow(unused_mut))]
    let mut shell = shells::with_cwd_hook(shell, cwd);
    // On Windows each built-in shell gets an OSC 7 cwd hook so splits
    // can inherit the directory; `inherited_cwd` is baked into the WSL
    // hook as a `cd`. Custom shells are used verbatim (no hook). Unix:
    // no hook is added — cwd is read from /proc.
    #[cfg(not(windows))]
    match shell.id.as_str() {
        // Only the default interactive spawn (empty args): a `-c` command
        // must run verbatim, not be replaced by a startup hook.
        "bash" if shell.args.is_empty() => {
            if let Some(rc) = shells::prepare_bash_hook_file(log_dir) {
                shell.args = vec!["--rcfile".to_owned(), rc.to_string_lossy().into_owned()];
            }
        }
        "fish" if shell.args.is_empty() => {
            shell.args = vec![
                "--init-command".to_owned(),
                shells::FLT_FISH_INIT.to_owned(),
            ];
        }
        _ => {}
    }
    let mut cmd = CommandBuilder::new(&shell.executable);
    cmd.args(&shell.args);
    // A Linux cwd (WSL inheritance) is not a valid CreateProcess cwd
    // — `with_cwd_hook` already baked it into the hook as a `cd`, so
    // skip `cmd.cwd` and let the shell default apply. On Unix an
    // inherited cwd is passed straight to `cmd.cwd`.
    let cwd = match cwd {
        #[cfg(windows)]
        Some(c) if c.starts_with('/') => None,
        Some(c) => Some(c.to_owned()),
        None => {
            let resolved = shells::resolve_env_variables(&shell.cwd);
            if resolved.is_empty() {
                None
            } else {
                Some(resolved)
            }
        }
    };
    if let Some(cwd) = cwd {
        cmd.cwd(cwd);
    }
    cmd.env("TERM", "xterm-256color");
    cmd.env("COLORTERM", "truecolor");
    // `flt` shortcut: the absolute path of this binary, so injected shell
    // functions can invoke it even when the install dir is not on PATH.
    // Set before `shell.env`, so a profile can override it.
    if let Ok(exe) = std::env::current_exe() {
        // WSL's `flt` needs the Windows path in `/mnt/<drive>/…` form.
        #[cfg(windows)]
        let wsl_path = if shell.id == "wsl" {
            shells::windows_path_to_wsl(&exe.to_string_lossy())
        } else {
            None
        };
        cmd.env("FLEXTERM_BIN", exe);
        #[cfg(windows)]
        if let Some(wsl_path) = wsl_path {
            cmd.env("FLEXTERM_BIN_WSL", wsl_path);
        }
    }
    // `flt` shortcut (Unix): `sh` reads `$ENV` on interactive entry; `zsh`
    // reads `$ZDOTDIR` startup files — a redirect dir whose `.zshrc`
    // sources the user's real one. Both set before `shell.env`.
    #[cfg(not(windows))]
    match shell.id.as_str() {
        "sh" => {
            if let Some(hook) = shells::prepare_sh_hook_file(log_dir) {
                cmd.env("ENV", hook);
            }
        }
        "zsh" => {
            if let Some(home) = std::env::var_os("HOME").filter(|h| !h.is_empty()) {
                if let Some(dotdir) =
                    shells::prepare_zsh_dotdir(log_dir, std::path::Path::new(&home))
                {
                    cmd.env("ZDOTDIR", dotdir);
                }
            }
        }
        _ => {}
    }
    // Advertise the selected shell to the shell (and its children) as
    // `SHELL`, resolved to an absolute path. Set before `shell.env`,
    // so a profile can still override it.
    #[cfg(not(windows))]
    {
        let selected = shells::resolve_executable(&shell.executable);
        if !selected.is_empty() {
            cmd.env("SHELL", selected);
        }
    }
    // Non-login shells never run `~/.profile`, so the inherited
    // desktop-session `PATH` may lack `$HOME/.local/bin` / `$HOME/bin`
    // (e.g. a per-user tool installed in `~/.local/bin`). Prepend those
    // dirs when present — before `shell.env`, so a profile can still
    // override `PATH`.
    #[cfg(not(windows))]
    if let Some(path) = shells::augment_user_bin_path() {
        cmd.env("PATH", path);
    }
    for (key, value) in &shell.env {
        cmd.env(key, value);
    }

    let mut child = pair
        .slave
        .spawn_command(cmd)
        .map_err(|e| format!("spawn failed: {e}"))?;
    // The slave shares the master's `Arc<Mutex<Inner>>`, and that `Inner`
    // owns the pseudo console. Dropping the master therefore only runs
    // `ClosePseudoConsole` — and so only gives the reader its EOF —
    // once the slave is gone too.
    drop(pair.slave);

    // Taken before any fallible setup: every error below must kill the
    // child, and the waiter takes the child itself only at the end.
    let mut killer = child.clone_killer();

    // Both handles must be taken before the master moves to the owner thread.
    #[cfg(windows)]
    let reader = match pair.master.try_clone_reader() {
        Ok(reader) => reader,
        Err(e) => {
            kill_spawned_child(&mut killer);
            return Err(format!("try_clone_reader failed: {e}"));
        }
    };
    // Unix: a plain blocking read on the master never returns while a
    // background job still holds the slave, so `wait()`/the exit event
    // would never fire. The reader gets its own dup of the master fd
    // and polls it together with a wakeup socket the owner signals
    // whenever it stops (`ChildExited` after `wait()` returns, or
    // `Close`).
    #[cfg(not(windows))]
    let (reader, wake_tx, wake_rx) = {
        let raw = match pair.master.as_raw_fd() {
            Some(raw) => raw,
            None => {
                kill_spawned_child(&mut killer);
                return Err("master has no raw fd".to_owned());
            }
        };
        let fd = unsafe { libc::fcntl(raw, libc::F_DUPFD_CLOEXEC, 0) };
        if fd < 0 {
            kill_spawned_child(&mut killer);
            return Err(format!(
                "fcntl(F_DUPFD_CLOEXEC) on master failed: {}",
                std::io::Error::last_os_error()
            ));
        }
        // SAFETY: `fd` is a fresh descriptor owned by this File.
        let reader = unsafe { std::fs::File::from_raw_fd(fd) };
        let (wake_tx, wake_rx) = match UnixStream::pair() {
            Ok(pair) => pair,
            Err(e) => {
                kill_spawned_child(&mut killer);
                return Err(format!("wakeup socket failed: {e}"));
            }
        };
        (reader, wake_tx, wake_rx)
    };
    // Unix: a second dup of the master fd for the metadata watcher to
    // `tcgetpgrp` on. Non-fatal when the dup fails — metadata falls
    // back to PID-only, like Windows.
    #[cfg(not(windows))]
    let fg_fd = match pair.master.as_raw_fd() {
        Some(raw) => {
            let fd = unsafe { libc::fcntl(raw, libc::F_DUPFD_CLOEXEC, 0) };
            if fd < 0 {
                None
            } else {
                // SAFETY: `fd` is a fresh descriptor owned by this File.
                Some(unsafe { std::fs::File::from_raw_fd(fd) })
            }
        }
        None => None,
    };
    let writer = match pair.master.take_writer() {
        Ok(writer) => writer,
        Err(e) => {
            kill_spawned_child(&mut killer);
            return Err(format!("take_writer failed: {e}"));
        }
    };

    let pid = child.process_id().unwrap_or(0);

    // Job Object: job membership is inherited, so a shell's detached
    // grandchildren are killed with it. Done immediately after spawn:
    // the shell's startup output takes far longer than this assignment,
    // so nothing can escape the job in practice. Failure is non-fatal.
    // Windows-only: the assignment needs the child's raw process handle.
    #[cfg(windows)]
    if let Some(job) = job {
        match child.as_raw_handle() {
            Some(raw) => {
                if let Err(e) = job.assign(windows::Win32::Foundation::HANDLE(raw as _)) {
                    crate::log::line(
                        log_dir,
                        &format!("job: assignment failed for {id} (pid {pid}): {e}"),
                    );
                }
            }
            None => crate::log::line(
                log_dir,
                &format!("job: no raw handle for {id}; grandchildren may outlive the app"),
            ),
        }
    }
    // Unix: register the shell's session with the SessionReaper.
    // Keep a clone on the terminal only when registration succeeded;
    // otherwise `close()` falls back to portable-pty's killer.
    #[cfg(not(windows))]
    let job_for_terminal = match job {
        Some(job) => match job.assign(pid) {
            Ok(()) => Some(job.clone()),
            Err(e) => {
                crate::log::line(
                    log_dir,
                    &format!("job: assignment failed for {id} (pid {pid}): {e}"),
                );
                None
            }
        },
        None => None,
    };

    let (tx, rx) = mpsc::channel::<PtyCmd>();
    let (chunk_tx, chunk_rx) = sync_channel::<Vec<u8>>(64);
    let exit_code: Arc<Mutex<Option<i32>>> = Arc::new(Mutex::new(None));
    let closing = Arc::new(AtomicBool::new(false));
    // `sinks` is the caller's shared holder, used as-is: a mid-spawn swap
    // by a recreate is visible to the coalescer without further plumbing.

    {
        let mut writer = Some(writer);
        let master = pair.master;
        std::thread::Builder::new()
            .name(format!("pty-owner-{id}"))
            .spawn(move || {
                while let Ok(cmd) = rx.recv() {
                    match cmd {
                        PtyCmd::Write(bytes) => {
                            if let Some(w) = writer.as_mut() {
                                let _ = w.write_all(&bytes);
                                let _ = w.flush();
                            }
                        }
                        PtyCmd::Resize { cols, rows } => {
                            let _ = master.resize(PtySize {
                                rows,
                                cols,
                                pixel_width: 0,
                                pixel_height: 0,
                            });
                        }
                        PtyCmd::ChildExited | PtyCmd::Close => break,
                    }
                }
                // Unix: wake the reader before dropping the master/writer. The
                // reader drains whatever the master has buffered and stops even
                // when a background job still holds the slave open.
                #[cfg(not(windows))]
                {
                    let mut wake = &wake_tx;
                    // `write_all` retries EINTR; the single byte always fits in the
                    // socket buffer, so a lost wakeup cannot strand the reader.
                    let _ = wake.write_all(&[1]);
                }
                // Dropping the master closes the ConPTY, which also ends a
                // still-running shell and gives the reader its EOF.
                drop(writer);
                drop(master);
            })
            .map_err(|e| {
                kill_spawned_child(&mut killer);
                format!("owner thread: {e}")
            })?;
    }

    // Cwd reported by the shell (OSC 7), scanned off the raw output
    // in the reader thread. The bytes themselves are passed through
    // untouched — xterm.js consumes the OSC sequence.
    let cwd_tracker: Arc<Mutex<Option<String>>> = Arc::new(Mutex::new(None));

    // Ack credit window (see `DataGate`). Created before the reader
    // threads so each reader can call `begin_drain()` just before
    // dropping `chunk_tx`.
    let gate: Arc<DataGate> = Arc::new(DataGate::new());

    {
        let mut scanner = Osc7Scanner::new();
        let cwd_for_reader = Arc::clone(&cwd_tracker);
        let gate_for_reader = Arc::clone(&gate);
        #[cfg(windows)]
        {
            std::thread::Builder::new()
                .name(format!("pty-reader-{id}"))
                .spawn(move || {
                    let mut reader = reader;
                    let mut buf = vec![0u8; READ_BUF];
                    loop {
                        match reader.read(&mut buf) {
                            Ok(0) => break, // EOF: the master was dropped
                            Ok(n) => {
                                for path in scanner.scan(&buf[..n]) {
                                    *cwd_for_reader.lock().unwrap() = Some(path);
                                }
                                if chunk_tx.send(buf[..n].to_vec()).is_err() {
                                    break; // coalescer is gone
                                }
                            }
                            Err(e) if e.kind() == ErrorKind::Interrupted => continue,
                            Err(_) => break,
                        }
                    }
                    // Wake a coalescer blocked in `acquire()` first: it must finish the
                    // current batch as Bypass before seeing the disconnect, or the exit
                    // event could stall on acks. Then `chunk_tx` drops, the stop signal.
                    gate_for_reader.begin_drain();
                    drop(chunk_tx);
                })
                .map_err(|e| {
                    kill_spawned_child(&mut killer);
                    format!("reader thread: {e}")
                })?;
        }
        // Unix: poll the dup'd master fd together with the wakeup socket.
        // The blocking read alone would never return while a background job
        // holds the slave, so the shell's exit would never be reported.
        // Master EOF only stops reading the master: the wake is the exit
        // trigger, so the waiter has always stored `exit_code` before the
        // reader disconnects. On wake, drain buffered output (bounded)
        // and stop.
        #[cfg(not(windows))]
        {
            std::thread::Builder::new()
                .name(format!("pty-reader-{id}"))
                .spawn(move || {
                    let mut reader = reader;
                    let wake_rx = wake_rx;
                    let master_fd = reader.as_raw_fd();
                    let wake_fd = wake_rx.as_raw_fd();
                    let mut fds = [
                        libc::pollfd {
                            fd: master_fd,
                            events: libc::POLLIN,
                            revents: 0,
                        },
                        libc::pollfd {
                            fd: wake_fd,
                            events: libc::POLLIN,
                            revents: 0,
                        },
                    ];
                    let mut buf = vec![0u8; READ_BUF];
                    let mut master_open = true;
                    'read: loop {
                        fds[0].revents = 0;
                        fds[1].revents = 0;
                        let (ready, master_ready) = if master_open {
                            let ready = unsafe { libc::poll(fds.as_mut_ptr(), 2, -1) };
                            (ready, fds[0].revents != 0)
                        } else {
                            // Master EOF/EIO: stop reading it; only the wake can end the reader
                            // now.
                            let ready = unsafe { libc::poll(&mut fds[1], 1, -1) };
                            (ready, false)
                        };
                        if ready < 0 {
                            if std::io::Error::last_os_error().kind() == ErrorKind::Interrupted {
                                continue 'read;
                            }
                            break;
                        }
                        if ready == 0 {
                            continue;
                        }
                        let wake_ready = fds[1].revents != 0;
                        // Master first: if output and wake are ready together, the output
                        // must go out before the reader stops.
                        if master_open && master_ready {
                            match read_pty_chunk(&mut reader, &mut buf) {
                                // EOF / EIO: the last slave closed. Keep the terminal alive until
                                // the owner's wake — the waiter stores `exit_code` before
                                // signalling it, so the exit event carries the real code.
                                Ok(0) => master_open = false,
                                Ok(n) => {
                                    if !forward_pty_chunk(
                                        &buf[..n],
                                        &mut scanner,
                                        &cwd_for_reader,
                                        &chunk_tx,
                                    ) {
                                        break;
                                    }
                                }
                                Err(_) => master_open = false,
                            }
                        }
                        if wake_ready {
                            if !master_open {
                                // Master already hit EOF/EIO; nothing left to read, so the wake
                                // ends the reader at once.
                                break 'read;
                            }
                            // Owner/waiter stopped the terminal: drain what the master has
                            // buffered right now (poll timeout 0), then stop even though a
                            // survivor holds the slave. Bounded by time and bytes: a survivor
                            // that keeps writing would otherwise keep the master readable
                            // forever and the reader would never drop `chunk_tx` (no exit
                            // event). The shell's final output was written before `wait()`
                            // returned, so it is in the buffer this drain reads first.
                            let drain_start = std::time::Instant::now();
                            let mut drained = 0usize;
                            loop {
                                if drained >= DRAIN_MAX_BYTES
                                    || drain_start.elapsed() >= DRAIN_BUDGET
                                {
                                    break;
                                }
                                let mut pfd = libc::pollfd {
                                    fd: master_fd,
                                    events: libc::POLLIN,
                                    revents: 0,
                                };
                                let r = unsafe { libc::poll(&mut pfd, 1, 0) };
                                if r < 0 {
                                    if std::io::Error::last_os_error().kind()
                                        == ErrorKind::Interrupted
                                    {
                                        continue;
                                    }
                                    break;
                                }
                                if r == 0 || pfd.revents == 0 {
                                    break;
                                }
                                match read_pty_chunk(&mut reader, &mut buf) {
                                    Ok(0) => break,
                                    Ok(n) => {
                                        drained += n;
                                        if !forward_pty_chunk(
                                            &buf[..n],
                                            &mut scanner,
                                            &cwd_for_reader,
                                            &chunk_tx,
                                        ) {
                                            break;
                                        }
                                    }
                                    Err(_) => break,
                                }
                            }
                            break 'read;
                        }
                    }
                    // `reader`, `wake_rx` and `chunk_tx` drop here; the coalescer sees
                    // the disconnect and flushes any last output before the exit event.
                    // Wake a coalescer blocked in `acquire()` first: the wake must
                    // precede the `chunk_tx` drop below, which is the stop signal.
                    gate_for_reader.begin_drain();
                    drop(chunk_tx);
                })
                .map_err(|e| {
                    kill_spawned_child(&mut killer);
                    format!("reader thread: {e}")
                })?;
        }
    }

    // Replay buffer: every flushed batch is recorded here, whether or
    // not a renderer was listening — that is exactly the gap reattach
    // fills.
    let replay: Arc<Mutex<ReplayBuf>> = Arc::new(Mutex::new(ReplayBuf::new()));

    {
        let sinks = Arc::clone(&sinks);
        let closing = Arc::clone(&closing);
        let exit_code = Arc::clone(&exit_code);
        let replay = Arc::clone(&replay);
        let gate = Arc::clone(&gate);
        let coalescer_manager = manager.clone();
        let coalescer_id = id.clone();
        std::thread::Builder::new()
            .name(format!("pty-coalescer-{id}"))
            .spawn(move || {
                let mut batch: Vec<u8> = Vec::new();
                loop {
                    match chunk_rx.recv() {
                        Ok(chunk) => {
                            // Take ownership when the batch is empty instead of copying the
                            // first chunk into a fresh buffer.
                            if batch.is_empty() {
                                batch = chunk;
                            } else {
                                batch.extend_from_slice(&chunk);
                            }
                            // Merge whatever else the reader already queued so a burst becomes
                            // one message, not one per read.
                            while batch.len() < MAX_BATCH {
                                match chunk_rx.try_recv() {
                                    Ok(more) => batch.extend_from_slice(&more),
                                    Err(_) => break,
                                }
                            }
                            // Drain done (or batch full): send immediately. Waiting for idle
                            // before flushing held every keystroke echo and streaming burst
                            // in the queue.
                            flush(&sinks, &mut batch, &replay, &gate, false);
                        }
                        Err(_) => {
                            // The reader is gone: emit what is left, then the exit event, so
                            // "last output, then exit" holds. Bypass the credit window — a
                            // dead page must never stall the exit event.
                            flush(&sinks, &mut batch, &replay, &gate, true);
                            emit_exit(&sinks, &closing, &exit_code);
                            // The shell is gone: drop this generation's slot even if `install`
                            // has not landed yet (a fast exit can outrun the waiter), so no
                            // dead `Ready` slot is ever published.
                            coalescer_manager.remove(&coalescer_id, generation);
                            break;
                        }
                    }
                }
            })
            .map_err(|e| {
                kill_spawned_child(&mut killer);
                format!("coalescer thread: {e}")
            })?;
    }

    {
        let manager_clone = manager.clone();
        let waiter_id = id.clone();
        let waiter_tx = tx.clone();
        std::thread::Builder::new()
            .name(format!("pty-waiter-{id}"))
            .spawn(move || {
                let status = child.wait();
                let code = status.ok().map(|s| renderer_exit_code(&s));
                // Set before signalling the owner; the owner wakes/drops the
                // reader only after this, so the coalescer can never observe a
                // disconnect and read a missing exit code.
                *exit_code.lock().unwrap() = code;

                // The registry entry goes away when the shell exits, so a later
                // create with the same id spawns instead of resurrecting a dead
                // terminal.
                manager_clone.remove(&waiter_id, generation);

                let _ = waiter_tx.send(PtyCmd::ChildExited);
            })
            .map_err(|e| {
                kill_spawned_child(&mut killer);
                format!("waiter thread: {e}")
            })?;
    }

    Ok(Arc::new(Terminal {
        id,
        generation,
        pid,
        killer: Mutex::new(killer),
        tx,
        sinks,
        closing,
        replay,
        gate,
        cwd: cwd_tracker,
        peb_eligible,
        #[cfg(not(windows))]
        job: job_for_terminal,
        #[cfg(not(windows))]
        fg_fd,
    }))
}

/// Send a coalesced batch, sliced at `MAX_BATCH`, in order: each slice
/// is recorded for replay and sent as `"<seq>:<base64>"` (replay
/// entries are already ≤ `MAX_BATCH`). `bypass` skips credit (the exit
/// flush must never wait for acks); live flushes acquire before the
/// sinks lock and drop the gate guard before the send. Sinks are held
/// across record + send, and acquisition precedes recording, so a
/// slice is recorded and sent atomically w.r.t. `reattach` — the new
/// page sees it exactly once.
fn flush(
    sinks: &Arc<Mutex<Option<Sinks>>>,
    batch: &mut Vec<u8>,
    replay: &Mutex<ReplayBuf>,
    gate: &DataGate,
    bypass: bool,
) {
    if batch.is_empty() {
        return;
    }
    for slice in batch.chunks(MAX_BATCH) {
        let seq = if bypass {
            gate.next_seq_bypass()
        } else {
            match gate.acquire() {
                AcquireOutcome::Granted(seq) | AcquireOutcome::Bypass(seq) => seq,
                AcquireOutcome::Closed => {
                    // Closed while blocked on credit: this slice is not replay-
                    // recorded, and `batch.clear()` below drops it and every remaining
                    // slice — the terminal is going away.
                    break;
                }
            }
        };
        let sent = {
            let guard = sinks.lock().unwrap();
            replay.lock().unwrap().push(seq, now_ms(), slice);
            guard
                .as_ref()
                .map(|s| s.data.send(encode_data_slice(seq, slice)))
        };
        // No sinks or a failed send means no ack will ever arrive: drop
        // the reserved credit instead of letting the window fill with
        // dead slices. Bypass seqs are never pending, so this is a no-op
        // for them.
        if !matches!(sent, Some(Ok(()))) {
            gate.discard(seq);
        }
    }
    batch.clear();
}

fn emit_exit(
    sinks: &Arc<Mutex<Option<Sinks>>>,
    closing: &AtomicBool,
    exit_code: &Mutex<Option<i32>>,
) {
    let code = *exit_code.lock().unwrap();
    let explicit = closing.load(Ordering::SeqCst);

    if let Some(sinks) = sinks.lock().unwrap().as_ref() {
        if !explicit {
            let _ = sinks.exit.send(ExitEvent { exit_code: code });
        }
    }
    // Either way the terminal is finished; drop the Channels so nothing
    // more is ever sent through them.
    *sinks.lock().unwrap() = None;
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::pty::manager::{Reserve, SinksHolder};
    use std::time::{Duration, Instant};
    use tauri::ipc::InvokeResponseBody;

    fn size() -> PtySize {
        PtySize {
            rows: 24,
            cols: 80,
            pixel_width: 0,
            pixel_height: 0,
        }
    }

    /// Decode a `"<seq>:<base64>"` wire payload into its seq and bytes.
    /// Panics on a malformed payload — tests pin the format.
    fn decode_data_payload(json: &str) -> (u64, Vec<u8>) {
        let payload = json.trim_matches('"');
        let (seq, encoded) = payload
            .split_once(':')
            .expect("payload must carry a seq prefix");
        (
            seq.parse().expect("seq must be a u64"),
            BASE64_STANDARD.decode(encoded).expect("base64 must decode"),
        )
    }

    fn json_len(payload: &str) -> usize {
        payload.len() + 2
    }

    /// Acquire one live credit, failing the test on `Bypass`/`Closed`.
    /// Seqs are process-global, so tests must never assume a particular
    /// value — only that a `Granted` seq is unique.
    fn acquire_granted(gate: &DataGate) -> u64 {
        match gate.acquire() {
            AcquireOutcome::Granted(seq) => seq,
            other => panic!("expected Granted, got {other:?}"),
        }
    }

    /// `clone_killer().kill()` must return `Ok` and the child must
    /// really be gone.
    #[test]
    fn clone_killer_kill_succeeds_and_terminates_the_child() {
        let pair = native_pty_system().openpty(size()).expect("openpty");
        // Long-lived, silent child: on Windows `ping -n 60`, on Unix
        // `sleep 60` — either way the child must still be running when
        // `kill()` fires, so a no-op killer cannot pass.
        #[cfg(windows)]
        let cmd = {
            let mut cmd = CommandBuilder::new("cmd.exe");
            cmd.arg("/c");
            cmd.arg("ping -n 60 127.0.0.1 >nul");
            cmd
        };
        #[cfg(not(windows))]
        let cmd = {
            let mut cmd = CommandBuilder::new("bash");
            cmd.arg("-c");
            cmd.arg("sleep 60");
            cmd
        };
        let mut child = pair.slave.spawn_command(cmd).expect("spawn");
        drop(pair.slave);

        let mut killer = child.clone_killer();
        killer.kill().expect("kill() must return Ok (patch P2)");

        let deadline = Instant::now() + Duration::from_secs(10);
        loop {
            match child.try_wait().expect("try_wait") {
                Some(_) => break,
                None => {
                    assert!(
                        Instant::now() < deadline,
                        "child was still alive 10 s after kill()"
                    );
                    std::thread::sleep(Duration::from_millis(50));
                }
            }
        }
    }

    /// The reader must not see EOF while the master is alive — not even
    /// after the shell has exited and printed — and must see it once
    /// the master is dropped. This is the behaviour the whole exit
    /// sequence in `spawn` is built around. ConPTY-specific: the Unix
    /// reader ends on its own once the shell exits, so this pins the
    /// Windows contract only.
    /// Mechanism: the output pipe's write end is held by the pseudo
    /// console itself, and `PsuedoCon::drop` calls `ClosePseudoConsole`.
    /// That only runs when the last `Arc<Mutex<Inner>>` goes away, i.e.
    /// when both the slave and the master have been dropped. Hence
    /// `drop(pair.slave)` before spawning.
    #[cfg(windows)]
    #[test]
    fn reader_sees_eof_only_after_the_master_is_dropped() {
        let pair = native_pty_system().openpty(size()).expect("openpty");
        let mut cmd = CommandBuilder::new("cmd.exe");
        cmd.arg("/c");
        cmd.arg("echo hello");
        let mut child = pair.slave.spawn_command(cmd).expect("spawn");
        drop(pair.slave);

        let mut reader = pair.master.try_clone_reader().expect("reader");
        let (tx, rx) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            let mut buf = [0u8; 256];
            let mut events: Vec<i32> = Vec::new();
            loop {
                match reader.read(&mut buf) {
                    Ok(0) => {
                        events.push(0);
                        break;
                    }
                    Ok(n) => events.push(n as i32),
                    Err(e) if e.kind() == ErrorKind::Interrupted => continue,
                    Err(_) => {
                        events.push(-1);
                        break;
                    }
                }
            }
            let _ = tx.send(events);
        });

        // The shell has printed and exited by now, but the read must still
        // be open: ConPTY keeps the pipe alive until the pseudo console
        // closes.
        assert!(
            matches!(
                rx.recv_timeout(Duration::from_millis(750)),
                Err(std::sync::mpsc::RecvTimeoutError::Timeout)
            ),
            "the reader ended before the master was dropped"
        );

        drop(pair.master);
        let events = rx
            .recv_timeout(Duration::from_secs(10))
            .expect("reader never finished after the master was dropped");
        assert!(
            matches!(events.last(), Some(0) | Some(-1)),
            "reader ended with {events:?}"
        );
        assert!(
            events.iter().any(|e| *e > 0),
            "no output from `echo hello`: {events:?}"
        );
        let _ = child.wait();
    }

    /// Unix counterpart: a real PTY behaves opposite to ConPTY — when
    /// the shell exits and the slave side is gone, the reader drains
    /// the last output and then ends (EOF, or EIO on Linux) *while the
    /// master is still alive*. The spawn teardown must not rely on the
    /// master being dropped first for the reader to finish.
    #[cfg(not(windows))]
    #[test]
    fn reader_ends_after_the_shell_exits_while_the_master_is_alive() {
        let pair = native_pty_system().openpty(size()).expect("openpty");
        let mut cmd = CommandBuilder::new("bash");
        cmd.arg("-c");
        cmd.arg("echo UNIX_EOF_MARKER");
        let mut child = pair.slave.spawn_command(cmd).expect("spawn");
        drop(pair.slave);

        let mut reader = pair.master.try_clone_reader().expect("reader");
        let (tx, rx) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            let mut buf = [0u8; 256];
            let mut events: Vec<i32> = Vec::new();
            let mut all: Vec<u8> = Vec::new();
            loop {
                match reader.read(&mut buf) {
                    Ok(0) => {
                        events.push(0);
                        break;
                    }
                    Ok(n) => {
                        events.push(n as i32);
                        all.extend_from_slice(&buf[..n]);
                    }
                    Err(e) if e.kind() == ErrorKind::Interrupted => continue,
                    Err(_) => {
                        events.push(-1);
                        break;
                    }
                }
            }
            let _ = tx.send((events, all));
        });

        // The shell prints and exits right away; the master is still held
        // here, so the reader must finish on its own and have delivered
        // the output.
        let (events, all) = rx
            .recv_timeout(Duration::from_secs(10))
            .expect("reader never finished after the shell exited");
        assert!(
            matches!(events.last(), Some(0) | Some(-1)),
            "reader ended with {events:?}"
        );
        assert!(
            String::from_utf8_lossy(&all).contains("UNIX_EOF_MARKER"),
            "output lost before the reader ended: {events:?}"
        );
        let _ = child.wait();
    }

    /// A recreate that lands while a spawn is in flight must hand the
    /// finished terminal the *new* Channels. Before the shared
    /// `SinksHolder` existed, the second `create_terminal` saw a
    /// `Starting` slot, found no `Ready` terminal, and silently dropped
    /// its Channels — the remounted component would show a blank
    /// terminal forever.
    #[test]
    fn sinks_swapped_mid_spawn_are_what_the_terminal_streams_to() {
        use std::sync::mpsc;

        let (tx_a, rx_a) = mpsc::channel::<InvokeResponseBody>();
        let (tx_b, rx_b) = mpsc::channel::<InvokeResponseBody>();
        let sinks_a = Sinks {
            data: Channel::new(move |body| {
                let _ = tx_a.send(body);
                Ok(())
            }),
            exit: Channel::new(|_| Ok(())),
        };
        let sinks_b = Sinks {
            data: Channel::new(move |body| {
                let _ = tx_b.send(body);
                Ok(())
            }),
            exit: Channel::new(|_| Ok(())),
        };

        let manager = Manager::new();
        let generation = manager.next_generation();
        let holder: SinksHolder = Arc::new(Mutex::new(Some(sinks_a)));
        assert!(matches!(
            manager.reserve("race-test", generation, Arc::clone(&holder)),
            Reserve::Reserved
        ));

        // A shell that stays silent for ~2 s and then prints, so the swap
        // below lands long before the first byte.
        #[cfg(windows)]
        let shell = ShellDef {
            id: "cmd".to_owned(),
            name: "Command Prompt".to_owned(),
            executable: "cmd.exe".to_owned(),
            args: vec![
                "/c".to_owned(),
                "ping -n 3 127.0.0.1 >nul & echo RACED".to_owned(),
            ],
            cwd: String::new(),
            env: Default::default(),
            icon: "cmd".to_owned(),
        };
        #[cfg(not(windows))]
        let shell = ShellDef {
            id: "bash".to_owned(),
            name: "Bash".to_owned(),
            executable: "bash".to_owned(),
            args: vec!["-c".to_owned(), "sleep 2; echo RACED".to_owned()],
            cwd: String::new(),
            env: Default::default(),
            icon: "bash".to_owned(),
        };
        let terminal = spawn(
            "race-test".to_owned(),
            generation,
            &shell,
            None,
            Arc::clone(&holder),
            size(),
            manager.clone(),
            None,
            std::env::temp_dir().as_path(),
        )
        .expect("spawn");

        // The remounted component swaps its Channels in while the first
        // one is still "mounted".
        *holder.lock().unwrap() = Some(sinks_b);
        assert!(
            manager.install("race-test", generation, terminal).is_none(),
            "the swapped-in terminal must install cleanly"
        );

        let decoded = |json: &str| -> String {
            let (_, bytes) = decode_data_payload(json);
            String::from_utf8_lossy(&bytes).into_owned()
        };
        let deadline = Instant::now() + Duration::from_secs(15);
        let mut got_raced = false;
        while Instant::now() < deadline && !got_raced {
            match rx_b.recv_timeout(Duration::from_millis(250)) {
                Ok(InvokeResponseBody::Json(json)) => {
                    if decoded(&json).contains("RACED") {
                        got_raced = true;
                    }
                }
                Ok(_) => {}
                Err(mpsc::RecvTimeoutError::Timeout) => continue,
                Err(_) => break,
            }
        }
        assert!(
            got_raced,
            "the remounted channel never received the terminal output"
        );

        // ... and never on the superseded one. The old channel may
        // legitimately carry startup noise, so we only assert the marker
        // is absent — a broken swap would send it to A or drop it.
        let mut a_saw_marker = false;
        while let Ok(InvokeResponseBody::Json(json)) = rx_a.try_recv() {
            if decoded(&json).contains("RACED") {
                a_saw_marker = true;
            }
        }
        assert!(
            !a_saw_marker,
            "the superseded channel received the terminal output"
        );
    }

    /// A shell that exits immediately must not leave a permanently
    /// installed dead `Ready` slot: whether the waiter/coalescer
    /// removes it before or after `install`, the slot must be gone
    /// shortly after and the id must be reservable again.
    #[test]
    fn immediate_exit_shell_leaves_no_ready_slot() {
        let manager = Manager::new();
        let generation = manager.next_generation();
        let holder: SinksHolder = Arc::new(Mutex::new(None));
        assert!(matches!(
            manager.reserve("fast-shell", generation, Arc::clone(&holder)),
            Reserve::Reserved
        ));
        #[cfg(windows)]
        let shell = ShellDef {
            id: "cmd".to_owned(),
            name: "Command Prompt".to_owned(),
            executable: "cmd.exe".to_owned(),
            args: vec!["/c".to_owned(), "exit 0".to_owned()],
            cwd: String::new(),
            env: Default::default(),
            icon: "cmd".to_owned(),
        };
        #[cfg(not(windows))]
        let shell = ShellDef {
            id: "bash".to_owned(),
            name: "Bash".to_owned(),
            executable: "bash".to_owned(),
            args: vec!["-c".to_owned(), "exit 0".to_owned()],
            cwd: String::new(),
            env: Default::default(),
            icon: "bash".to_owned(),
        };
        let terminal = spawn(
            "fast-shell".to_owned(),
            generation,
            &shell,
            None,
            holder,
            size(),
            manager.clone(),
            None,
            std::env::temp_dir().as_path(),
        )
        .expect("spawn");
        if let Some(orphan) = manager.install("fast-shell", generation, terminal) {
            orphan.close();
        }
        let deadline = Instant::now() + Duration::from_secs(10);
        while manager.ready("fast-shell").is_some() {
            assert!(
                Instant::now() < deadline,
                "dead Ready slot was never removed for an immediate-exit shell"
            );
            std::thread::sleep(Duration::from_millis(25));
        }
        let holder: SinksHolder = Arc::new(Mutex::new(None));
        assert!(
            matches!(
                manager.reserve("fast-shell", manager.next_generation(), holder),
                Reserve::Reserved
            ),
            "id must be reusable after the shell exits"
        );
    }

    /// The renderer decodes every data message as base64. Pin that
    /// contract here: raw `Response` bytes would travel as a JSON
    /// array of byte literals — through a fetch round-trip for
    /// anything over 1 KiB — which is what made the terminal laggy.
    #[test]
    fn flush_sends_the_batch_as_a_base64_string() {
        use tauri::ipc::InvokeResponseBody;

        let (tx, rx) = std::sync::mpsc::channel::<InvokeResponseBody>();
        let data = Channel::new(move |body| {
            let _ = tx.send(body);
            Ok(())
        });
        let sinks = Arc::new(Mutex::new(Some(Sinks {
            data,
            exit: Channel::new(|_| Ok(())),
        })));

        let mut batch = b"hello pty\n".to_vec();
        flush(
            &sinks,
            &mut batch,
            &Mutex::new(ReplayBuf::new()),
            &DataGate::new(),
            false,
        );
        assert!(batch.is_empty(), "flush must reset the buffer for reuse");

        match rx.recv().expect("a message was sent") {
            InvokeResponseBody::Json(json) => {
                let (seq, bytes) = decode_data_payload(&json);
                assert!(seq >= 1, "seq 0 is never sent");
                assert_eq!(bytes, b"hello pty\n");
            }
            other => panic!("expected a Json body, got {other:?}"),
        }
    }

    /// Signal deaths report the shell convention `128 + signal`; a
    /// normal exit keeps its real code (including 0 and 255).
    #[test]
    fn exit_code_for_maps_signal_deaths_to_128_plus_signal() {
        assert_eq!(exit_code_for(Some(9), 1), 137); // SIGKILL
        assert_eq!(exit_code_for(Some(15), 1), 143); // SIGTERM
        assert_eq!(exit_code_for(Some(1), 1), 129); // SIGHUP
        assert_eq!(exit_code_for(Some(2), 1), 130); // SIGINT
        assert_eq!(exit_code_for(None, 0), 0);
        assert_eq!(exit_code_for(None, 7), 7);
        assert_eq!(exit_code_for(None, 255), 255);
    }

    /// A signal death must surface its real code through the whole
    /// waiter → coalescer → exit-event path, not the `1` fallback.
    #[cfg(not(windows))]
    #[test]
    fn signal_kill_reports_128_plus_signal() {
        let mut h = PtyHarness::launch("kill -9 $$", true);
        assert!(
            h.wait_exit(Duration::from_secs(10)),
            "shell exit event missing after SIGKILL"
        );
        assert_eq!(h.exit_code, Some(137), "SIGKILL should report 137");
    }

    #[test]
    fn max_batch_serialized_json_stays_below_direct_execute_threshold() {
        let full = vec![b'x'; MAX_BATCH];
        let payload = encode_data_slice(u64::MAX, &full);
        assert_eq!(BASE64_STANDARD.encode(&full).len(), 8000);
        assert!(
            json_len(&payload) < 8192,
            "worst-case JSON form is {} bytes",
            json_len(&payload)
        );
        // The smallest seq must fit too (prefix is shorter, but pin it).
        assert!(json_len(&encode_data_slice(1, &full)) < 8192);
        assert_eq!(CREDIT_WINDOW, 16);
    }

    /// Every live payload's JSON form is < 8192, decoded slices
    /// concatenate to the input in order, and seqs strictly increase —
    /// for batches crossing `MAX_BATCH` and at the old threshold size.
    #[test]
    fn flush_slices_batches_below_threshold_in_order_with_increasing_seqs() {
        use tauri::ipc::InvokeResponseBody;

        for size in [8192usize, 20_000, 6000, 6001] {
            let (tx, rx) = std::sync::mpsc::channel::<InvokeResponseBody>();
            let data = Channel::new(move |body| {
                let _ = tx.send(body);
                Ok(())
            });
            let sinks = Arc::new(Mutex::new(Some(Sinks {
                data,
                exit: Channel::new(|_| Ok(())),
            })));
            let gate = DataGate::new();
            let mut input = Vec::with_capacity(size);
            for i in 0..size {
                input.push((i % 251) as u8);
            }
            let mut batch = input.clone();
            let replay = Mutex::new(ReplayBuf::new());
            flush(&sinks, &mut batch, &replay, &gate, false);
            assert!(batch.is_empty());

            let mut decoded = Vec::new();
            let mut seqs = Vec::new();
            while let Ok(InvokeResponseBody::Json(json)) = rx.try_recv() {
                assert!(
                    json_len(json.trim_matches('"')) < 8192,
                    "size {size}: {json:?}"
                );
                let (seq, bytes) = decode_data_payload(&json);
                seqs.push(seq);
                decoded.extend_from_slice(&bytes);
            }
            assert_eq!(
                decoded, input,
                "size {size}: decoded concatenation must equal input"
            );
            assert_eq!(
                seqs.len(),
                size.div_ceil(MAX_BATCH),
                "size {size}: expected ceil({size}/{MAX_BATCH}) slices"
            );
            assert!(
                seqs.windows(2).all(|w| w[1] > w[0]),
                "size {size}: seqs must strictly increase: {seqs:?}"
            );
            assert!(
                seqs.first().is_some_and(|&s| s >= 1),
                "size {size}: seqs start at >= 1 (process-global counter)"
            );
            let replay = replay.lock().unwrap();
            assert!(
                replay.chunks.iter().all(|(_, _, c)| c.len() <= MAX_BATCH),
                "replay entries must be sliced: {size}"
            );
            assert_eq!(replay.bytes, size);
        }
    }

    /// The gate blocks at the window with no acks and resumes as acks
    /// arrive, including out-of-order acks; unknown/duplicate acks are
    /// no-ops.
    #[test]
    fn data_gate_blocks_at_window_and_resumes_on_out_of_order_acks() {
        let gate = DataGate::new();
        let mut seqs = Vec::new();
        for _ in 0..CREDIT_WINDOW {
            seqs.push(acquire_granted(&gate));
        }
        assert_eq!(seqs.len(), CREDIT_WINDOW);

        let gate2 = Arc::new(gate);
        let gate_thread = Arc::clone(&gate2);
        let blocked = std::thread::spawn(move || gate_thread.acquire());
        std::thread::sleep(Duration::from_millis(200));
        assert!(!blocked.is_finished(), "acquire must block at the window");

        // Unknown and duplicate acks free nothing.
        assert!(!gate2.ack(u64::MAX), "unknown ack is a no-op");
        assert!(!gate2.ack(seqs[0] + 1000), "unissued seq ack is a no-op");
        std::thread::sleep(Duration::from_millis(50));
        assert!(!blocked.is_finished());

        // Ack out of order (the middle seq first): exactly one credit frees.
        assert!(gate2.ack(seqs[CREDIT_WINDOW / 2]));
        match blocked
            .join()
            .expect("blocked acquire should unblock on ack")
        {
            AcquireOutcome::Granted(next) => {
                assert!(next > *seqs.last().unwrap());
            }
            other => panic!("expected Granted after an ack, got {other:?}"),
        }
        assert!(
            !gate2.ack(seqs[CREDIT_WINDOW / 2]),
            "duplicate ack is a no-op"
        );
    }

    #[test]
    fn data_gate_close_wakes_a_blocked_acquire() {
        let gate = Arc::new(DataGate::new());
        let mut held = Vec::new();
        for _ in 0..CREDIT_WINDOW {
            held.push(acquire_granted(&gate));
        }
        let gate2 = Arc::clone(&gate);
        let blocked = std::thread::spawn(move || gate2.acquire());
        std::thread::sleep(Duration::from_millis(100));
        assert!(!blocked.is_finished());
        gate.close();
        assert_eq!(
            blocked
                .join()
                .expect("blocked acquire should return on close"),
            AcquireOutcome::Closed
        );
        assert_eq!(
            gate.acquire(),
            AcquireOutcome::Closed,
            "a closed gate never grants credit"
        );
        // A closed gate never grants credit.
        let _ = gate.ack(held[0]);
        assert_eq!(gate.acquire(), AcquireOutcome::Closed);
    }

    /// Reader disconnect (`begin_drain`) wakes a coalescer blocked on a
    /// full window with `Bypass` — not `Closed` — and bypass seqs never
    /// enter `pending` (acking one is a no-op). Draining is sticky, but
    /// `close` still takes precedence over it.
    #[test]
    fn data_gate_begin_drain_wakes_blocked_acquire_with_bypass() {
        let gate = Arc::new(DataGate::new());
        for _ in 0..CREDIT_WINDOW {
            acquire_granted(&gate);
        }
        let gate2 = Arc::clone(&gate);
        let blocked = std::thread::spawn(move || gate2.acquire());
        std::thread::sleep(Duration::from_millis(100));
        assert!(!blocked.is_finished(), "acquire must block at the window");
        gate.begin_drain();
        match blocked
            .join()
            .expect("blocked acquire should return on drain")
        {
            AcquireOutcome::Bypass(seq) => {
                assert!(
                    !gate.ack(seq),
                    "bypass seqs are never pending, so acking one frees nothing"
                );
            }
            other => panic!("expected Bypass on drain, got {other:?}"),
        }
        assert!(
            matches!(gate.acquire(), AcquireOutcome::Bypass(_)),
            "draining is sticky: later acquires bypass without a credit"
        );
        gate.close();
        assert_eq!(
            gate.acquire(),
            AcquireOutcome::Closed,
            "closed takes precedence over draining"
        );
    }

    /// A live flush blocks at the window and resumes slice-by-slice as
    /// acks arrive.
    #[test]
    fn flush_blocks_at_credit_window_and_resumes_on_ack() {
        use std::sync::mpsc;
        use tauri::ipc::InvokeResponseBody;

        let (tx, rx) = std::sync::mpsc::channel::<InvokeResponseBody>();
        let data = Channel::new(move |body| {
            let _ = tx.send(body);
            Ok(())
        });
        let sinks = Arc::new(Mutex::new(Some(Sinks {
            data,
            exit: Channel::new(|_| Ok(())),
        })));
        let gate = Arc::new(DataGate::new());
        let input = vec![b'y'; 100 * 1024];
        let gate2 = Arc::clone(&gate);
        let sinks2 = Arc::clone(&sinks);
        let flush_thread = std::thread::spawn(move || {
            let mut batch = input.clone();
            flush(
                &sinks2,
                &mut batch,
                &Mutex::new(ReplayBuf::new()),
                &gate2,
                false,
            );
            assert!(batch.is_empty());
        });

        // Exactly CREDIT_WINDOW messages arrive without any ack. Record
        // their seqs (process-global, so never assumed to start at 1).
        let mut first_seqs = Vec::new();
        for _ in 0..CREDIT_WINDOW {
            let InvokeResponseBody::Json(json) = rx
                .recv_timeout(Duration::from_secs(5))
                .expect("a slice should arrive")
            else {
                panic!("expected a Json slice");
            };
            first_seqs.push(decode_data_payload(&json).0);
        }
        assert!(
            matches!(
                rx.recv_timeout(Duration::from_millis(200)),
                Err(mpsc::RecvTimeoutError::Timeout)
            ),
            "flush must block at the credit window"
        );
        // One ack frees exactly one more slice; a second frees the last.
        assert!(gate.ack(first_seqs[0]));
        let InvokeResponseBody::Json(json) = rx
            .recv_timeout(Duration::from_secs(5))
            .expect("acked credit should free the next slice")
        else {
            panic!("expected a Json slice");
        };
        let next_seq = decode_data_payload(&json).0;
        assert!(next_seq > *first_seqs.last().unwrap());
        assert!(gate.ack(first_seqs[1]));
        let InvokeResponseBody::Json(json) = rx
            .recv_timeout(Duration::from_secs(5))
            .expect("second ack should free the last slice")
        else {
            panic!("expected a Json slice");
        };
        assert!(decode_data_payload(&json).0 > next_seq);
        flush_thread.join().expect("flush should finish");
    }

    /// The exit flush bypasses the window: with every credit held, a
    /// bypass flush still sends all its slices immediately.
    #[test]
    fn exit_flush_bypasses_the_credit_window() {
        use tauri::ipc::InvokeResponseBody;

        let (tx, rx) = std::sync::mpsc::channel::<InvokeResponseBody>();
        let data = Channel::new(move |body| {
            let _ = tx.send(body);
            Ok(())
        });
        let sinks = Arc::new(Mutex::new(Some(Sinks {
            data,
            exit: Channel::new(|_| Ok(())),
        })));
        let gate = DataGate::new();
        for _ in 0..CREDIT_WINDOW {
            acquire_granted(&gate);
        }
        let input = vec![b'z'; 20_000];
        let mut batch = input.clone();
        flush(
            &sinks,
            &mut batch,
            &Mutex::new(ReplayBuf::new()),
            &gate,
            true,
        );
        assert!(batch.is_empty(), "bypass flush must not block");

        let mut decoded = Vec::new();
        while let Ok(InvokeResponseBody::Json(json)) = rx.try_recv() {
            assert!(json_len(json.trim_matches('"')) < 8192);
            decoded.extend_from_slice(&decode_data_payload(&json).1);
        }
        assert_eq!(decoded, input);
    }

    /// Reader disconnect with the window full and no acks: `begin_drain`
    /// (set by the reader before it drops `chunk_tx`) must let a live
    /// flush send its remaining slices as `Bypass` and finish, so the
    /// coalescer reaches the `recv()` `Err` branch instead of stalling
    /// forever. The test drives the exact flag the reader sets.
    #[test]
    fn flush_completes_without_acks_when_reader_drains() {
        use std::sync::mpsc;
        use tauri::ipc::InvokeResponseBody;

        let (tx, rx) = std::sync::mpsc::channel::<InvokeResponseBody>();
        let data = Channel::new(move |body| {
            let _ = tx.send(body);
            Ok(())
        });
        let sinks = Arc::new(Mutex::new(Some(Sinks {
            data,
            exit: Channel::new(|_| Ok(())),
        })));
        let gate = Arc::new(DataGate::new());
        let input = vec![b'w'; 100 * 1024];
        let input_for_flush = input.clone();
        let gate2 = Arc::clone(&gate);
        let sinks2 = Arc::clone(&sinks);
        let flush_thread = std::thread::spawn(move || {
            let mut batch = input_for_flush;
            flush(
                &sinks2,
                &mut batch,
                &Mutex::new(ReplayBuf::new()),
                &gate2,
                false,
            );
            assert!(batch.is_empty());
        });

        let mut decoded = Vec::new();
        let mut seqs = Vec::new();
        for _ in 0..CREDIT_WINDOW {
            let InvokeResponseBody::Json(json) = rx
                .recv_timeout(Duration::from_secs(5))
                .expect("a slice should arrive")
            else {
                panic!("expected a Json slice");
            };
            let (seq, bytes) = decode_data_payload(&json);
            seqs.push(seq);
            decoded.extend_from_slice(&bytes);
        }
        assert!(
            matches!(
                rx.recv_timeout(Duration::from_millis(200)),
                Err(mpsc::RecvTimeoutError::Timeout)
            ),
            "flush must be blocked at the credit window with no acks"
        );
        // Reader disconnect: no acks at all.
        gate.begin_drain();
        flush_thread
            .join()
            .expect("flush should finish after drain, with no acks");

        while let Ok(InvokeResponseBody::Json(json)) = rx.try_recv() {
            let (seq, bytes) = decode_data_payload(&json);
            seqs.push(seq);
            decoded.extend_from_slice(&bytes);
        }
        assert_eq!(
            decoded, input,
            "every slice must arrive, in order, after drain"
        );
        assert_eq!(seqs.len(), input.len().div_ceil(MAX_BATCH));
        assert!(
            seqs.windows(2).all(|w| w[1] > w[0]),
            "seqs must strictly increase across Granted → Bypass: {seqs:?}"
        );
    }

    /// Reattach replay of a batch larger than `MAX_BATCH` (recorded as
    /// one oversized entry) is chunked below the threshold, in order,
    /// with monotonic seqs — and it releases credits held by the old
    /// page's unacked slices.
    #[test]
    fn reattach_replays_large_batch_below_threshold_and_releases_stale_credits() {
        use std::sync::mpsc;

        let (tx, _rx) = mpsc::channel::<PtyCmd>();
        let (out_tx, out_rx) = mpsc::channel::<InvokeResponseBody>();
        let terminal = Terminal {
            id: "reattach-large".to_owned(),
            generation: 1,
            pid: 0,
            killer: Mutex::new(Box::new(DummyKillerForReattach)),
            tx,
            sinks: Arc::new(Mutex::new(None)),
            closing: Arc::new(AtomicBool::new(false)),
            replay: Arc::new(Mutex::new(ReplayBuf::new())),
            gate: Arc::new(DataGate::new()),
            cwd: Arc::new(Mutex::new(None)),
            peb_eligible: false,
            #[cfg(not(windows))]
            job: None,
            #[cfg(not(windows))]
            fg_fd: None,
        };

        // Hold the whole window with unacked live seqs, as a dead page
        // would leave behind.
        let mut held = Vec::new();
        for _ in 0..CREDIT_WINDOW {
            held.push(acquire_granted(&terminal.gate));
        }
        let input = vec![b'q'; 20_000];
        terminal.replay.lock().unwrap().push(1, 100, &input);

        let data = Channel::new(move |body| {
            let _ = out_tx.send(body);
            Ok(())
        });
        terminal.reattach(
            Sinks {
                data,
                exit: Channel::new(|_| Ok(())),
            },
            Some(0),
            None,
        );

        let mut decoded = Vec::new();
        let mut seqs = Vec::new();
        while let Ok(InvokeResponseBody::Json(json)) = out_rx.try_recv() {
            assert!(
                json_len(json.trim_matches('"')) < 8192,
                "replay payload too large"
            );
            let (seq, bytes) = decode_data_payload(&json);
            seqs.push(seq);
            decoded.extend_from_slice(&bytes);
        }
        assert_eq!(decoded, input, "replay must preserve order and content");
        assert_eq!(seqs.len(), input.len().div_ceil(MAX_BATCH));
        assert!(seqs.windows(2).all(|w| w[1] > w[0]));
        // Stale acks from the old page are no-ops; the window is free.
        assert!(
            !terminal.gate.ack(held[0]),
            "stale ack after reset is a no-op"
        );
        assert!(
            matches!(terminal.gate.acquire(), AcquireOutcome::Granted(_)),
            "the window is free after reattach"
        );
    }

    #[derive(Debug)]
    struct DummyKillerForReattach;
    impl ChildKiller for DummyKillerForReattach {
        fn kill(&mut self) -> std::io::Result<()> {
            Ok(())
        }
        fn clone_killer(&self) -> Box<dyn ChildKiller + Send + Sync> {
            Box::new(DummyKillerForReattach)
        }
    }

    /// Reattach replays only the chunks captured *after* the renderer's
    /// last capture timestamp, oldest first. Chunks at or before
    /// `since_ms` are already in the restored scrollback — replaying
    /// them would duplicate history.
    #[test]
    fn reattach_replays_only_chunks_after_since_ms() {
        use std::sync::mpsc;

        #[derive(Debug)]
        struct DummyKiller;
        impl ChildKiller for DummyKiller {
            fn kill(&mut self) -> std::io::Result<()> {
                Ok(())
            }
            fn clone_killer(&self) -> Box<dyn ChildKiller + Send + Sync> {
                Box::new(DummyKiller)
            }
        }

        let (tx, _rx) = mpsc::channel::<PtyCmd>();
        let (out_tx, out_rx) = mpsc::channel::<InvokeResponseBody>();
        let terminal = Terminal {
            id: "replay-test".to_owned(),
            generation: 1,
            pid: 0,
            killer: Mutex::new(Box::new(DummyKiller)),
            tx,
            sinks: Arc::new(Mutex::new(None)),
            closing: Arc::new(AtomicBool::new(false)),
            replay: Arc::new(Mutex::new(ReplayBuf::new())),
            gate: Arc::new(DataGate::new()),
            cwd: Arc::new(Mutex::new(None)),
            peb_eligible: false,
            #[cfg(not(windows))]
            job: None,
            #[cfg(not(windows))]
            fg_fd: None,
        };

        // Three batches at t=100, 200, 300; the renderer's last capture
        // was at t=200, so only t=300 belongs to the gap.
        terminal.replay.lock().unwrap().push(1, 100, b"old-1\n");
        terminal.replay.lock().unwrap().push(2, 200, b"old-2\n");
        terminal.replay.lock().unwrap().push(3, 300, b"new-1\n");

        let data = Channel::new(move |body| {
            let _ = out_tx.send(body);
            Ok(())
        });
        terminal.reattach(
            Sinks {
                data,
                exit: Channel::new(|_| Ok(())),
            },
            Some(200),
            None,
        );

        let mut got: Vec<String> = Vec::new();
        while let Ok(InvokeResponseBody::Json(json)) = out_rx.try_recv() {
            let (_, bytes) = decode_data_payload(&json);
            got.push(String::from_utf8_lossy(&bytes).into_owned());
        }
        assert_eq!(got, vec!["new-1\n".to_owned()]);
        // The swap still happened: later live output goes to the new sinks.
        assert!(terminal.sinks.lock().unwrap().is_some());
    }

    /// A slice sent before the capture timestamp but not yet acked
    /// (still queued in xterm) must replay, even though its timestamp
    /// is ≤ `since_ms`.
    #[test]
    fn reattach_prefers_seq_watermark_over_wall_clock() {
        use std::sync::mpsc;

        let (tx, _rx) = mpsc::channel::<PtyCmd>();
        let (out_tx, out_rx) = mpsc::channel::<InvokeResponseBody>();
        let terminal = Terminal {
            id: "seq-watermark".to_owned(),
            generation: 1,
            pid: 0,
            killer: Mutex::new(Box::new(CwdTestKiller)),
            tx,
            sinks: Arc::new(Mutex::new(None)),
            closing: Arc::new(AtomicBool::new(false)),
            replay: Arc::new(Mutex::new(ReplayBuf::new())),
            gate: Arc::new(DataGate::new()),
            cwd: Arc::new(Mutex::new(None)),
            peb_eligible: false,
            #[cfg(not(windows))]
            job: None,
            #[cfg(not(windows))]
            fg_fd: None,
        };
        // seq 3 was sent at t=250, before the t=300 capture, but was not
        // acked at capture time, so the watermark is seq 2.
        terminal.replay.lock().unwrap().push(1, 100, b"acked-1\n");
        terminal.replay.lock().unwrap().push(2, 200, b"acked-2\n");
        terminal.replay.lock().unwrap().push(3, 250, b"unacked\n");

        let data = Channel::new(move |body| {
            let _ = out_tx.send(body);
            Ok(())
        });
        terminal.reattach(
            Sinks {
                data,
                exit: Channel::new(|_| Ok(())),
            },
            Some(300),
            Some(2),
        );

        let mut got: Vec<String> = Vec::new();
        while let Ok(InvokeResponseBody::Json(json)) = out_rx.try_recv() {
            let (_, bytes) = decode_data_payload(&json);
            got.push(String::from_utf8_lossy(&bytes).into_owned());
        }
        assert_eq!(got, vec!["unacked\n".to_owned()]);
    }

    /// Fast exit before `install`: the waiter's `remove` on a `Starting`
    /// slot flags the exit instead of no-op'ing, so `install` tears the
    /// terminal down instead of publishing a dead `Ready` slot.
    #[test]
    fn install_tears_down_a_terminal_that_exited_before_install() {
        let manager = Manager::new();
        let generation = manager.next_generation();
        let terminal = cwd_test_terminal("fast-exit", generation, 111);
        let holder: SinksHolder = Arc::new(Mutex::new(None));
        assert!(matches!(
            manager.reserve("fast-exit", generation, holder),
            Reserve::Reserved
        ));
        assert!(manager.remove("fast-exit", generation).is_none());
        assert!(
            manager
                .install("fast-exit", generation, Arc::clone(&terminal))
                .is_some(),
            "exited-before-install must hand the terminal back for teardown"
        );
        assert!(manager.ready("fast-exit").is_none());
        // The id is free again: a later create spawns instead of
        // reattaching to the dead terminal.
        let holder: SinksHolder = Arc::new(Mutex::new(None));
        assert!(matches!(
            manager.reserve("fast-exit", manager.next_generation(), holder),
            Reserve::Reserved
        ));
    }

    /// `live_cwds` returns every Ready terminal's cwd and skips Starting
    /// slots; the snapshot is taken before any cwd I/O.
    #[test]
    fn live_cwds_reports_ready_terminals_only() {
        let manager = Manager::new();
        let gen_a = manager.next_generation();
        let a = cwd_test_terminal("cwd-a", gen_a, 201);
        *a.cwd.lock().unwrap() = Some("/home/a".to_owned());
        let gen_b = manager.next_generation();
        let b = cwd_test_terminal("cwd-b", gen_b, 202);
        *b.cwd.lock().unwrap() = Some("/home/b".to_owned());
        let holder: SinksHolder = Arc::new(Mutex::new(None));
        assert!(matches!(
            manager.reserve("cwd-a", gen_a, Arc::clone(&holder)),
            Reserve::Reserved
        ));
        assert!(manager.install("cwd-a", gen_a, a).is_none());
        assert!(matches!(
            manager.reserve("cwd-b", gen_b, Arc::clone(&holder)),
            Reserve::Reserved
        ));
        assert!(manager.install("cwd-b", gen_b, b).is_none());
        let mut cwds = manager.live_cwds();
        cwds.sort();
        assert_eq!(
            cwds,
            vec![
                ("cwd-a".to_owned(), Some("/home/a".to_owned())),
                ("cwd-b".to_owned(), Some("/home/b".to_owned())),
            ]
        );
    }

    /// The replay buffer must never grow past `REPLAY_MAX_BYTES`: the
    /// oldest chunks are dropped first (the renderer's scrollback
    /// covers older content anyway).
    #[test]
    fn replay_buf_stays_within_its_byte_cap() {
        let mut buf = ReplayBuf::new();
        let chunk = vec![b'x'; REPLAY_MAX_BYTES / 2];
        buf.push(1, 1, &chunk);
        buf.push(2, 2, &chunk);
        assert_eq!(buf.bytes, REPLAY_MAX_BYTES);
        buf.push(3, 3, &chunk); // evicts the seq=1 chunk
        assert_eq!(buf.bytes, REPLAY_MAX_BYTES);
        let ts: Vec<u64> = buf.chunks.iter().map(|(_, t, _)| *t).collect();
        assert_eq!(ts, vec![2, 3]);
    }

    /// Change-only decision: first `Some` emits, duplicates and `None`
    /// never do, and a `None` (transient read failure) never clears the
    /// last emitted value — the next real change still emits.
    #[test]
    fn cwd_change_to_emit_is_change_only_and_unknown_never_clears() {
        let mut last: Option<String> = None;
        assert_eq!(cwd_change_to_emit(&mut last, None), None);
        assert_eq!(
            cwd_change_to_emit(&mut last, Some("/a".to_owned())),
            Some("/a".to_owned())
        );
        assert_eq!(cwd_change_to_emit(&mut last, Some("/a".to_owned())), None);
        assert_eq!(cwd_change_to_emit(&mut last, None), None);
        assert_eq!(last.as_deref(), Some("/a"));
        assert_eq!(
            cwd_change_to_emit(&mut last, Some("/b".to_owned())),
            Some("/b".to_owned())
        );
        assert_eq!(cwd_change_to_emit(&mut last, None), None);
        assert_eq!(cwd_change_to_emit(&mut last, Some("/b".to_owned())), None);
    }

    /// Metadata snapshot: pid 0 never snapshots; no foreground still
    /// yields a PID-only snapshot (Windows); a foreground fills the
    /// busy/name fields.
    #[test]
    fn metadata_snapshot_requires_a_pid() {
        assert_eq!(metadata_snapshot(0, None), None);
        assert_eq!(
            metadata_snapshot(42, None),
            Some(MetadataSnapshot {
                pid: 42,
                busy: None,
                foreground_pid: None,
                foreground_name: None,
            })
        );
        let fg = super::super::foreground::Foreground {
            pid: 99,
            busy: true,
            name: Some("cargo".to_owned()),
        };
        assert_eq!(
            metadata_snapshot(42, Some(&fg)),
            Some(MetadataSnapshot {
                pid: 42,
                busy: Some(true),
                foreground_pid: Some(99),
                foreground_name: Some("cargo".to_owned()),
            })
        );
    }

    /// Change-only decision: first snapshot emits, duplicates and
    /// `None` (unknown pid) never do, and a transient `None` never
    /// clears the last emitted snapshot.
    #[test]
    fn metadata_change_to_emit_is_change_only_and_unknown_never_clears() {
        let idle = MetadataSnapshot {
            pid: 42,
            busy: Some(false),
            foreground_pid: Some(42),
            foreground_name: None,
        };
        let busy = MetadataSnapshot {
            foreground_name: Some("cargo".to_owned()),
            ..idle.clone()
        };
        let mut last: Option<MetadataSnapshot> = None;
        assert_eq!(metadata_change_to_emit(&mut last, None), None);
        assert_eq!(
            metadata_change_to_emit(&mut last, Some(idle.clone())),
            Some(idle.clone())
        );
        assert_eq!(metadata_change_to_emit(&mut last, Some(idle.clone())), None);
        assert_eq!(metadata_change_to_emit(&mut last, None), None);
        assert_eq!(last.as_ref(), Some(&idle));
        assert_eq!(
            metadata_change_to_emit(&mut last, Some(busy.clone())),
            Some(busy)
        );
        assert_eq!(metadata_change_to_emit(&mut last, None), None);
    }

    /// The watcher emits metadata changes independently of cwd: a
    /// metadata change with a stable cwd still emits, and a cwd
    /// change with stable metadata emits only the cwd.
    #[test]
    fn terminal_watcher_emits_metadata_changes_independently_of_cwd() {
        let manager = Manager::new();
        let generation = manager.next_generation();
        let terminal = cwd_test_terminal("meta-watch", generation, 4242);
        install_cwd_test_terminal(&manager, terminal.clone());

        let idle = MetadataSnapshot {
            pid: 4242,
            busy: Some(false),
            foreground_pid: Some(4242),
            foreground_name: None,
        };
        let busy = MetadataSnapshot {
            pid: 4242,
            busy: Some(true),
            foreground_pid: Some(99),
            foreground_name: Some("cargo".to_owned()),
        };
        let meta_script: VecDeque<Option<MetadataSnapshot>> =
            VecDeque::from([Some(idle.clone()), Some(idle.clone()), Some(busy.clone())]);
        let meta_script = Arc::new(Mutex::new(meta_script));
        let cwd_emits: Arc<Mutex<Vec<String>>> = Arc::new(Mutex::new(Vec::new()));
        let meta_emits: Arc<Mutex<Vec<MetadataSnapshot>>> = Arc::new(Mutex::new(Vec::new()));
        let poll_meta = Arc::clone(&meta_script);
        let poll_cwd_emits = Arc::clone(&cwd_emits);
        let poll_meta_emits = Arc::clone(&meta_emits);
        let poll_busy = busy.clone();
        let thread_manager = manager.clone();
        let handle = std::thread::spawn(move || {
            run_terminal_watcher(
                terminal,
                thread_manager,
                Duration::from_millis(20),
                || Some("/stable".to_owned()),
                move || {
                    poll_meta
                        .lock()
                        .unwrap()
                        .pop_front()
                        .unwrap_or(Some(poll_busy.clone()))
                },
                move |cwd| poll_cwd_emits.lock().unwrap().push(cwd),
                move |metadata| poll_meta_emits.lock().unwrap().push(metadata),
            );
        });

        let deadline = Instant::now() + Duration::from_secs(5);
        while meta_emits.lock().unwrap().as_slice() != [idle.clone(), busy.clone()] {
            assert!(
                Instant::now() < deadline,
                "watcher emitted {:?}",
                meta_emits.lock().unwrap()
            );
            std::thread::sleep(Duration::from_millis(10));
        }
        assert!(manager.remove("meta-watch", generation).is_some());
        let deadline = Instant::now() + Duration::from_secs(2);
        while !handle.is_finished() {
            assert!(
                Instant::now() < deadline,
                "watcher did not stop after removal"
            );
            std::thread::sleep(Duration::from_millis(10));
        }
        std::thread::sleep(Duration::from_millis(60));
        assert_eq!(*meta_emits.lock().unwrap(), vec![idle, busy]);
        // Stable cwd emitted once, at the first poll.
        assert_eq!(*cwd_emits.lock().unwrap(), vec!["/stable".to_owned()]);
    }

    #[derive(Debug)]
    struct CwdTestKiller;
    impl ChildKiller for CwdTestKiller {
        fn kill(&mut self) -> std::io::Result<()> {
            Ok(())
        }
        fn clone_killer(&self) -> Box<dyn ChildKiller + Send + Sync> {
            Box::new(CwdTestKiller)
        }
    }

    fn cwd_test_terminal(id: &str, generation: u64, pid: u32) -> Arc<Terminal> {
        let (tx, _rx) = std::sync::mpsc::channel::<PtyCmd>();
        Arc::new(Terminal {
            id: id.to_owned(),
            generation,
            pid,
            killer: Mutex::new(Box::new(CwdTestKiller)),
            tx,
            sinks: Arc::new(Mutex::new(None)),
            closing: Arc::new(AtomicBool::new(false)),
            replay: Arc::new(Mutex::new(ReplayBuf::new())),
            gate: Arc::new(DataGate::new()),
            cwd: Arc::new(Mutex::new(None)),
            peb_eligible: false,
            #[cfg(not(windows))]
            job: None,
            #[cfg(not(windows))]
            fg_fd: None,
        })
    }

    fn install_cwd_test_terminal(manager: &Manager, terminal: Arc<Terminal>) -> (String, u64) {
        let id = terminal.id.clone();
        let generation = terminal.generation;
        let holder: SinksHolder = Arc::new(Mutex::new(None));
        assert!(matches!(
            manager.reserve(&id, generation, holder),
            Reserve::Reserved
        ));
        assert!(manager
            .install(&id, generation, Arc::clone(&terminal))
            .is_none());
        (id, generation)
    }

    /// The watcher emits the first cwd and each change exactly once
    /// (coalescing duplicates), then stops when the manager no longer
    /// holds this generation — a recreated id is never emitted for.
    #[test]
    fn cwd_watcher_emits_only_changes_then_stops_on_manager_removal() {
        let manager = Manager::new();
        let generation = manager.next_generation();
        let terminal = cwd_test_terminal("cwd-watch", generation, 4242);
        let (id, generation) = install_cwd_test_terminal(&manager, terminal.clone());

        let script: VecDeque<Option<String>> = VecDeque::from([
            Some("/a".to_owned()),
            Some("/a".to_owned()),
            Some("/b".to_owned()),
        ]);
        let script = Arc::new(Mutex::new(script));
        let emits: Arc<Mutex<Vec<String>>> = Arc::new(Mutex::new(Vec::new()));
        let poll_script = Arc::clone(&script);
        let poll_emits = Arc::clone(&emits);
        let thread_manager = manager.clone();
        let handle = std::thread::spawn(move || {
            run_terminal_watcher(
                terminal,
                thread_manager,
                Duration::from_millis(20),
                move || {
                    poll_script
                        .lock()
                        .unwrap()
                        .pop_front()
                        .unwrap_or(Some("/b".to_owned()))
                },
                || None,
                move |cwd| poll_emits.lock().unwrap().push(cwd),
                |_| {},
            );
        });

        let deadline = Instant::now() + Duration::from_secs(5);
        while emits.lock().unwrap().as_slice() != ["/a", "/b"] {
            assert!(
                Instant::now() < deadline,
                "watcher emitted {:?}",
                emits.lock().unwrap()
            );
            std::thread::sleep(Duration::from_millis(10));
        }
        // Removing the generation must end the watcher without another emit.
        assert!(manager.remove(&id, generation).is_some());
        let deadline = Instant::now() + Duration::from_secs(2);
        while !handle.is_finished() {
            assert!(
                Instant::now() < deadline,
                "watcher did not stop after removal"
            );
            std::thread::sleep(Duration::from_millis(10));
        }
        std::thread::sleep(Duration::from_millis(60));
        assert_eq!(
            *emits.lock().unwrap(),
            vec!["/a".to_owned(), "/b".to_owned()]
        );
    }

    /// `Terminal::close` sets `closing`, which ends the watcher before
    /// it can poll or emit again.
    #[test]
    fn cwd_watcher_stops_when_terminal_closes() {
        let manager = Manager::new();
        let generation = manager.next_generation();
        let terminal = cwd_test_terminal("cwd-close", generation, 5150);
        install_cwd_test_terminal(&manager, terminal.clone());
        let emits: Arc<Mutex<Vec<String>>> = Arc::new(Mutex::new(Vec::new()));
        let poll_emits = Arc::clone(&emits);
        let thread_terminal = Arc::clone(&terminal);
        let handle = std::thread::spawn(move || {
            run_terminal_watcher(
                thread_terminal,
                manager,
                Duration::from_millis(20),
                || Some("/x".to_owned()),
                || None,
                move |cwd| poll_emits.lock().unwrap().push(cwd),
                |_| {},
            );
        });
        let deadline = Instant::now() + Duration::from_secs(5);
        while emits.lock().unwrap().as_slice() != ["/x"] {
            assert!(Instant::now() < deadline, "watcher never emitted");
            std::thread::sleep(Duration::from_millis(10));
        }
        terminal.close();
        let deadline = Instant::now() + Duration::from_secs(2);
        while !handle.is_finished() {
            assert!(Instant::now() < deadline, "watcher did not stop on close");
            std::thread::sleep(Duration::from_millis(10));
        }
        assert_eq!(*emits.lock().unwrap(), vec!["/x".to_owned()]);
    }

    /// A close landing while `poll()` runs must not still emit: the
    /// watcher re-checks `closing` / `is_current` after the poll and
    /// before the emit. The poll closure simulates the close by
    /// setting `closing` on its own handle to the terminal.
    #[test]
    fn cwd_watcher_does_not_emit_when_close_lands_during_poll() {
        let manager = Manager::new();
        let generation = manager.next_generation();
        let terminal = cwd_test_terminal("cwd-mid-poll-close", generation, 6161);
        install_cwd_test_terminal(&manager, terminal.clone());
        let emits: Arc<Mutex<Vec<String>>> = Arc::new(Mutex::new(Vec::new()));
        let poll_emits = Arc::clone(&emits);
        let poll_terminal = Arc::clone(&terminal);
        let thread_terminal = Arc::clone(&terminal);
        let handle = std::thread::spawn(move || {
            run_terminal_watcher(
                thread_terminal,
                manager,
                Duration::from_millis(20),
                move || {
                    // Close lands mid-poll, before the emit re-check.
                    poll_terminal.closing.store(true, Ordering::SeqCst);
                    Some("/x".to_owned())
                },
                || None,
                move |cwd| poll_emits.lock().unwrap().push(cwd),
                |_| {},
            );
        });
        let deadline = Instant::now() + Duration::from_secs(2);
        while !handle.is_finished() {
            assert!(Instant::now() < deadline, "watcher did not stop");
            std::thread::sleep(Duration::from_millis(10));
        }
        assert!(
            emits.lock().unwrap().is_empty(),
            "closed terminal must not emit"
        );
    }

    #[test]
    fn osc7_bel_terminated_sequence_yields_the_path() {
        let mut s = Osc7Scanner::new();
        let chunk = b"hello\x1b]7;file:///C:/Users/test\x07world";
        assert_eq!(s.scan(chunk), vec!["C:/Users/test".to_owned()]);
        assert!(s.scan(b"nothing here").is_empty());
    }

    #[test]
    fn osc7_st_terminated_sequence_yields_the_path() {
        let mut s = Osc7Scanner::new();
        let chunk = b"\x1b]7;file:///D:/work\x1b\\rest";
        assert_eq!(s.scan(chunk), vec!["D:/work".to_owned()]);
    }

    /// The sequence split across chunk boundaries at every possible
    /// point — ConPTY delivers arbitrary chunks, including inside
    /// `\x1b`.
    #[test]
    fn osc7_split_across_chunks_is_still_parsed() {
        let full = b"\x1b]7;file:///C:/dir%20with%20space\x07";
        for split in 1..full.len() {
            let mut s = Osc7Scanner::new();
            let mut found: Vec<String> = Vec::new();
            found.extend(s.scan(&full[..split]));
            found.extend(s.scan(&full[split..]));
            assert_eq!(
                found,
                vec!["C:/dir with space".to_owned()],
                "split at {split}"
            );
        }
    }

    #[test]
    fn osc7_rejects_remote_hosts() {
        let mut s = Osc7Scanner::new();
        // Non-empty host: remote — no local mapping.
        assert!(s.scan(b"\x1b]7;file://wslbox/home/u\x07").is_empty());
    }

    // Drive root.
    #[test]
    fn osc7_normalises_cmd_backslash_paths() {
        let mut s = Osc7Scanner::new();
        assert_eq!(
            s.scan(b"\x1b]7;file:///C:\\Users\\test\x07"),
            vec!["C:/Users/test".to_owned()]
        );
        assert_eq!(s.scan(b"\x1b]7;file:///D:\\\x07"), vec!["D:/".to_owned()]);
        // UNC stays rejected.
        assert!(s.scan(b"\x1b]7;file:///\\\\server\\share\x07").is_empty());
    }

    /// The WSL bash hook reports Linux paths; the leading `/`
    /// (consumed as the authority separator) is restored.
    #[test]
    fn osc7_accepts_unix_paths() {
        let mut s = Osc7Scanner::new();
        assert_eq!(
            s.scan(b"\x1b]7;file:///home/user/project\x07"),
            vec!["/home/user/project".to_owned()]
        );
        assert_eq!(
            s.scan(b"\x1b]7;file:///usr/bin\x07"),
            vec!["/usr/bin".to_owned()]
        );
        // A path with a space (the hook emits it raw).
        assert_eq!(
            s.scan(b"\x1b]7;file:///home/my dir\x07"),
            vec!["/home/my dir".to_owned()]
        );
    }

    /// Fast path: an `ESC`-free chunk while idle is skipped, but the
    /// same guard must not drop an `ESC`-free chunk that continues a
    /// mid-sequence payload — the state check is what keeps split
    /// sequences intact.
    #[test]
    fn osc7_fast_path_skips_plain_text_but_not_mid_payload_chunks() {
        let mut s = Osc7Scanner::new();
        assert!(s.scan(b"plain output, no escapes at all").is_empty());
        assert_eq!(
            s.scan(b"\x1b]7;file:///C:/"),
            Vec::<String>::new(),
            "sequence not complete yet"
        );
        assert_eq!(s.scan(b"Users/test\x07"), vec!["C:/Users/test".to_owned()]);
    }

    #[test]
    fn osc7_ignores_other_osc_sequences_and_stray_escapes() {
        let mut s = Osc7Scanner::new();
        // A title OSC between prompt renders must not disturb the scanner.
        assert!(s.scan(b"\x1b]0;some title\x07more text").is_empty());
        assert_eq!(
            s.scan(b"\x1b]0;t\x07\x1b]7;file:///E:/x\x07"),
            vec!["E:/x".to_owned()]
        );
        // ESC in the middle of a payload aborts it without a false positive.
        assert!(s.scan(b"\x1b]7;file:///C:/trunc\x1bX").is_empty());
    }

    /// Spawns `executable args...` under ConPTY, collects output for
    /// `settle`, then tears down (kill child, drop master) and returns
    /// the raw bytes. Also writes them to `out_name` under the temp
    /// dir for inspection.
    #[cfg(windows)]
    fn capture_pty_output(
        executable: &str,
        args: &[String],
        settle: Duration,
        out_name: &str,
    ) -> Vec<u8> {
        let pair = native_pty_system().openpty(size()).expect("openpty");
        let mut cmd = CommandBuilder::new(executable);
        cmd.args(args);
        let child = pair.slave.spawn_command(cmd).expect("spawn");
        drop(pair.slave);
        let mut reader = pair.master.try_clone_reader().expect("reader");
        let (tx, rx) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            let mut buf = [0u8; 4096];
            let mut all: Vec<u8> = Vec::new();
            loop {
                match reader.read(&mut buf) {
                    Ok(0) => break,
                    Ok(n) => all.extend_from_slice(&buf[..n]),
                    Err(e) if e.kind() == ErrorKind::Interrupted => continue,
                    Err(_) => break,
                }
            }
            let _ = tx.send(all);
        });
        std::thread::sleep(settle);
        let mut killer = child.clone_killer();
        let _ = killer.kill();
        drop(pair.master);
        let out = rx
            .recv_timeout(Duration::from_secs(10))
            .expect("reader finished");
        std::fs::write(std::env::temp_dir().join(out_name), &out).ok();
        out
    }

    #[test]
    #[cfg(windows)]
    #[ignore = "live shell verification (machine-dependent); run with --ignored"]
    fn f16_live_cmd_emits_osc7() {
        let shell = shells::get(Some("cmd"), &[], &[]).expect("cmd available");
        let hooked = shells::with_cwd_hook(&shell, None);
        // `/D` disables registry AutoRun (Clink), isolating the hook
        // mechanism. The app itself does not pass /D.
        let mut args = hooked.args.clone();
        args.insert(0, "/D".to_owned());
        let out = capture_pty_output(
            &hooked.executable,
            &args,
            Duration::from_secs(5),
            "f16_cmd_out.bin",
        );
        let mut scanner = Osc7Scanner::new();
        let paths = scanner.scan(&out);
        assert!(
            !paths.is_empty(),
            "cmd emitted no parseable OSC 7; raw output in temp dir"
        );
    }

    #[test]
    #[cfg(windows)]
    #[ignore = "live shell verification (machine-dependent); run with --ignored"]
    fn f16_live_wsl_emits_osc7() {
        let shell = shells::get(Some("wsl"), &[], &[]).expect("wsl available");
        let hooked = shells::with_cwd_hook(&shell, None);
        let out = capture_pty_output(
            &hooked.executable,
            &hooked.args,
            Duration::from_secs(20),
            "f16_wsl_out.bin",
        );
        let mut scanner = Osc7Scanner::new();
        let paths = scanner.scan(&out);
        assert!(
            !paths.is_empty(),
            "wsl emitted no parseable OSC 7; raw output in temp dir"
        );
    }

    /// A split off a WSL terminal inherits its Linux cwd — the hook's
    /// `cd -- '<path>'` prefix must land the new shell there and
    /// report it.
    #[test]
    #[cfg(windows)]
    #[ignore = "live shell verification (machine-dependent); run with --ignored"]
    fn f16_live_wsl_inherits_cwd() {
        let shell = shells::get(Some("wsl"), &[], &[]).expect("wsl available");
        let hooked = shells::with_cwd_hook(&shell, Some("/tmp"));
        let out = capture_pty_output(
            &hooked.executable,
            &hooked.args,
            Duration::from_secs(15),
            "f16_wsl_inherit_out.bin",
        );
        let mut scanner = Osc7Scanner::new();
        let paths = scanner.scan(&out);
        assert!(
            paths.contains(&"/tmp".to_owned()),
            "wsl did not inherit /tmp; parsed {paths:?}; raw output in temp dir"
        );
    }

    /// Both Channels are called from the coalescer thread in order (data
    /// before exit), so one ordered event stream pins the observable
    /// order.
    #[cfg(not(windows))]
    enum TestEvent {
        /// `(seq, bytes)` — the harness acks `seq` in `pump`, standing in
        /// for the renderer's parse callback; without acks a flood would
        /// fill the credit window and stall.
        Data(u64, Vec<u8>),
        Exit(Option<i32>),
    }

    #[cfg(not(windows))]
    struct PtyHarness {
        terminal: Arc<Terminal>,
        job: Option<Job>,
        rx: mpsc::Receiver<TestEvent>,
        output: Vec<u8>,
        before_exit: Option<Vec<u8>>,
        /// Snapshot of `output` taken when the exit event was received.
        exit_code: Option<i32>,
        exited: bool,
        closed: bool,
    }

    #[cfg(not(windows))]
    impl PtyHarness {
        fn launch(script: &str, with_job: bool) -> Self {
            let shell = ShellDef {
                id: "bash-test".to_owned(),
                name: "Bash".to_owned(),
                executable: "bash".to_owned(),
                args: vec!["-c".to_owned(), script.to_owned()],
                cwd: String::new(),
                env: Default::default(),
                icon: "bash".to_owned(),
            };
            Self::launch_shell(&shell, None, with_job)
        }

        /// Launch an arbitrary shell definition / explicit cwd through the
        /// real `spawn` path.
        fn launch_shell(shell: &ShellDef, cwd: Option<&str>, with_job: bool) -> Self {
            let job = if with_job {
                Some(Job::create().expect("Job::create"))
            } else {
                None
            };
            let manager = Manager::new();
            let generation = manager.next_generation();
            let (tx, rx) = mpsc::channel::<TestEvent>();
            let data_tx = tx.clone();
            let data = Channel::new(move |body| {
                if let InvokeResponseBody::Json(json) = body {
                    let payload = json.trim_matches('"');
                    if let Some((seq, encoded)) = payload.split_once(':') {
                        if let (Ok(seq), Ok(bytes)) =
                            (seq.parse::<u64>(), BASE64_STANDARD.decode(encoded))
                        {
                            let _ = data_tx.send(TestEvent::Data(seq, bytes));
                        }
                    }
                }
                Ok(())
            });
            let exit = Channel::new(move |body| {
                let code = match &body {
                    InvokeResponseBody::Json(json) => {
                        serde_json::from_str::<serde_json::Value>(json)
                            .ok()
                            .and_then(|v| v.get("exitCode").and_then(|c| c.as_i64()))
                            .and_then(|c| i32::try_from(c).ok())
                    }
                    InvokeResponseBody::Raw(_) => None,
                };
                let _ = tx.send(TestEvent::Exit(code));
                Ok(())
            });
            let holder: SinksHolder = Arc::new(Mutex::new(Some(Sinks { data, exit })));
            let terminal = spawn(
                format!("unix-lifecycle-{}-{}", std::process::id(), now_ms()),
                generation,
                shell,
                cwd,
                holder,
                size(),
                manager,
                job.as_ref(),
                std::env::temp_dir().as_path(),
            )
            .expect("spawn bash under test");
            Self {
                terminal,
                job,
                rx,
                output: Vec::new(),
                before_exit: None,
                exit_code: None,
                exited: false,
                closed: false,
            }
        }

        fn pump(&mut self, timeout: Duration) {
            if let Ok(event) = self.rx.recv_timeout(timeout) {
                match event {
                    TestEvent::Data(seq, bytes) => {
                        // Stand in for the renderer's write-parse callback: acking here
                        // keeps the credit window open on floods.
                        self.terminal.ack_data(seq);
                        self.output.extend_from_slice(&bytes);
                    }
                    TestEvent::Exit(code) => {
                        self.exited = true;
                        self.exit_code = code;
                        self.before_exit = Some(self.output.clone());
                    }
                }
            }
        }

        fn wait_until(&mut self, timeout: Duration, mut cond: impl FnMut(&Self) -> bool) -> bool {
            let deadline = Instant::now() + timeout;
            loop {
                if cond(self) {
                    return true;
                }
                let now = Instant::now();
                if now >= deadline {
                    return false;
                }
                let step = (deadline - now).min(Duration::from_millis(20));
                self.pump(step);
            }
        }

        fn wait_output(&mut self, needle: &str, timeout: Duration) -> bool {
            self.wait_until(timeout, |h| {
                String::from_utf8_lossy(&h.output).contains(needle)
            })
        }

        fn wait_exit(&mut self, timeout: Duration) -> bool {
            self.wait_until(timeout, |h| h.exited)
        }

        fn close(&mut self) {
            if !self.closed {
                self.closed = true;
                self.terminal.close();
            }
        }
    }

    #[cfg(not(windows))]
    impl Drop for PtyHarness {
        fn drop(&mut self) {
            if !self.closed {
                self.terminal.close();
            }
            if let Some(job) = &self.job {
                job.kill_all();
            }
        }
    }

    /// State field of `/proc/<pid>/stat`, parsed after the last `)` so
    /// a comm containing spaces or parentheses cannot shift the fields.
    #[cfg(not(windows))]
    fn proc_stat_fields(pid: u32) -> Option<(char, u32)> {
        let raw = std::fs::read_to_string(format!("/proc/{pid}/stat")).ok()?;
        let close = raw.rfind(')')?;
        let mut fields = raw[close + 1..].split_whitespace();
        let state = fields.next()?.chars().next()?;
        let _ppid = fields.next()?;
        let _pgrp = fields.next()?;
        let session: u32 = fields.next()?.parse().ok()?;
        Some((state, session))
    }

    #[cfg(not(windows))]
    fn pid_alive(pid: u32) -> bool {
        matches!(proc_stat_fields(pid), Some((state, _)) if state != 'Z' && state != 'X')
    }

    #[cfg(not(windows))]
    fn live_session_members(sid: u32) -> Vec<u32> {
        let Ok(entries) = std::fs::read_dir("/proc") else {
            return Vec::new();
        };
        let mut pids = Vec::new();
        for entry in entries.flatten() {
            let Some(pid) = entry
                .file_name()
                .to_str()
                .and_then(|s| s.parse::<u32>().ok())
            else {
                continue;
            };
            if matches!(proc_stat_fields(pid), Some((state, s)) if s == sid && state != 'Z' && state != 'X')
            {
                pids.push(pid);
            }
        }
        pids
    }

    #[cfg(not(windows))]
    fn wait_until(mut cond: impl FnMut() -> bool, timeout: Duration) -> bool {
        let deadline = Instant::now() + timeout;
        loop {
            if cond() {
                return true;
            }
            if Instant::now() >= deadline {
                return false;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
    }

    /// `BG_PID=<digits>` with a following non-digit: waits out a split
    /// across reader chunks before accepting the number.
    #[cfg(not(windows))]
    fn parse_bg_pid(text: &str) -> Option<u32> {
        let start = text.find("BG_PID=")? + "BG_PID=".len();
        let rest = &text[start..];
        let end = rest.find(|c: char| !c.is_ascii_digit())?;
        if end == 0 {
            return None;
        }
        rest[..end].parse().ok()
    }

    #[cfg(not(windows))]
    fn read_pid_file(path: &std::path::Path) -> Option<u32> {
        std::fs::read_to_string(path).ok()?.trim().parse().ok()
    }

    #[cfg(not(windows))]
    struct KillOnDrop(Option<u32>);

    #[cfg(not(windows))]
    impl Drop for KillOnDrop {
        fn drop(&mut self) {
            if let Some(pid) = self.0 {
                // SAFETY: plain signal to a pid this test spawned; a failure
                // (already dead) is deliberately ignored.
                let _ = unsafe { libc::kill(pid as libc::pid_t, libc::SIGKILL) };
            }
        }
    }

    /// (a) A background job holds the slave, so the master never reaches
    /// EIO. The waiter still reports the shell's exit and the owner
    /// wakes the reader; the exit event must arrive promptly, after
    /// the shell's last output, without killing the survivor.
    /// `kill_all` then sweeps the session and no live member remains.
    #[cfg(not(windows))]
    #[test]
    fn exit_event_arrives_while_background_job_holds_the_tty_then_kill_all_reaps_it() {
        // `set -m`: job control puts the background job in its own process
        // group, as an interactive shell would. (Without it, Linux sends
        // the session leader's exit SIGHUP to the foreground group and
        // the job is killed by the kernel before our reader is involved.)
        let mut h = PtyHarness::launch("set -m; sleep 60 & echo BG_PID=$!; exit", true);
        assert!(
            h.wait_exit(Duration::from_secs(10)),
            "exit event never arrived while `sleep` held the slave; output: {:?}",
            String::from_utf8_lossy(&h.output)
        );
        assert_eq!(
            h.exit_code,
            Some(0),
            "natural exit with a survivor should report exit code 0"
        );
        let before = h.before_exit.clone().expect("exit recorded a snapshot");
        let before = String::from_utf8_lossy(&before);
        let bg = parse_bg_pid(&before)
            .unwrap_or_else(|| panic!("BG_PID was not printed before the exit event: {before:?}"));
        let sid = h.terminal.pid;
        assert_eq!(
            proc_stat_fields(bg).map(|(_, s)| s),
            Some(sid),
            "background job should be in the shell's session"
        );
        assert!(
            pid_alive(bg),
            "background job was killed when the shell exited"
        );

        h.job.as_ref().expect("job").kill_all();
        assert!(
            wait_until(|| !pid_alive(bg), Duration::from_secs(5)),
            "kill_all left background job {bg} alive"
        );
        assert!(
            wait_until(
                || live_session_members(sid).is_empty(),
                Duration::from_secs(5)
            ),
            "session {sid} still has live members: {:?}",
            live_session_members(sid)
        );
    }

    /// Ordinary natural exit (no survivor holding the slave): the reader
    /// hits master EOF/EIO, waits for the owner's wake, and only then
    /// disconnects, so the exit event carries the waiter's real exit
    /// code and the final output still arrives first.
    #[cfg(not(windows))]
    #[test]
    fn natural_exit_reports_its_exit_code() {
        let mut h = PtyHarness::launch("echo EXITING_7; exit 7", true);
        assert!(
            h.wait_exit(Duration::from_secs(10)),
            "shell exit event missing"
        );
        assert_eq!(h.exit_code, Some(7), "ordinary exit lost its exit code");
        let before = h.before_exit.clone().expect("exit recorded a snapshot");
        assert!(
            String::from_utf8_lossy(&before).contains("EXITING_7"),
            "shell's final output was not delivered before the exit event"
        );
    }

    /// (b) A stopped (SIGSTOP) background job is not signalled by the
    /// shell exiting; `Terminal::close` must kill the whole session
    /// via the reaper.
    #[cfg(not(windows))]
    #[test]
    fn closing_terminal_kills_a_stopped_background_job() {
        let mut h = PtyHarness::launch(
            // Keep the shell alive after stopping the job: `wait` returns
            // with a "stopped" warning, and a shell exit would let the
            // kernel's orphaned-process-group SIGHUP kill the stopped job
            // before close.
            "set -m; sleep 60 & echo BG_PID=$!; kill -STOP $!; echo STOPPED; sleep 60",
            true,
        );
        assert!(
            h.wait_output("STOPPED", Duration::from_secs(10)),
            "shell never reached the stop step; output: {:?}",
            String::from_utf8_lossy(&h.output)
        );
        let text = String::from_utf8_lossy(&h.output).into_owned();
        let bg = parse_bg_pid(&text).expect("BG_PID in output");
        assert!(
            wait_until(
                || matches!(proc_stat_fields(bg), Some((state, _)) if state == 'T'),
                Duration::from_secs(3)
            ),
            "background job {bg} did not enter stopped state"
        );
        let sid = h.terminal.pid;
        h.close();
        assert!(
            wait_until(|| !pid_alive(bg), Duration::from_secs(5)),
            "stopped background job {bg} survived Terminal::close"
        );
        assert!(
            wait_until(
                || live_session_members(sid).is_empty(),
                Duration::from_secs(5)
            ),
            "session {sid} still has live members after close: {:?}",
            live_session_members(sid)
        );
    }

    /// (c) Natural shell exit leaves its background job in the
    /// (now leaderless) session; the app-exit sweep `kill_all` is what
    /// reaps it.
    #[cfg(not(windows))]
    #[test]
    fn orphaned_background_job_is_reaped_by_kill_all() {
        let mut h = PtyHarness::launch("set -m; sleep 60 & echo BG_PID=$!; exit", true);
        assert!(
            h.wait_exit(Duration::from_secs(10)),
            "shell exit event missing"
        );
        assert_eq!(
            h.exit_code,
            Some(0),
            "natural exit with an orphan should report exit code 0"
        );
        let before = h.before_exit.clone().expect("exit recorded a snapshot");
        let bg = parse_bg_pid(&String::from_utf8_lossy(&before)).expect("BG_PID before exit");
        assert!(
            pid_alive(bg),
            "orphan {bg} was not alive after natural shell exit"
        );

        h.job.as_ref().expect("job").kill_all();
        assert!(
            wait_until(|| !pid_alive(bg), Duration::from_secs(5)),
            "kill_all left orphaned job {bg} alive"
        );
    }

    /// A survivor that keeps writing to the tty after the shell exits
    /// must not keep the exit event from firing: the post-wake drain
    /// is bounded by time and bytes. The small pre-exit delay makes
    /// the flood active before the shell exits.
    #[cfg(not(windows))]
    #[test]
    fn flooding_background_job_does_not_block_the_exit_event() {
        let mut h = PtyHarness::launch(
            // Several independent flooders keep the master readable; one can
            // momentarily be caught up by the reader and let an unbounded
            // drain end on an empty poll.
            "set -m; (while :; do echo BG_FLOOD; done) & bg=$!; \
             for i in 2 3 4; do (while :; do echo BG_FLOOD; done) & done; \
             sleep 0.1; echo BG_PID=$bg; exit",
            true,
        );
        let started = Instant::now();
        assert!(
            h.wait_exit(Duration::from_secs(10)),
            "exit event blocked by a flooding background job; output tail: {:?}",
            String::from_utf8_lossy(&h.output[h.output.len().saturating_sub(200)..])
        );
        assert!(
            started.elapsed() < Duration::from_secs(10),
            "exit event took {:?}",
            started.elapsed()
        );
        assert_eq!(
            h.exit_code,
            Some(0),
            "natural exit with a flooding survivor should report exit code 0"
        );
        let before = h.before_exit.clone().expect("exit recorded a snapshot");
        let bg = parse_bg_pid(&String::from_utf8_lossy(&before))
            .expect("BG_PID was printed before the exit event");
        assert!(pid_alive(bg), "flooding job {bg} should survive shell exit");

        let sid = h.terminal.pid;
        h.job.as_ref().expect("job").kill_all();
        assert!(
            wait_until(|| !pid_alive(bg), Duration::from_secs(5)),
            "kill_all left flooder {bg} alive"
        );
        assert!(
            wait_until(
                || live_session_members(sid).is_empty(),
                Duration::from_secs(5)
            ),
            "session {sid} still has live members after kill_all: {:?}",
            live_session_members(sid)
        );
    }

    /// (d) Documented exception: a `setsid` daemon is in a new session,
    /// so neither `kill_session` nor `kill_all` reaches it. The test
    /// kills it.
    #[cfg(not(windows))]
    #[test]
    fn setsid_daemon_survives_kill_all_and_is_cleaned_up_by_the_test() {
        let path = std::env::temp_dir().join(format!(
            "flexterm-setsid-{}-{}.pid",
            std::process::id(),
            now_ms()
        ));
        let _ = std::fs::remove_file(&path);
        // Wait for the daemon's pid file before the shell exits so `setsid`
        // is guaranteed to have detached before the shell (session leader)
        // exits; otherwise the immediate exit could kill it first.
        let script = format!(
            "setsid sh -c 'echo $$ > {0}; exec sleep 60' & \
             while [ ! -s {0} ]; do sleep 0.02; done; exit",
            path.display()
        );
        let mut h = PtyHarness::launch(&script, true);
        assert!(
            h.wait_exit(Duration::from_secs(10)),
            "shell exit event missing"
        );
        assert_eq!(
            h.exit_code,
            Some(0),
            "natural exit with a detached daemon should report exit code 0"
        );

        assert!(
            wait_until(|| read_pid_file(&path).is_some(), Duration::from_secs(5)),
            "daemon never wrote its pid file {}",
            path.display()
        );
        let daemon = read_pid_file(&path).expect("daemon pid");
        let mut guard = KillOnDrop(Some(daemon));
        assert!(pid_alive(daemon), "daemon {daemon} is not running");
        assert_ne!(
            proc_stat_fields(daemon).map(|(_, s)| s),
            Some(h.terminal.pid),
            "setsid daemon should be in a new session"
        );

        let sid = h.terminal.pid;
        h.job.as_ref().expect("job").kill_session(sid);
        std::thread::sleep(Duration::from_millis(150));
        assert!(
            pid_alive(daemon),
            "setsid daemon {daemon} should survive kill_session (documented exception)"
        );
        h.job.as_ref().expect("job").kill_all();
        std::thread::sleep(Duration::from_millis(250));
        assert!(
            pid_alive(daemon),
            "setsid daemon {daemon} should survive kill_all (documented exception)"
        );

        // SAFETY: plain SIGKILL to the daemon this test spawned.
        let _ = unsafe { libc::kill(daemon as libc::pid_t, libc::SIGKILL) };
        assert!(
            wait_until(|| !pid_alive(daemon), Duration::from_secs(5)),
            "daemon {daemon} survived direct SIGKILL"
        );
        guard.0 = None;
        let _ = std::fs::remove_file(&path);
    }

    /// (e) TERM/COLORTERM reach the shell (and its children' environment).
    #[cfg(not(windows))]
    #[test]
    fn shell_receives_xterm_256color_and_truecolor() {
        let mut h = PtyHarness::launch("echo TERM=$TERM COLORTERM=$COLORTERM", true);
        assert!(
            h.wait_exit(Duration::from_secs(10)),
            "shell exit event missing"
        );
        assert_eq!(
            h.exit_code,
            Some(0),
            "natural exit should report exit code 0"
        );
        let before = h.before_exit.clone().expect("exit recorded a snapshot");
        let before = String::from_utf8_lossy(&before);
        assert!(
            before.contains("TERM=xterm-256color COLORTERM=truecolor"),
            "TERM/COLORTERM not propagated; output: {before:?}"
        );
    }

    /// Fallback path: with no job (`assign` failed / no reaper handle),
    /// `Terminal::close` still stops the shell via portable-pty's
    /// killer.
    #[cfg(not(windows))]
    #[test]
    fn close_without_a_job_falls_back_to_the_portable_pty_killer() {
        let mut h = PtyHarness::launch("exec sleep 60", false);
        let pid = h.terminal.pid;
        assert!(pid_alive(pid), "test shell {pid} is not running");
        h.close();
        assert!(
            wait_until(|| !pid_alive(pid), Duration::from_secs(5)),
            "fallback killer did not stop shell {pid}"
        );
    }

    #[cfg(not(windows))]
    fn unique_test_dir(tag: &str) -> std::path::PathBuf {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir =
            std::env::temp_dir().join(format!("fct-session-{tag}-{}-{nanos}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[cfg(not(windows))]
    fn bash_shell(args: Vec<String>) -> ShellDef {
        ShellDef {
            id: "bash-test".to_owned(),
            name: "Bash".to_owned(),
            executable: "bash".to_owned(),
            args,
            cwd: "${HOMEPATH}".to_owned(),
            env: Default::default(),
            icon: "bash".to_owned(),
        }
    }

    /// An inherited absolute cwd reaches `cmd.cwd` on Unix (no WSL
    /// `/` special-case), and `SHELL` is exported as the selected
    /// shell's absolute path (a bare `bash` resolved through PATH).
    #[cfg(not(windows))]
    #[test]
    fn unix_spawn_uses_inherited_cwd_and_sets_shell_env() {
        let dir = unique_test_dir("cwd-env");
        let canonical = std::fs::canonicalize(&dir).unwrap();
        let dir_str = canonical.to_string_lossy().into_owned();
        let shell = bash_shell(vec![
            "-c".to_owned(),
            "pwd; echo SHELL=$SHELL; exit".to_owned(),
        ]);

        let mut h = PtyHarness::launch_shell(&shell, Some(&dir_str), true);
        assert!(
            h.wait_exit(Duration::from_secs(10)),
            "bash never exited; output: {:?}",
            String::from_utf8_lossy(&h.output)
        );
        assert_eq!(h.exit_code, Some(0), "bash should exit cleanly");
        let before = h.before_exit.clone().expect("exit recorded a snapshot");
        let text = String::from_utf8_lossy(&before).into_owned();
        let lines: Vec<&str> = text.lines().map(str::trim).collect();
        assert!(
            lines.contains(&dir_str.as_str()),
            "pwd did not report the inherited cwd {dir_str:?}; output: {text:?}"
        );
        let shell_line = lines
            .iter()
            .find(|line| line.starts_with("SHELL="))
            .unwrap_or_else(|| panic!("SHELL= line missing; output: {text:?}"));
        let shell_value = &shell_line["SHELL=".len()..];
        assert!(
            shell_value.starts_with('/') && shell_value.ends_with("/bash"),
            "SHELL should be an absolute bash path, got {shell_value:?}"
        );
        assert_eq!(
            shell_value,
            shells::resolve_executable("bash"),
            "SHELL should be the selected shell resolved through PATH"
        );
        h.close();
        std::fs::remove_dir_all(&dir).ok();
    }

    /// An interactive bash's `cd` is visible through `Terminal::cwd()`
    /// — the `/proc/<pid>/cwd` path used by splits and restart
    /// retention.
    #[cfg(not(windows))]
    #[test]
    fn unix_interactive_shell_cwd_follows_cd_via_proc() {
        let dir = unique_test_dir("cwd-live");
        let canonical = std::fs::canonicalize(&dir).unwrap();
        let dir_str = canonical.to_string_lossy().into_owned();
        let shell = bash_shell(Vec::new());

        let mut h = PtyHarness::launch_shell(&shell, None, true);
        h.terminal
            .write(format!("cd -- '{dir_str}'\n").into_bytes());
        let deadline = Instant::now() + Duration::from_secs(10);
        let mut reported = h.terminal.cwd();
        while reported.as_deref() != Some(dir_str.as_str()) && Instant::now() < deadline {
            h.pump(Duration::from_millis(20));
            reported = h.terminal.cwd();
        }
        assert_eq!(
            reported.as_deref(),
            Some(dir_str.as_str()),
            "Terminal::cwd() never followed `cd`; output tail: {:?}",
            String::from_utf8_lossy(&h.output[h.output.len().saturating_sub(400)..])
        );
        h.close();
        std::fs::remove_dir_all(&dir).ok();
    }

    /// With no explicit cwd the shell starts in `$HOME`. Returns early
    /// if HOME is unset/empty or not a directory.
    #[cfg(not(windows))]
    #[test]
    fn unix_spawn_without_cwd_starts_in_home() {
        let Some(home) = std::env::var_os("HOME") else {
            return;
        };
        if home.is_empty() {
            return;
        }
        let home = std::path::PathBuf::from(home);
        if !home.is_dir() {
            return;
        }
        let home_str = home.to_string_lossy().into_owned();
        let canonical = std::fs::canonicalize(&home)
            .map(|p| p.to_string_lossy().into_owned())
            .unwrap_or_else(|_| home_str.clone());
        let shell = bash_shell(vec!["-c".to_owned(), "pwd; exit".to_owned()]);

        let mut h = PtyHarness::launch_shell(&shell, None, true);
        assert!(
            h.wait_exit(Duration::from_secs(10)),
            "bash never exited; output: {:?}",
            String::from_utf8_lossy(&h.output)
        );
        let before = h.before_exit.clone().expect("exit recorded a snapshot");
        let text = String::from_utf8_lossy(&before).into_owned();
        let lines: Vec<&str> = text.lines().map(str::trim).collect();
        assert!(
            lines.contains(&home_str.as_str()) || lines.contains(&canonical.as_str()),
            "expected HOME {home_str:?} (or canonical {canonical:?}), output: {text:?}"
        );
    }
}
