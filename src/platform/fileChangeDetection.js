// External-change detection: flag when current mtime differs from the
// load/save baseline. Push-based (`file-mtime-changed`); the watch result
// is the baseline, so no racing extra read. Unknown never flags.

// `{path, mtimeMs}`; `path` is the trimmed string as subscribed.
export const FILE_MTIME_CHANGED_EVENT = 'file-mtime-changed';

// Non-finite/unknown mtimes never flag.
export const isExternallyModified = (baselineMtimeMs, currentMtimeMs) => {
  if (typeof baselineMtimeMs !== 'number' || typeof currentMtimeMs !== 'number') {
    return false;
  }
  if (!Number.isFinite(baselineMtimeMs) || !Number.isFinite(currentMtimeMs)) {
    return false;
  }
  return baselineMtimeMs !== currentMtimeMs;
};

// Parsed `{path, mtimeMs}`, or null when malformed.
export function parseFileMtimeChangedPayload(payload) {
  if (!payload || typeof payload !== 'object') return null;
  const { path, mtimeMs } = payload;
  if (typeof path !== 'string' || path === '') return null;
  if (typeof mtimeMs !== 'number' || !Number.isFinite(mtimeMs)) return null;
  return { path, mtimeMs };
}

// Backend keys events by the trimmed subscribed string; trim both sides.
export function isFileMtimeEventForPath(payload, path) {
  const parsed = parseFileMtimeChangedPayload(payload);
  if (!parsed || typeof path !== 'string') return false;
  return parsed.path === path.trim();
}

// Finite `mtimeMs` is the new baseline; null is "unknown" (never flags).
// Callers check `res?.success` first.
export function mtimeBaselineFromWatchResult(res) {
  if (typeof res?.mtimeMs === 'number' && Number.isFinite(res.mtimeMs)) {
    return res.mtimeMs;
  }
  return null;
}

// Replay a stashed event mtime (arrived while no/re-baselining baseline).
// Null when nothing stashed; replaying on a failed Save prevents a later
// Save from falsely flagging a change that predates it.
export function replayPendingEvent({ baselineMtimeMs, pendingMtimeMs } = {}) {
  if (pendingMtimeMs === null || pendingMtimeMs === undefined) return null;
  return isExternallyModified(baselineMtimeMs, pendingMtimeMs);
}
