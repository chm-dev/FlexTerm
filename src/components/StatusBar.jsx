import React, { useEffect, useRef, useState } from 'react';
import { FolderOpen } from 'lucide-react';
import '../scss/status-bar.scss';
import { isExplorerOpenablePath, openCurrentPathLabel, parentDirectoryPath } from '../platform/explorerPath';
import { formatDisplayPath } from '../platform/displayPath';
import { statusBarDirtyFor } from '../platform/statusBar';
import { cwdFromOneShot, isCwdEventForActiveTerminal } from '../platform/cwdTracking';
import {
  effectiveSaveHistory,
  historyModuleAriaLabel,
  historyModuleLabel,
  historyModuleTitle,
  historyModuleVisible,
} from '../platform/terminalHistory';

// Focused component's path: terminal cwd (pushed, plus one-shot initial
// read), editor `config.filePath` synchronously, else empty. Dirty dot is
// computed for every branch via `statusBarDirtyFor` (focused editor only).
// Folder icon gates on a locally openable directory; click re-reads.

const StatusBar = ({ model, dirtyTick, isEditorDirty, layoutRevision, focusRevision = 0, onToggleSaveHistory }) => {
  // Raw path; display form derived at render, raw form gates/opens.
  const [path, setPath] = useState('');
  const [kind, setKind] = useState(null); // 'terminal' | 'editor' | null
  const [isDirty, setIsDirty] = useState(false);
  // Focused terminal's history flag, read synchronously from tab config.
  const [saveHistory, setSaveHistory] = useState(false);
  // Latest focus, read by click handler and cwd subscription.
  const activeRef = useRef(null);

  // Subscribe once; only the focused terminal's events update the bar.
  // `listen` may resolve after unmount — apply unlisten immediately then.
  useEffect(() => {
    let cancelled = false;
    let unlisten;
    const maybePromise = window.electronAPI?.onTerminalCwdChanged?.((payload) => {
      if (!isCwdEventForActiveTerminal(activeRef.current, payload)) return;
      activeRef.current.path = payload.cwd;
      setPath((prev) => (prev === payload.cwd ? prev : payload.cwd));
    });
    if (maybePromise && typeof maybePromise.then === 'function') {
      maybePromise.then((fn) => {
        if (cancelled) fn?.();
        else unlisten = fn;
      }).catch(() => {
        // Stay silent; keep the last known value.
      });
    }
    return () => {
      cancelled = true;
      unlisten?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const refresh = async () => {
      const node = model?.getActiveTabset?.()?.getSelectedNode?.();
      const component = node?.getComponent?.();
      // Dirty dot = focused component only; computed for every branch so
      // no branch leaves a stale dot. `isEditorDirty` is a pure ref read.
      const dirty = statusBarDirtyFor(component, isEditorDirty?.(node?.getId?.()));
      setIsDirty((prev) => (prev === dirty ? prev : dirty));
      if (component === 'editor') {
        setSaveHistory((prev) => (prev === false ? prev : false));
        const filePath = node.getConfig?.()?.filePath || '';
        activeRef.current = { kind: 'editor', id: node.getId?.(), path: filePath };
        setKind((prev) => (prev === 'editor' ? prev : 'editor'));
        setPath((prev) => (prev === filePath ? prev : filePath));
        return;
      }
      if (component !== 'terminal') {
        activeRef.current = null;
        setSaveHistory((prev) => (prev === false ? prev : false));
        setKind((prev) => (prev === null ? prev : null));
        setPath((prev) => (prev === '' ? prev : ''));
        return;
      }
      const id = node.getId?.();
      activeRef.current = { kind: 'terminal', id, path: '' };
      // Synchronous flag read; toggle re-runs refresh via layoutRevision.
      const historyEnabled = effectiveSaveHistory(node.getConfig?.());
      setSaveHistory((prev) => (prev === historyEnabled ? prev : historyEnabled));
      setKind((prev) => (prev === 'terminal' ? prev : 'terminal'));
      if (!id) return;
      // One-shot initial value; later `cd`s arrive via push. Stale
      // responses are dropped by the focus check below.
      try {
        const res = await window.electronAPI?.getTerminalCwd(id);
        if (activeRef.current?.id !== id || activeRef.current?.kind !== 'terminal') return;
        const next = cwdFromOneShot(res);
        activeRef.current.path = next;
        setPath((prev) => (prev === next ? prev : next));
      } catch {
        // Stay silent; keep the last known value.
      }
    };

    refresh();
    // `dirtyTick`/`layoutRevision` cover dirty transitions and structural
    // changes; `focusRevision` covers focus-only moves (SET_ACTIVE_TABSET,
    // kept out of `layoutRevision` and the layout save).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model, dirtyTick, layoutRevision, focusRevision]);

  const openInExplorer = async (target) => {
    try {
      const res = await window.electronAPI.openPathInExplorer(target);
      if (res?.success === false) {
        console.warn('Status bar: open in file manager failed:', res.error);
      }
    } catch (err) {
      console.warn('Status bar: open in file manager failed:', err);
    }
  };

  // Re-read at click time, not the last pushed value. A terminal falls
  // back to the displayed path only when the re-read fails; an editor
  // re-reads tab config (Save As rebinds it synchronously).
  const handleOpenInExplorer = async () => {
    const active = activeRef.current;
    if (!active) return;
    if (active.kind === 'editor') {
      const node = model?.getActiveTabset?.()?.getSelectedNode?.();
      const current = node?.getComponent?.() === 'editor' ? node.getConfig?.()?.filePath : undefined;
      const target = parentDirectoryPath(current ?? active.path);
      if (isExplorerOpenablePath(target)) await openInExplorer(target);
      return;
    }
    if (!active.id) return;
    let cwd = null;
    try {
      const res = await window.electronAPI?.getTerminalCwd(active.id);
      if (res?.success) cwd = res.cwd;
      else cwd = active.path;
    } catch {
      cwd = active.path;
    }
    if (isExplorerOpenablePath(cwd)) await openInExplorer(cwd);
  };

  const showFolderIcon = isExplorerOpenablePath(
    kind === 'editor' ? parentDirectoryPath(path) : path
  );

  // HST first, terminal focus only.
  const showHistoryModule = historyModuleVisible(kind);
  const handleToggleHistory = () => {
    const id = activeRef.current?.id;
    if (id) onToggleSaveHistory?.(id);
  };

  return (
    <footer className="status-bar" aria-label="Status bar">
      {showHistoryModule && (
        <button
          type="button"
          className="status-bar__history"
          aria-pressed={saveHistory}
          aria-label={historyModuleAriaLabel(saveHistory)}
          title={historyModuleTitle(saveHistory)}
          // Prevent mousedown default: keep focus in xterm, not the button.
          onMouseDown={(e) => e.preventDefault()}
          onClick={handleToggleHistory}
        >
          <span
            className={`status-bar__history-light${saveHistory ? ' status-bar__history-light--on' : ''}`}
            aria-hidden="true"
          />
          {historyModuleLabel(saveHistory)}
        </button>
      )}
      {showFolderIcon && (
        <button
          type="button"
          className="status-bar__open"
          title={openCurrentPathLabel()}
          aria-label={openCurrentPathLabel()}
          onClick={handleOpenInExplorer}
        >
          <FolderOpen size={13} strokeWidth={1.8} aria-hidden="true" />
        </button>
      )}
      {isDirty && (
        <span
          className="status-bar__dirty"
          role="status"
          title="Unsaved changes"
          aria-label="Unsaved changes"
        >
          ●
        </span>
      )}
      {/* Display form only; raw `path` still drives gate/click. */}
      <span className="status-bar__pwd">{formatDisplayPath(path)}</span>
      <span className="status-bar__spacer" />
      <span className="status-bar__meta">
        <span>{kind === 'terminal' ? 'Terminal' : kind === 'editor' ? 'Editor' : 'Workspace'}</span>
        <span className="status-bar__meta-dot" aria-hidden="true" />
        <span>UTF-8</span>
      </span>
    </footer>
  );
};

export default StatusBar;
