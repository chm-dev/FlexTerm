// @vitest-environment jsdom
// UI-2 rollback/sequence behaviour for SettingsProvider.applyPatch.
// window.electronAPI is mocked; deferred promises keep ordering explicit.

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act, waitFor, cleanup } from '@testing-library/react';
import { SettingsProvider, useSettings } from './useSettings';
import { DEFAULT_SETTINGS } from '../platform/settings';
import { DEFAULT_SHORTCUTS } from '../platform/shortcuts';

const clone = (doc) => ({ ...doc, shortcuts: { ...doc.shortcuts } });
const okDoc = (doc) => ({ success: true, settings: doc });

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function renderReady() {
  const { result } = renderHook(() => useSettings(), { wrapper: SettingsProvider });
  await waitFor(() => expect(result.current.ready).toBe(true));
  // Initial load settled; start each test from a clean call count.
  window.electronAPI.getSettings.mockClear();
  window.electronAPI.saveSettings.mockClear();
  return result;
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  window.electronAPI = {
    getSettings: vi.fn(() => Promise.resolve(okDoc(clone(DEFAULT_SETTINGS)))),
    saveSettings: vi.fn(() => Promise.resolve(okDoc(clone(DEFAULT_SETTINGS)))),
    setQuakeShortcut: vi.fn(() => Promise.resolve({ success: true })),
  };
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('applyPatch rollback', () => {
  it('replaces state with the re-read document; optimistic nested keys do not survive', async () => {
    const result = await renderReady();
    const docWithoutCloseTab = clone(DEFAULT_SETTINGS);
    delete docWithoutCloseTab.shortcuts.closeTab;
    window.electronAPI.saveSettings.mockResolvedValueOnce({ success: false, error: 'boom' });
    window.electronAPI.getSettings.mockResolvedValueOnce(okDoc(docWithoutCloseTab));

    let outcome;
    await act(async () => {
      outcome = await result.current.applyPatch({
        fontSize: 22,
        shortcuts: { closeTab: 'ctrl+x' },
      });
    });

    expect(outcome).toEqual({ ok: false, error: 'boom' });
    expect(window.electronAPI.getSettings).toHaveBeenCalledTimes(1);
    expect(result.current.settings.fontSize).toBe(DEFAULT_SETTINGS.fontSize);
    // Filled from defaults by normalisation, not the optimistic 'ctrl+x'.
    expect(result.current.settings.shortcuts.closeTab).toBe(DEFAULT_SHORTCUTS.closeTab);
  });

  it('falls back to the pre-patch snapshot when the re-read rejects', async () => {
    const result = await renderReady();
    window.electronAPI.saveSettings.mockRejectedValueOnce(new Error('transport down'));
    window.electronAPI.getSettings.mockRejectedValueOnce(new Error('unreadable'));

    await act(async () => {
      await result.current.applyPatch({ fontSize: 22, theme: 'dark' });
    });

    expect(result.current.settings.fontSize).toBe(DEFAULT_SETTINGS.fontSize);
    expect(result.current.settings.theme).toBe(DEFAULT_SETTINGS.theme);
  });

  it('falls back to the pre-patch snapshot when the re-read returns no document', async () => {
    const result = await renderReady();
    window.electronAPI.saveSettings.mockResolvedValueOnce({ success: false, error: 'boom' });
    window.electronAPI.getSettings.mockResolvedValueOnce({ success: false, error: 'down' });

    await act(async () => {
      await result.current.applyPatch({ fontSize: 22 });
    });

    expect(result.current.settings.fontSize).toBe(DEFAULT_SETTINGS.fontSize);
  });
});

describe('applyPatch sequence guard', () => {
  it('an older echo does not overwrite a newer patch', async () => {
    const result = await renderReady();
    const first = deferred();
    const second = deferred();
    window.electronAPI.saveSettings
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);

    let firstOutcome;
    let secondOutcome;
    act(() => {
      result.current.applyPatch({ fontSize: 20 }).then((r) => {
        firstOutcome = r;
      });
      result.current.applyPatch({ theme: 'dark' }).then((r) => {
        secondOutcome = r;
      });
    });
    expect(result.current.settings.fontSize).toBe(20);
    expect(result.current.settings.theme).toBe('dark');

    const newerEcho = { ...clone(DEFAULT_SETTINGS), fontSize: 20, theme: 'dark' };
    const olderEcho = { ...clone(DEFAULT_SETTINGS), fontSize: 20, theme: 'default' };
    await act(async () => {
      second.resolve(okDoc(newerEcho));
      await second.promise;
      first.resolve(okDoc(olderEcho));
      await first.promise;
    });

    expect(firstOutcome).toEqual({ ok: true });
    expect(secondOutcome).toEqual({ ok: true });
    expect(result.current.settings.theme).toBe('dark');
    expect(result.current.settings.fontSize).toBe(20);
  });

  it('an older rollback does not re-read or overwrite a newer patch; snapshot includes prior optimistic value', async () => {
    const result = await renderReady();
    const first = deferred();
    const second = deferred();
    window.electronAPI.saveSettings
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    window.electronAPI.getSettings.mockResolvedValueOnce({ success: false, error: 'down' });

    act(() => {
      result.current.applyPatch({ fontSize: 20 });
      result.current.applyPatch({ theme: 'dark' });
    });

    // Newer patch fails and its re-read fails: it must roll back to the
    // state captured when it started — including the first patch's
    // optimistic fontSize, not the stale defaults.
    await act(async () => {
      second.resolve({ success: false, error: 'boom' });
      await second.promise;
    });
    expect(result.current.settings.fontSize).toBe(20);
    expect(result.current.settings.theme).toBe(DEFAULT_SETTINGS.theme);
    expect(window.electronAPI.getSettings).toHaveBeenCalledTimes(1);

    // Older patch failing now is not latest: no re-read, no state change.
    await act(async () => {
      first.resolve({ success: false, error: 'boom' });
      await first.promise;
    });
    expect(window.electronAPI.getSettings).toHaveBeenCalledTimes(1);
    expect(result.current.settings.fontSize).toBe(20);
    expect(result.current.settings.theme).toBe(DEFAULT_SETTINGS.theme);
  });
});
