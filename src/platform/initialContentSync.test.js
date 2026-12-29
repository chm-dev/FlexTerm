// `initialContent` sync gate and language merge that never
// fabricates content for file-backed tabs.

import { describe, it, expect } from 'vitest';
import { shouldSyncInitialContent, mergeLanguageState } from './initialContentSync';
import { isBufferDirty, initialDirtyBaseline } from './dirtyBuffer';

describe('shouldSyncInitialContent', () => {
  it('never syncs a file-backed tab — the bug-9 restored-tab clobber', () => {
    // A language change must not feed `initialContent = ''` into the sync
    // effect and wipe a restored file-backed buffer.
    expect(
      shouldSyncInitialContent({
        filePath: 'C:\\work\\notes.txt',
        initialContent: '',
        currentContent: 'content read from disk',
      })
    ).toBe(false);
    // A late pre-read arrival (undefined → content) must not bounce either:
    // the mount read owns the file-backed buffer.
    expect(
      shouldSyncInitialContent({
        filePath: 'C:\\work\\notes.txt',
        initialContent: 'pre-read content',
        currentContent: '',
      })
    ).toBe(false);
  });

  it('syncs an in-memory tab when initialContent arrives or changes', () => {
    // Restored in-memory editor whose layout content lands after mount.
    expect(
      shouldSyncInitialContent({ filePath: undefined, initialContent: 'layout content', currentContent: '' })
    ).toBe(true);
    expect(
      shouldSyncInitialContent({ filePath: undefined, initialContent: 'b', currentContent: 'a' })
    ).toBe(true);
  });

  it('does not sync when the buffer already matches or initialContent is undefined', () => {
    expect(
      shouldSyncInitialContent({ filePath: undefined, initialContent: 'a', currentContent: 'a' })
    ).toBe(false);
    expect(
      shouldSyncInitialContent({ filePath: undefined, initialContent: undefined, currentContent: 'a' })
    ).toBe(false);
    expect(
      shouldSyncInitialContent({ filePath: 'C:\\a.txt', initialContent: undefined, currentContent: 'a' })
    ).toBe(false);
  });
});

describe('mergeLanguageState', () => {
  it("preserves an existing entry's content (in-session file-backed / typed in-memory)", () => {
    expect(mergeLanguageState({ content: 'x', language: 'javascript' }, 'python')).toEqual({
      content: 'x',
      language: 'python',
    });
  });

  it('never fabricates content for a tab with no entry', () => {
    const merged = mergeLanguageState(undefined, 'bat');
    expect(merged).toEqual({ language: 'bat' });
    expect('content' in merged).toBe(false);
  });
});

describe('language change on a restored file-backed tab (pure logic)', () => {
  it('a language change on a restored file-backed tab leaves buffer, baseline and dirty state untouched', () => {
    const filePath = 'C:\\work\\restore.bat';
    const bufferFromDisk = 'echo hi';
    // Restored tab: language-only entry (no content); the gate refuses
    // to fabricate `content: ''` for it.
    expect(initialDirtyBaseline(filePath, undefined)).toBe(null);
    const baseline = bufferFromDisk; // post-read baseline

    // Language change creates a language-only entry, never `content: ''`.
    const entry = mergeLanguageState(undefined, 'bat');
    expect('content' in entry).toBe(false);

    // The factory would pass initialContent = entry?.content → undefined;
    // even the old '' seed is refused by the gate, so the buffer survives.
    expect(
      shouldSyncInitialContent({ filePath, initialContent: entry.content, currentContent: bufferFromDisk })
    ).toBe(false);
    expect(
      shouldSyncInitialContent({ filePath, initialContent: '', currentContent: bufferFromDisk })
    ).toBe(false);

    // Dirty semantics unchanged: buffer still matches the file baseline, and
    // a later edit is still detected.
    expect(isBufferDirty(baseline, bufferFromDisk)).toBe(false);
    expect(isBufferDirty(baseline, `${bufferFromDisk}\nremixed`)).toBe(true);
  });
});
