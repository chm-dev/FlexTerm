// Settings merge/normalisation (pure; provider exercised through these).

import { describe, it, expect } from 'vitest';
import { DEFAULT_SETTINGS, defaultsPatch, mergeSettings, normalizeSettings } from './settings';
import { DEFAULT_SHORTCUTS } from './shortcuts';

describe('mergeSettings', () => {
  it('falls back to defaults when prev and patch are both missing', () => {
    expect(mergeSettings(undefined, undefined)).toBe(DEFAULT_SETTINGS);
    expect(mergeSettings(null, 42)).toBe(DEFAULT_SETTINGS);
    expect(mergeSettings(undefined, 'junk')).toBe(DEFAULT_SETTINGS);
  });

  it('shallow-merges top-level keys over defaults', () => {
    const prev = { ...DEFAULT_SETTINGS };
    const next = mergeSettings(prev, { fontSize: 18, theme: 'dark' });
    expect(next.fontSize).toBe(18);
    expect(next.theme).toBe('dark');
    expect(next.fontFamily).toBe(DEFAULT_SETTINGS.fontFamily); // untouched keys kept
    expect(prev.fontSize).toBe(14); // prev not mutated
  });

  it('defaults disabledShells to [] (all shells enabled)', () => {
    expect(DEFAULT_SETTINGS.disabledShells).toEqual([]);
    // A stored document from before the field existed merges onto defaults.
    const next = mergeSettings(undefined, { fontSize: 18 });
    expect(next.disabledShells).toEqual([]);
    // A patch replaces the list wholesale (not merged element-wise).
    expect(mergeSettings(DEFAULT_SETTINGS, { disabledShells: ['zsh'] }).disabledShells).toEqual([
      'zsh',
    ]);
    expect(DEFAULT_SETTINGS.disabledShells).toEqual([]); // defaults untouched
  });

  it('defaults saveHistoryAuto to false and merges a patch', () => {
    expect(DEFAULT_SETTINGS.saveHistoryAuto).toBe(false);
    // A stored document from before the field existed merges onto
    // the Disabled default.
    expect(mergeSettings(undefined, { fontSize: 18 }).saveHistoryAuto).toBe(false);
    expect(mergeSettings(DEFAULT_SETTINGS, { saveHistoryAuto: true }).saveHistoryAuto).toBe(true);
    expect(DEFAULT_SETTINGS.saveHistoryAuto).toBe(false); // defaults untouched
  });

  it('defaults dynamicTabNames to false and merges a patch', () => {
    expect(DEFAULT_SETTINGS.dynamicTabNames).toBe(false);
    expect(mergeSettings(undefined, { fontSize: 18 }).dynamicTabNames).toBe(false);
    expect(mergeSettings(DEFAULT_SETTINGS, { dynamicTabNames: true }).dynamicTabNames).toBe(true);
    expect(DEFAULT_SETTINGS.dynamicTabNames).toBe(false); // defaults untouched
  });

  it('merges quake keys and the editorMinimap key', () => {
    const next = mergeSettings(DEFAULT_SETTINGS, {
      editorMinimap: false,
      quakeEdge: 'bottom',
      quakeHeightPercent: 70,
      quakeShortcut: 'ctrl+shift+`',
    });
    expect(next.editorMinimap).toBe(false);
    expect(next.quakeEdge).toBe('bottom');
    expect(next.quakeHeightPercent).toBe(70);
    expect(next.quakeShortcut).toBe('ctrl+shift+`');
    expect(DEFAULT_SETTINGS.editorMinimap).toBe(true); // defaults untouched
  });

  it('merges shortcuts over the defaults without losing siblings', () => {
    const next = mergeSettings(DEFAULT_SETTINGS, {
      shortcuts: { toggleTopBar: 'ctrl+y' },
    });
    expect(next.shortcuts.toggleTopBar).toBe('ctrl+y');
    expect(next.shortcuts.openSettings).toBe(DEFAULT_SHORTCUTS.openSettings);
    expect(DEFAULT_SHORTCUTS.toggleTopBar).toBe('ctrl+t'); // global defaults untouched
  });

});

describe('defaultsPatch (reset to defaults)', () => {
  it('covers the complete DEFAULT_SETTINGS shape, including editorMinimap', () => {
    const patch = defaultsPatch();
    for (const key of Object.keys(DEFAULT_SETTINGS)) {
      if (key === 'schemaVersion' || key === 'quakeShortcut') continue;
      expect(patch[key]).toEqual(DEFAULT_SETTINGS[key]);
    }
    expect(patch.editorMinimap).toBe(true);
  });

  it('excludes backend-managed schemaVersion and quakeShortcut', () => {
    const patch = defaultsPatch();
    expect('schemaVersion' in patch).toBe(false);
    expect('quakeShortcut' in patch).toBe(false);
  });

  it('returns a fresh shortcuts copy', () => {
    const patch = defaultsPatch();
    expect(patch.shortcuts).toEqual(DEFAULT_SETTINGS.shortcuts);
    expect(patch.shortcuts).not.toBe(DEFAULT_SETTINGS.shortcuts);
  });
});

describe('mergeSettings (continued)', () => {
  it('does not mutate prev', () => {
    const prev = { ...DEFAULT_SETTINGS, shortcuts: { ...DEFAULT_SHORTCUTS } };
    const snapshot = JSON.stringify(prev);
    mergeSettings(prev, { shortcuts: { paste: 'ctrl+shift+v' }, fontSize: 20 });
    expect(JSON.stringify(prev)).toBe(snapshot);
  });
});
describe('normalizeSettings (authoritative replace)', () => {
  it('replaces state instead of merging: optimistic-only shortcuts do not survive', () => {
    // Simulates a failed patch that optimistically set a shortcut the
    // persisted document does not carry; the re-read must win wholesale.
    const backendDoc = { ...DEFAULT_SETTINGS, shortcuts: { ...DEFAULT_SHORTCUTS } };
    delete backendDoc.shortcuts.closeTab;
    const normalized = normalizeSettings(backendDoc);
    // Missing binding is filled from defaults, not left as the optimistic value.
    expect(normalized.shortcuts.closeTab).toBe(DEFAULT_SHORTCUTS.closeTab);
    expect(normalized).not.toBe(backendDoc);
  });

  it('fills missing top-level keys from defaults', () => {
    const normalized = normalizeSettings({ theme: 'dark' });
    expect(normalized.theme).toBe('dark');
    expect(normalized.fontSize).toBe(DEFAULT_SETTINGS.fontSize);
    expect(normalized.editorMinimap).toBe(true);
  });

  it('returns defaults for a missing document', () => {
    expect(normalizeSettings(undefined)).toEqual(DEFAULT_SETTINGS);
    expect(normalizeSettings(null)).toEqual(DEFAULT_SETTINGS);
  });

  it('does not mutate the backend document or the defaults', () => {
    const doc = { theme: 'dark', shortcuts: { paste: 'ctrl+shift+v' } };
    const snapshot = JSON.stringify(doc);
    normalizeSettings(doc);
    expect(JSON.stringify(doc)).toBe(snapshot);
    expect(DEFAULT_SETTINGS.theme).toBe('default');
  });
});
