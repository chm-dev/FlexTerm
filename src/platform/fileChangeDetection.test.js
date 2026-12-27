// Unit tests for the F14 external-change detection helper. Pure logic only —
// the mtime comparison that decides whether a file-backed editor tab is
// flagged as "changed on disk".

import { describe, it, expect } from 'vitest';
import {
  FILE_MTIME_CHANGED_EVENT,
  isExternallyModified,
  parseFileMtimeChangedPayload,
  isFileMtimeEventForPath,
  mtimeBaselineFromWatchResult,
  replayPendingEvent,
} from './fileChangeDetection';

describe('isExternallyModified', () => {
  it('is false when the mtime matches the baseline (no change)', () => {
    expect(isExternallyModified(1000, 1000)).toBe(false);
    expect(isExternallyModified(1700000000000, 1700000000000)).toBe(false);
  });

  it('is true when the mtime differs (file changed on disk)', () => {
    expect(isExternallyModified(1000, 1001)).toBe(true);
    expect(isExternallyModified(1000, 999)).toBe(true);
    expect(isExternallyModified(1700000000000, 1700000000123)).toBe(true);
  });

  it('never flags when the baseline is unknown (null/undefined/NaN)', () => {
    // A tab that has not recorded a baseline yet must not raise a false flag.
    expect(isExternallyModified(null, 1000)).toBe(false);
    expect(isExternallyModified(undefined, 1000)).toBe(false);
    expect(isExternallyModified(NaN, 1000)).toBe(false);
    expect(isExternallyModified(Infinity, 1000)).toBe(false);
  });

  it('never flags when the current stat is unknown (failed poll)', () => {
    // `{success:false}` (file deleted / unreadable) resolves to no mtime —
    // treated as "unknown", never as a change.
    expect(isExternallyModified(1000, null)).toBe(false);
    expect(isExternallyModified(1000, undefined)).toBe(false);
    expect(isExternallyModified(1000, NaN)).toBe(false);
    expect(isExternallyModified(1000, Infinity)).toBe(false);
  });

  it('never flags when both sides are unknown', () => {
    expect(isExternallyModified(null, null)).toBe(false);
    expect(isExternallyModified(undefined, undefined)).toBe(false);
    expect(isExternallyModified(NaN, NaN)).toBe(false);
  });

  it('ignores non-number types (defensive against malformed IPC payloads)', () => {
    expect(isExternallyModified('1000', '1001')).toBe(false);
    expect(isExternallyModified('1000', 1001)).toBe(false);
    expect(isExternallyModified(1000, '1001')).toBe(false);
    expect(isExternallyModified({}, 1001)).toBe(false);
  });

  it('distinguishes 0 from a real mtime (0 is a valid baseline)', () => {
    // 0 is not "unknown" — it is a finite number. A change away from 0 flags.
    expect(isExternallyModified(0, 0)).toBe(false);
    expect(isExternallyModified(0, 1)).toBe(true);
    expect(isExternallyModified(1, 0)).toBe(true);
  });
});

describe('FILE_MTIME_CHANGED_EVENT', () => {
  it('names the backend push event', () => {
    expect(FILE_MTIME_CHANGED_EVENT).toBe('file-mtime-changed');
  });
});

describe('parseFileMtimeChangedPayload', () => {
  it('parses a well-formed event', () => {
    expect(parseFileMtimeChangedPayload({ path: '/tmp/a.txt', mtimeMs: 1700000000000 }))
      .toEqual({ path: '/tmp/a.txt', mtimeMs: 1700000000000 });
  });

  it('accepts a 0 mtime (a valid finite value, not "unknown")', () => {
    expect(parseFileMtimeChangedPayload({ path: '/tmp/a.txt', mtimeMs: 0 }))
      .toEqual({ path: '/tmp/a.txt', mtimeMs: 0 });
  });

  it('rejects a missing / non-string / empty path', () => {
    expect(parseFileMtimeChangedPayload({ mtimeMs: 1000 })).toBeNull();
    expect(parseFileMtimeChangedPayload({ path: '', mtimeMs: 1000 })).toBeNull();
    expect(parseFileMtimeChangedPayload({ path: 42, mtimeMs: 1000 })).toBeNull();
  });

  it('rejects a non-finite or non-number mtimeMs (stat failure never emits)', () => {
    expect(parseFileMtimeChangedPayload({ path: '/tmp/a.txt', mtimeMs: null })).toBeNull();
    expect(parseFileMtimeChangedPayload({ path: '/tmp/a.txt', mtimeMs: undefined })).toBeNull();
    expect(parseFileMtimeChangedPayload({ path: '/tmp/a.txt', mtimeMs: NaN })).toBeNull();
    expect(parseFileMtimeChangedPayload({ path: '/tmp/a.txt', mtimeMs: Infinity })).toBeNull();
    expect(parseFileMtimeChangedPayload({ path: '/tmp/a.txt', mtimeMs: '1000' })).toBeNull();
  });

  it('rejects non-object payloads', () => {
    expect(parseFileMtimeChangedPayload(null)).toBeNull();
    expect(parseFileMtimeChangedPayload(undefined)).toBeNull();
    expect(parseFileMtimeChangedPayload('/tmp/a.txt')).toBeNull();
  });
});

describe('isFileMtimeEventForPath', () => {
  it('matches an event for the subscribed path', () => {
    expect(isFileMtimeEventForPath({ path: '/tmp/a.txt', mtimeMs: 1001 }, '/tmp/a.txt')).toBe(true);
  });

  it('matches when the subscribed path carries surrounding whitespace (backend key is trimmed)', () => {
    expect(isFileMtimeEventForPath({ path: '/tmp/a.txt', mtimeMs: 1001 }, '  /tmp/a.txt  ')).toBe(true);
  });

  it('ignores events for other paths', () => {
    expect(isFileMtimeEventForPath({ path: '/tmp/b.txt', mtimeMs: 1001 }, '/tmp/a.txt')).toBe(false);
    expect(isFileMtimeEventForPath({ path: '/tmp/a.txt.bak', mtimeMs: 1001 }, '/tmp/a.txt')).toBe(false);
  });

  it('ignores malformed payloads and non-string paths', () => {
    expect(isFileMtimeEventForPath(null, '/tmp/a.txt')).toBe(false);
    expect(isFileMtimeEventForPath({ path: '/tmp/a.txt', mtimeMs: NaN }, '/tmp/a.txt')).toBe(false);
    expect(isFileMtimeEventForPath({ path: '/tmp/a.txt', mtimeMs: 1001 }, undefined)).toBe(false);
  });
});

describe('mtimeBaselineFromWatchResult', () => {
  it('returns the mtimeMs of a successful watch as the baseline', () => {
    expect(mtimeBaselineFromWatchResult({ success: true, mtimeMs: 1700000000000 })).toBe(1700000000000);
    expect(mtimeBaselineFromWatchResult({ success: true, mtimeMs: 0 })).toBe(0);
  });

  it('returns null (unknown baseline) when the file is currently unstattable', () => {
    expect(mtimeBaselineFromWatchResult({ success: true, mtimeMs: null })).toBeNull();
    expect(mtimeBaselineFromWatchResult({ success: true })).toBeNull();
  });

  it('never flags off a non-finite or missing mtimeMs', () => {
    expect(mtimeBaselineFromWatchResult({ success: true, mtimeMs: NaN })).toBeNull();
    expect(mtimeBaselineFromWatchResult({ success: true, mtimeMs: Infinity })).toBeNull();
    expect(mtimeBaselineFromWatchResult({ success: true, mtimeMs: '1000' })).toBeNull();
    expect(mtimeBaselineFromWatchResult({ success: false, error: 'nope' })).toBeNull();
    expect(mtimeBaselineFromWatchResult(null)).toBeNull();
  });

  it('a null baseline from an unstattable watch never flags, whatever the event says', () => {
    // The EditorComponent stash/replay path compares a pre-baseline
    // event against this baseline via isExternallyModified — null must
    // stay "unknown", not become a false external change.
    const baseline = mtimeBaselineFromWatchResult({ success: true, mtimeMs: null });
    expect(isExternallyModified(baseline, 1700000000001)).toBe(false);
  });
});

describe('replayPendingEvent', () => {
  it('returns null when nothing was stashed (caller falls back to no-pending behaviour)', () => {
    expect(replayPendingEvent({ baselineMtimeMs: 1000, pendingMtimeMs: null })).toBeNull();
    expect(replayPendingEvent({ baselineMtimeMs: 1000, pendingMtimeMs: undefined })).toBeNull();
    expect(replayPendingEvent({})).toBeNull();
    expect(replayPendingEvent()).toBeNull();
  });

  it('is false when the stashed mtime matches the baseline (own write / pre-baseline noise)', () => {
    expect(replayPendingEvent({ baselineMtimeMs: 1000, pendingMtimeMs: 1000 })).toBe(false);
  });

  it('is true when the stashed mtime differs from the baseline (genuine change)', () => {
    expect(replayPendingEvent({ baselineMtimeMs: 1000, pendingMtimeMs: 1001 })).toBe(true);
    expect(replayPendingEvent({ baselineMtimeMs: 1000, pendingMtimeMs: 999 })).toBe(true);
  });

  it('never flags against an unknown baseline — the failed-save replay case', () => {
    // A failed Save replays the stash against the unchanged baseline;
    // when that baseline is unknown (null), the event must not flag,
    // and the stash is consumed rather than left to false-flag later.
    expect(replayPendingEvent({ baselineMtimeMs: null, pendingMtimeMs: 1001 })).toBe(false);
    expect(replayPendingEvent({ baselineMtimeMs: undefined, pendingMtimeMs: 1001 })).toBe(false);
    expect(replayPendingEvent({ baselineMtimeMs: NaN, pendingMtimeMs: 1001 })).toBe(false);
  });

  it('a stash consumed by a failed save is gone: replaying again reports "no pending"', () => {
    // Documents the EditorComponent failure path: it nulls
    // pendingMtimeMs after replaying, so a later successful Save sees
    // null here and clears instead of re-evaluating the stale event.
    const first = replayPendingEvent({ baselineMtimeMs: 1000, pendingMtimeMs: 1001 });
    expect(first).toBe(true);
    expect(replayPendingEvent({ baselineMtimeMs: 2000, pendingMtimeMs: null })).toBeNull();
  });
});