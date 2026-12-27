import React, { useEffect, useRef, useState } from 'react';
import { FolderOpen } from 'lucide-react';
import '../scss/status-bar.scss';
import { isExplorerOpenablePath, openCurrentPathLabel, parentDirectoryPath } from '../platform/explorerPath';
import { formatDisplayPath } from '../platform/displayPath';
// Bug 12: the dirty-dot decision (pure, unit-tested) — see the module note.
import { statusBarDirtyFor } from '../platform/statusBar';
// #55: push-based cwd — event parsing / focused-terminal gating (pure,
// unit-tested). The backend watcher emits `terminal-cwd-changed` only on
// change; this component subscribes once and keeps a one-shot
// `get_terminal_cwd` read for the initial value on focus.
import { cwdFromOneShot, isCwdEventForActiveTerminal } from '../platform/cwdTracking';
// #56: HST module — per-terminal history opt-in, focused-terminal only.
import {
  effectiveSaveHistory,
  historyModuleAriaLabel,
  historyModuleLabel,
  historyModuleTitle,
  historyModuleVisible,
} from '../platform/terminalHistory';

// F17: a one-line status bar at the bottom of the window. It shows the
// path of the currently focused component — the selected tab of the
// active tabset, the same definition of "active" the split/cwd-inheritance
// paths use (App.jsx `getActiveTerminalCwd`):
//
//   - terminal: its working directory, pushed via `terminal-cwd-changed`
//     (#55: the backend watcher emits only on change, first successful
//     read included; `cwd` is always a string, never null). Focus landing
//     on a terminal still takes one `get_terminal_cwd` one-shot read for
//     the initial value; a response is dropped when focus has moved since
//     the request started, and pushed events for non-focused/closed
//     terminals are ignored (platform/cwdTracking.js). The click handler
//     re-reads at click time (below).
//   - editor: its bound file path, read synchronously from the tab's
//     `config.filePath` (no IPC; in-memory tabs have no filePath and
//     leave the bar empty). A dirty (unsaved-changes) buffer shows the
//     same blue ● the tab title does (App.jsx `iconFactory`), refreshed
//     immediately via `dirtyTick` rather than waiting for a poll.
//   - anything else (spreadsheet, …): empty.
//
// #56: a terminal focus also shows an HST module before the path
// module — `HST: ON` / `HST: OFF` with a green / hollow status light —
// a clickable toggle for that terminal's per-terminal scrollback
// history (App.jsx persists the flag in the layout immediately).
//
// Bug 12: the dirty ● reflects the FOCUSED component only — an editor with
// unsaved changes shows it; a terminal, spreadsheet, or no focus never does.
// The refresh below computes it once for every branch through
// platform/statusBar.js (`statusBarDirtyFor`), so no branch can leave a stale
// dot behind (the old code set `isDirty` only in the editor branch, and the
// dot persisted after focus moved to a terminal).
//
// A folder icon precedes the path when the path's directory is a local
// directory the OS file manager can open: for a terminal, the cwd itself;
// for an editor, the file's containing directory. The gate is platform-
// aware (Windows drive/UNC paths, POSIX absolute paths elsewhere), so WSL
// terminals on Windows stay hidden while Linux terminals get the icon
// (platform/explorerPath.js). Clicking it re-reads the current path at click
// time (a `cd` / Save As that just landed opens the new location, not the
// last pushed one) and opens it in the file manager (Explorer on Windows).

const StatusBar = ({ model, dirtyTick, isEditorDirty, layoutRevision, focusRevision = 0, onToggleSaveHistory }) => {
  // Raw path (cwd or filePath) — the display form is derived at render
  // time (platform/displayPath.js), and the raw form is what the
  // file-manager gate / click handler consume.
  const [path, setPath] = useState('');
  const [kind, setKind] = useState(null); // 'terminal' | 'editor' | null
  const [isDirty, setIsDirty] = useState(false);
  // #56: focused terminal's per-terminal history flag, read
  // synchronously from the tab config in `refresh` (same source of
  // truth as TerminalComponent). False whenever no terminal is
  // focused; the HST module only renders for terminal focus.
  const [saveHistory, setSaveHistory] = useState(false);
  // Latest focused component, read by the click handler and the cwd
  // subscription. `kind` is 'terminal' or 'editor'; `id` is the
  // terminal's id for a terminal focus.
  const activeRef = useRef(null);

  // #55: subscribe to `terminal-cwd-changed` once for the component's
  // life. An event updates the bar only when it belongs to the focused
  // terminal (activeRef, written by `refresh` below); events for
  // background or closed terminals never touch the display. The
  // `listen` promise may not have resolved when unmounting, so the
  // unlisten is applied immediately if late (App.jsx's pattern).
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
        // Commands never reject (IPC contract); stay silent on any
        // unexpected failure and keep the last known value.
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
      // Bug 12: the dirty dot is a function of the FOCUSED component only —
      // an editor with unsaved changes shows it, every other focus (terminal,
      // spreadsheet, none) never does. Computed once here for every branch
      // (platform/statusBar.js) so no branch can leave a stale dot behind.
      // `isEditorDirty` is a pure ref read (App.jsx), so calling it for any
      // id is side-effect-free; the helper ignores the flag for non-editors.
      const dirty = statusBarDirtyFor(component, isEditorDirty?.(node?.getId?.()));
      setIsDirty((prev) => (prev === dirty ? prev : dirty));
      if (component === 'editor') {
        // #56: no HST module for editors.
        setSaveHistory((prev) => (prev === false ? prev : false));
        // Synchronous: the tab config is the source of truth.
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
      // #56: synchronous read of the per-terminal flag — the toggle
      // re-runs refresh via layoutRevision, so this updates immediately.
      const historyEnabled = effectiveSaveHistory(node.getConfig?.());
      setSaveHistory((prev) => (prev === historyEnabled ? prev : historyEnabled));
      setKind((prev) => (prev === 'terminal' ? prev : 'terminal'));
      if (!id) return;
      // One-shot initial value for this focus; later `cd`s arrive via
      // the push subscription above. No in-flight gate needed — a stale
      // response is dropped by the focus check below, and the
      // subscription keeps the display current meanwhile.
      try {
        const res = await window.electronAPI?.getTerminalCwd(id);
        // Stale response: focus moved (or the tab closed) while in flight.
        if (activeRef.current?.id !== id || activeRef.current?.kind !== 'terminal') return;
        const next = cwdFromOneShot(res);
        activeRef.current.path = next;
        setPath((prev) => (prev === next ? prev : next));
      } catch {
        // Commands never reject (IPC contract); stay silent on any
        // unexpected failure and keep the last known value.
      }
    };

    refresh();
    // `dirtyTick` re-runs the refresh immediately on a dirty transition so
    // the ● appears/disappears with the tab; `layoutRevision` (App.jsx bumps
    // it on every structural model change — tab click/select, tab close,
    // move, maximize) re-runs it immediately on those focus changes too.
    // `focusRevision` covers the remaining focus moves — the alt+arrow
    // cycle and clicking into a component dispatch only SET_ACTIVE_TABSET,
    // which App.jsx deliberately keeps out of `layoutRevision`/the layout
    // save but bumps here (#55 follow-up) — so kind/path/dirty-dot and
    // the cwd subscription's `activeRef` gate track focus without a poll.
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

  // Open the focused component's current directory in the file manager,
  // re-read
  // at click time rather than trusting the last pushed value. A terminal
  // falls back to the displayed path only when the re-read itself fails;
  // a successful re-read that reports no openable cwd (WSL path, cwd
  // lost) opens nothing rather than a stale directory. An editor
  // re-reads the tab config (Save As rebinds it synchronously).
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

  // #56: HST module first, before the path module (folder icon / dirty
  // dot / pwd). Visible only for a focused terminal.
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
          // #56 follow-up: a mouse click must toggle without focusing
          // the button and blurring the terminal (keystrokes would
          // stop reaching xterm). Preventing mousedown default keeps
          // focus in xterm; Tab/Enter/Space activation is untouched
          // (keyboard focus still works).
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
        <span className="status-bar__dirty" title="Unsaved changes" aria-label="Unsaved changes">
          ●
        </span>
      )}
      {/* Display only: Windows-local paths render with backslashes,
          POSIX/WSL paths keep forward slashes (platform/displayPath.js).
          The raw `path` above still drives the Explorer gate and click. */}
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
