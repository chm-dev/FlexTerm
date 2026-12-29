//! Append-only diagnostic log at `<app config dir>/app.log`, one
//! `<UTC timestamp> <message>` line per call. The app has no console
//! (`main.rs`), so `eprintln!` would be lost; failures degrade to it.
//! Rotation at [`MAX_LOG_BYTES`] is serialised with the append by
//! [`WRITE_LOCK`], since callers run on many threads.

use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

/// Rotate once `app.log` reaches this size (~5 MB).
const MAX_LOG_BYTES: u64 = 5 * 1024 * 1024;
/// Keep this many rotated files (`app.log.1` newest … `app.log.N` oldest).
const KEEP_OLD_LOGS: usize = 2;

/// Serialises rotate + append across threads.
static WRITE_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

fn log_path(dir: &Path) -> PathBuf {
    dir.join("app.log")
}

fn old_log_path(dir: &Path, n: usize) -> PathBuf {
    dir.join(format!("app.log.{n}"))
}

/// Renames `app.log` to `app.log.1` when it has reached the cap, shifting
/// older rotated files up and dropping the oldest. Best-effort: a failed
/// rename just means the next `line()` retries.
fn rotate_if_needed(dir: &Path) {
    let Ok(meta) = fs::metadata(log_path(dir)) else {
        return; // no log yet — nothing to rotate
    };
    if meta.len() < MAX_LOG_BYTES {
        return;
    }

    let _ = fs::remove_file(old_log_path(dir, KEEP_OLD_LOGS)); // drop the oldest
    for n in (1..KEEP_OLD_LOGS).rev() {
        let _ = fs::rename(old_log_path(dir, n), old_log_path(dir, n + 1));
    }
    let _ = fs::rename(log_path(dir), old_log_path(dir, 1));
}

/// Appends one timestamped line. Never panics, never blocks startup for long.
pub fn line(dir: &Path, message: &str) {
    // Hold the lock for rotate+append so no caller renames the file
    // between the size check and the append; a poisoned lock still works.
    let _guard = WRITE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    let stamp = utc_stamp(SystemTime::now());
    let text = format!("{stamp} {message}\n");

    // Early callers log before `Config::load` creates the dir.
    let _ = fs::create_dir_all(dir);
    rotate_if_needed(dir);
    let path = log_path(dir);
    match OpenOptions::new().create(true).append(true).open(&path) {
        Ok(mut file) => {
            let _ = file.write_all(text.as_bytes());
        }
        Err(e) => eprintln!("app.log unwritable ({}): {e}", path.display()),
    }
}

/// `YYYY-MM-DDTHH:MM:SSZ` from a `SystemTime`, hand-rolled
/// (civil-from-days) to avoid a date crate for one log line.
fn utc_stamp(now: SystemTime) -> String {
    let secs = now
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);

    let days = secs.div_euclid(86_400);
    let tod = secs.rem_euclid(86_400);
    let (year, month, day) = civil_from_days(days);
    let (h, m, s) = (tod / 3600, (tod % 3600) / 60, tod % 60);

    format!("{year:04}-{month:02}-{day:02}T{h:02}:{m:02}:{s:02}Z")
}

/// Days since 1970-01-01 → (year, month, day). Valid for all non-negative
/// `days`; epoch-negative values are not reachable here (clocks pre-1970).
fn civil_from_days(days: i64) -> (i64, u32, u32) {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097; // day of era [0, 146096]
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365; // year of era
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100); // day of year [0, 365]
    let mp = (5 * doy + 2) / 153; // March-based month index
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    (if m <= 2 { y + 1 } else { y }, m, d)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn epoch_is_1970_jan_1() {
        assert_eq!(civil_from_days(0), (1970, 1, 1));
    }

    #[test]
    fn known_dates() {
        // 2026-12-13T00:00:00Z = epoch 1797120000 = day 20800.
        assert_eq!(civil_from_days(1_797_120_000 / 86_400), (2026, 12, 13));
        // 2024-02-29 (leap year) = day 19782.
        assert_eq!(civil_from_days(19_782), (2024, 2, 29));
        // 2000-01-01: century leap-year case.
        assert_eq!(civil_from_days(10_957), (2000, 1, 1));
    }

    // Each test gets its own temp dir; the counter keeps parallel tests apart.

    fn temp_dir(tag: &str) -> PathBuf {
        static SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
        let n = SEQ.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
        let dir = std::env::temp_dir().join(format!(
            "flexclaude-log-test-{}-{}-{}",
            std::process::id(),
            tag,
            n
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn write_file(path: &Path, content: &str) {
        fs::write(path, content).unwrap();
    }

    fn read_file(path: &Path) -> String {
        fs::read_to_string(path).unwrap()
    }

    #[test]
    fn rotates_at_cap_and_keeps_one_old() {
        let dir = temp_dir("cap");
        let big = "x".repeat(MAX_LOG_BYTES as usize);
        write_file(&log_path(&dir), &big);

        line(&dir, "after rotation");

        // Old content moved to app.log.1; fresh log holds only the new line.
        assert!(old_log_path(&dir, 1).exists());
        assert_eq!(read_file(&old_log_path(&dir, 1)), big);
        let fresh = read_file(&log_path(&dir));
        assert!(fresh.ends_with("after rotation\n"));
        assert!(fresh.len() < 100);
        assert!(!old_log_path(&dir, 2).exists());
        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn rotation_shifts_two_old_files() {
        let dir = temp_dir("shift");
        write_file(&log_path(&dir), &"x".repeat(MAX_LOG_BYTES as usize));
        write_file(&old_log_path(&dir, 1), "old1");
        write_file(&old_log_path(&dir, 2), "old2");

        line(&dir, "msg");

        assert_eq!(
            read_file(&old_log_path(&dir, 1)),
            "x".repeat(MAX_LOG_BYTES as usize)
        );
        assert_eq!(read_file(&old_log_path(&dir, 2)), "old1");
        // The pre-existing app.log.2 was dropped, not kept.
        assert!(!read_file(&old_log_path(&dir, 2)).contains("old2"));
        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn creates_missing_dir() {
        let base = std::env::temp_dir().join(format!(
            "flexclaude-log-missing-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let dir = base.join("nested").join("config");
        line(&dir, "first run");
        let content = read_file(&log_path(&dir));
        assert_eq!(content.len(), 20 + 1 + "first run".len() + 1, "{content:?}");
        assert!(content.ends_with(" first run\n"));
        std::fs::remove_dir_all(&base).ok();
    }

    #[test]
    fn no_rotation_below_cap() {
        let dir = temp_dir("nocap");
        write_file(&log_path(&dir), "small\n");

        line(&dir, "another");

        assert!(!old_log_path(&dir, 1).exists());
        let log = read_file(&log_path(&dir));
        assert!(log.starts_with("small\n"));
        assert!(log.ends_with("another\n"));
        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn concurrent_lines_are_not_interleaved_or_lost() {
        let dir = temp_dir("concurrent");
        let handles: Vec<_> = (0..8u32)
            .map(|t| {
                let dir = dir.clone();
                std::thread::spawn(move || {
                    for n in 0..25 {
                        line(&dir, &format!("thread-{t} line-{n}"));
                    }
                })
            })
            .collect();
        for h in handles {
            h.join().unwrap();
        }
        let content = read_file(&log_path(&dir));
        let lines: Vec<&str> = content.lines().collect();
        assert_eq!(lines.len(), 200, "{lines:?}");
        for line in &lines {
            // One complete `<stamp> <message>` per line, no interleaving.
            assert!(
                line.starts_with("20") && line.contains(" thread-"),
                "{line}"
            );
        }
        std::fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn utc_stamp_format_and_clock() {
        let now = SystemTime::now();
        let stamp = utc_stamp(now);
        assert_eq!(stamp.len(), 20, "expected YYYY-MM-DDTHH:MM:SSZ");
        assert!(stamp.ends_with('Z'));
        assert_eq!(&stamp[4..5], "-");
        assert_eq!(&stamp[10..11], "T");
        // The hour part must parse.
        let h: u32 = stamp[11..13].parse().unwrap();
        assert!(h < 24);
    }
}
