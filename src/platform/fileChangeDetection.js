// F14: external-change detection for file-backed editor tabs — pure logic,
// no DOM / no IPC, so it is unit-testable in the node vitest env.
//
// A file-backed editor tab records the file's mtime (ms since the Unix epoch)
// when its buffer is loaded from disk (F9 open, or the restore read) and
// re-records it after the app's own Save writes the file. A change then
// compares the file's current mtime against that baseline: a difference
// means the file changed on disk after the buffer was loaded, so the tab is
// flagged (star on the tab title + a confirmation before closing).
//
// #55: detection is push-based. The backend (`FileMtimeWatcher` in
// `commands/files.rs`) stats watched paths at 3 s and emits
// `file-mtime-changed` only when the mtime actually changes, so the
// editor subscribes via `watch_file_mtime` / `unwatch_file_mtime` and
// compares each event against its own baseline instead of polling
// `get_file_mtime`. The watch command's return value (a non-null
// `mtimeMs`, or null when the file is currently unstattable) is the
// initial baseline — no racing extra `get_file_mtime` call is needed.
// `write_text_file` refreshes the backend watcher's baseline, so the
// app's own Save never emits; the editor still re-baselines from a
// fresh watch after saving, stashing any event that arrives between
// the write and the baseline update (see EditorComponent.jsx).
//
// Lifecycle (documented decision): the flag is *reactive* — recomputed from
// `baseline vs current` on every change event. It is set when they differ and
// cleared when they match again. The app's own Save re-records the baseline
// (so its write never reads as an external change) and clears the flag,
// because after a save the buffer and the file are identical again. A stat
// failure (file deleted / unreadable) never emits an event and resolves to
// `{success:false}` / a null mtime on the watch call — treated as
// "unknown", never as a change, so a transient error cannot produce a
// false "changed on disk".

// The Tauri event carrying a file-mtime change: `{path, mtimeMs}`.
// `path` is the trimmed string exactly as subscribed, so the renderer
// compares it against its subscribed path (trimmed the same way).
export const FILE_MTIME_CHANGED_EVENT = 'file-mtime-changed';

// True when the file's current mtime differs from the baseline recorded when
// the buffer was loaded (or last written by the app). Unknown / non-finite
// values on either side never flag — a missing stat must not raise a false
// "changed on disk".
export const isExternallyModified = (baselineMtimeMs, currentMtimeMs) => {
  if (typeof baselineMtimeMs !== 'number' || typeof currentMtimeMs !== 'number') {
    return false;
  }
  if (!Number.isFinite(baselineMtimeMs) || !Number.isFinite(currentMtimeMs)) {
    return false;
  }
  return baselineMtimeMs !== currentMtimeMs;
};

/**
 * Validate a `file-mtime-changed` payload.
 *
 * @param {*} payload the event payload (`{path, mtimeMs}`).
 * @returns {{path: string, mtimeMs: number}|null} the parsed event, or
 *   null when malformed (non-object, missing/empty `path`, or a
 *   non-finite `mtimeMs`).
 */
export function parseFileMtimeChangedPayload(payload) {
  if (!payload || typeof payload !== 'object') return null;
  const { path, mtimeMs } = payload;
  if (typeof path !== 'string' || path === '') return null;
  if (typeof mtimeMs !== 'number' || !Number.isFinite(mtimeMs)) return null;
  return { path, mtimeMs };
}

/**
 * Whether a `file-mtime-changed` event belongs to the path an editor
 * subscribed to. The backend keys events by the *trimmed* subscribed
 * string, so the comparison trims the subscribed side the same way;
 * events for other paths (including another editor's file) are ignored.
 *
 * @param {*} payload the raw event payload.
 * @param {string} path the editor's bound file path.
 * @returns {boolean} true only for a well-formed event for this path.
 */
export function isFileMtimeEventForPath(payload, path) {
  const parsed = parseFileMtimeChangedPayload(payload);
  if (!parsed || typeof path !== 'string') return false;
  return parsed.path === path.trim();
}

/**
 * Initial / re-baseline mtime from a `watch_file_mtime` result. Only
 * meaningful when the result succeeded: a finite `mtimeMs` is the new
 * baseline, while `null` (currently unstattable) is the "unknown"
 * baseline — which `isExternallyModified` never flags on. Callers check
 * `res?.success` first; a failed watch leaves the previous baseline
 * untouched (the pre-push `get_file_mtime` behaviour).
 *
 * @param {*} res the `{success, mtimeMs}` envelope.
 * @returns {number|null} the baseline mtime, or null when unknown.
 */
export function mtimeBaselineFromWatchResult(res) {
  if (typeof res?.mtimeMs === 'number' && Number.isFinite(res.mtimeMs)) {
    return res.mtimeMs;
  }
  return null;
}

/**
 * Decide the external-change flag for a stashed (pending) event mtime
 * being replayed against a baseline. Events that arrive while no
 * baseline exists yet, or while an own Save is re-baselining, are
 * stashed (latest wins) instead of being applied immediately; once a
 * baseline lands — initial watch, post-Save re-baseline, or a failed
 * Save against the *unchanged* baseline — the stash is replayed here.
 * Replaying against the unchanged baseline on a failed Save matters:
 * leaving the stash in place would let a later successful Save replay
 * it against its fresh baseline and falsely flag an external change
 * for a change that predates that Save.
 *
 * @param {{baselineMtimeMs: *, pendingMtimeMs: *}} input the baseline
 *   to compare against and the stashed event mtime (null/undefined
 *   when nothing was stashed).
 * @returns {boolean|null} null when there is no pending observation
 *   (the caller falls back to its no-pending behaviour); otherwise the
 *   `isExternallyModified` verdict — an unknown baseline never flags.
 */
export function replayPendingEvent({ baselineMtimeMs, pendingMtimeMs } = {}) {
  if (pendingMtimeMs === null || pendingMtimeMs === undefined) return null;
  return isExternallyModified(baselineMtimeMs, pendingMtimeMs);
}
