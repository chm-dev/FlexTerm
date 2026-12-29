import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { DEFAULT_SETTINGS, mergeSettings, normalizeSettings } from '../platform/settings';

// Re-exported so existing importers keep working.
export { DEFAULT_SETTINGS };

const SettingsContext = createContext(null);

export function SettingsProvider({ children }) {
  const [settings, setSettings] = useState(DEFAULT_SETTINGS);
  const [ready, setReady] = useState(false);
  const settingsRef = useRef(DEFAULT_SETTINGS);
  // Single write path: updates state and the ref together, synchronously, so
  // a patch issued back-to-back snapshots the latest state, not the last
  // render's.
  const updateSettings = useCallback((next) => {
    settingsRef.current = next;
    setSettings(next);
  }, []);
  // Monotonic patch sequence: only the newest in-flight patch may apply its
  // echo or roll back, so an older response cannot clobber newer state.
  const patchSeqRef = useRef(0);

  // A failed load keeps the defaults; the app stays usable.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const result = await window.electronAPI?.getSettings?.();
        if (cancelled) return;
        if (result?.success && result.settings) {
          updateSettings(normalizeSettings(result.settings));
        }
      } catch (e) {
        console.error('settings load failed, using defaults:', e);
      } finally {
        if (!cancelled) setReady(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Apply optimistically, then persist; the backend normalises and echoes
  // the stored document back. Resolves `{ok}` / `{ok:false, error}`.
  const applyPatch = useCallback(async (patch) => {
    const seq = ++patchSeqRef.current;
    const isLatest = () => seq === patchSeqRef.current;
    const previous = settingsRef.current;
    // `schemaVersion` is backend-managed (the backend rejects it); never send
    // it, and never let it overwrite the local copy.
    const wirePatch = { ...patch };
    delete wirePatch.schemaVersion;
    updateSettings(mergeSettings(previous, wirePatch));
    const rollback = async () => {
      if (!isLatest()) return;
      // The persisted document is authoritative: replace, don't merge, so
      // optimistic keys it omits cannot survive. Snapshot only if unreadable.
      try {
        const fresh = await window.electronAPI?.getSettings?.();
        if (fresh?.success && fresh.settings) {
          if (isLatest()) updateSettings(normalizeSettings(fresh.settings));
          return;
        }
      } catch {
        // fall through to the snapshot
      }
      if (isLatest()) updateSettings(previous);
    };
    try {
      const result = await window.electronAPI?.saveSettings?.(wirePatch);
      if (result?.success && result.settings) {
        // An older echo must not revert a newer patch's optimistic value.
        if (isLatest()) updateSettings(normalizeSettings(result.settings));
        return { ok: true };
      }
      const error = result?.error ?? 'Failed to save settings';
      console.error('saveSettings:', error);
      await rollback();
      return { ok: false, error };
    } catch (e) {
      console.error('saveSettings:', e);
      await rollback();
      return { ok: false, error: String(e) };
    }
  }, []);

  // Unlike `applyPatch`, this re-registers the hotkey backend-side and only
  // updates local state once the new binding is confirmed live.
  const applyQuakeShortcut = useCallback(async (shortcut) => {
    try {
      const result = await window.electronAPI?.setQuakeShortcut?.(shortcut);
      if (result?.success) {
        updateSettings({ ...settingsRef.current, quakeShortcut: shortcut });
        return { ok: true };
      }
      const error = result?.error ?? 'Failed to register shortcut';
      console.error('setQuakeShortcut:', error);
      return { ok: false, error };
    } catch (e) {
      console.error('setQuakeShortcut:', e);
      return { ok: false, error: String(e) };
    }
  }, []);

  // Local-only update for values another command already persisted.
  const applyLocalPatch = useCallback((patch) => {
    updateSettings(mergeSettings(settingsRef.current, patch));
  }, [updateSettings]);

  const value = useMemo(
    () => ({ settings, ready, applyPatch, applyQuakeShortcut, applyLocalPatch }),
    [settings, ready, applyPatch, applyQuakeShortcut, applyLocalPatch]
  );

  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>;
}

export function useSettings() {
  const ctx = useContext(SettingsContext);
  if (ctx) return ctx;
  // Outside the provider: defaults, no-ops.
  return {
    settings: DEFAULT_SETTINGS,
    ready: true,
    applyPatch: async () => ({ ok: false, error: 'settings provider missing' }),
    applyQuakeShortcut: async () => ({ ok: false, error: 'settings provider missing' }),
    applyLocalPatch: () => {},
  };
}
