import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Copy, FolderOpen, Globe, Map, MoreHorizontal, Save } from 'lucide-react';
import '../scss/status-bar.scss';
import { isExplorerOpenablePath, openCurrentPathLabel, parentDirectoryPath, revealFileLabel } from '../platform/explorerPath';
import { formatDisplayPath } from '../platform/displayPath';
import { statusBarDirtyFor, statusBarMetadataView } from '../platform/statusBar';
import { cwdFromOneShot, isCwdEventForActiveTerminal } from '../platform/cwdTracking';
import { isMetadataEventForActiveTerminal, metadataFromOneShot } from '../platform/metadataTracking';
import { focusFirstMenuItem, handleMenuKeyDown } from '../platform/menuKeyboard';
import { editorLanguageOptions } from '../platform/editorLanguage';
import {
  effectiveSaveHistory,
  historyModuleAriaLabel,
  historyModuleLabel,
  historyModuleTitle,
  historyModuleVisible,
} from '../platform/terminalHistory';

const LANGUAGE_LABELS = {
  javascript: 'JavaScript',
  typescript: 'TypeScript',
  json: 'JSON',
  html: 'HTML',
  css: 'CSS',
  scss: 'SCSS',
  xml: 'XML',
  sql: 'SQL',
  php: 'PHP',
  yaml: 'YAML',
  markdown: 'Markdown',
  plaintext: 'Plain text',
};
const languageLabel = (id) =>
  LANGUAGE_LABELS[id] ?? id.charAt(0).toUpperCase() + id.slice(1);
const EDITOR_LANGUAGES = editorLanguageOptions();

// Focused component's path: terminal cwd (pushed, plus one-shot initial
// read), editor `config.filePath` synchronously, else empty. Dirty dot is
// computed for every branch via `statusBarDirtyFor` (focused editor only).
// Folder icon gates on a locally openable directory; click re-reads.

const StatusBar = ({
  model, dirtyTick, isEditorDirty, layoutRevision, focusRevision = 0, onToggleSaveHistory,
  editorStatusBar, editorStatusBarVersion = 0,
}) => {
  // Raw path; display form derived at render, raw form gates/opens/copies.
  const [path, setPath] = useState('');
  const [kind, setKind] = useState(null); // 'terminal' | 'editor' | null
  const [isDirty, setIsDirty] = useState(false);
  // Focused terminal's metadata (pid + foreground state), or null.
  const [metadata, setMetadata] = useState(null);
  // Focused terminal's history flag, read synchronously from tab config.
  const [saveHistory, setSaveHistory] = useState(false);
  // Latest focus, read by click handler and cwd subscription.
  const activeRef = useRef(null);
  const [contextMenu, setContextMenu] = useState(null);
  const contextMenuRef = useRef(null);
  const contextMenuReturnFocusRef = useRef(null);
  const contextMenuShouldFocusRef = useRef(false);
  const contextMenuClosingRef = useRef(false);
  const [editorMenu, setEditorMenu] = useState(null);
  const editorMenuRef = useRef(null);
  const editorMenuToggleRef = useRef(null);
  const editorMenuEditorIdRef = useRef(null);
  const editorMenuControllerRef = useRef(null);
  const editorMenuTypeRef = useRef(null);
  const editorMenuShouldFocusRef = useRef(false);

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

  // Metadata push, same focused-terminal gating as the cwd subscription.
  useEffect(() => {
    let cancelled = false;
    let unlisten;
    const maybePromise = window.electronAPI?.onTerminalMetadataChanged?.((payload) => {
      if (!isMetadataEventForActiveTerminal(activeRef.current, payload)) return;
      const { terminalId: _id, ...meta } = payload;
      setMetadata((prev) => (
        prev?.pid === meta.pid && prev?.busy === meta.busy
        && prev?.foregroundPid === meta.foregroundPid && prev?.foregroundName === meta.foregroundName
          ? prev : meta
      ));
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
      setContextMenu(null);
      contextMenuReturnFocusRef.current = null;
      contextMenuClosingRef.current = false;
      setEditorMenu(null);
      editorMenuEditorIdRef.current = null;
      editorMenuControllerRef.current = null;
      editorMenuTypeRef.current = null;
      editorMenuShouldFocusRef.current = false;
      editorMenuToggleRef.current = null;
      const node = model?.getActiveTabset?.()?.getSelectedNode?.();
      const component = node?.getComponent?.();
      // Dirty dot = focused component only; computed for every branch so
      // no branch leaves a stale dot. `isEditorDirty` is a pure ref read.
      const dirty = statusBarDirtyFor(component, isEditorDirty?.(node?.getId?.()));
      setIsDirty((prev) => (prev === dirty ? prev : dirty));
      // Metadata belongs to the focused terminal only; reset on every
      // branch so a stale value cannot outlive its focus.
      setMetadata((prev) => (prev === null ? prev : null));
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
      // One-shot initial values; later changes arrive via push. Stale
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
      try {
        const res = await window.electronAPI?.getTerminalMetadata(id);
        if (activeRef.current?.id !== id || activeRef.current?.kind !== 'terminal') return;
        const next = metadataFromOneShot(res);
        setMetadata((prev) => (prev === next ? prev : next));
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

  const activeNode = model?.getActiveTabset?.()?.getSelectedNode?.();
  const activeEditorId = activeNode?.getComponent?.() === 'editor' ? activeNode.getId?.() : null;
  // The registry is mutable; App bumps this version when a controller or its
  // public values change. Looking up by the live active id avoids stale tabs.
  const editorControls = useMemo(() => {
    if (!activeEditorId || !editorStatusBar) return null;
    const entry = typeof editorStatusBar.get === 'function'
      ? editorStatusBar.get(activeEditorId)
      : editorStatusBar[activeEditorId];
    return entry || null;
  }, [editorStatusBar, activeEditorId, editorStatusBarVersion]);

  const getActiveEditorControls = (editorId) => {
    if (!editorId || !editorStatusBar) return null;
    const node = model?.getActiveTabset?.()?.getSelectedNode?.();
    if (node?.getComponent?.() !== 'editor' || node.getId?.() !== editorId) return null;
    const entry = typeof editorStatusBar.get === 'function'
      ? editorStatusBar.get(editorId)
      : editorStatusBar[editorId];
    return entry || null;
  };
  const currentLanguage = editorControls?.language || 'javascript';
  const languageOptions = EDITOR_LANGUAGES.includes(currentLanguage)
    ? EDITOR_LANGUAGES
    : [currentLanguage, ...EDITOR_LANGUAGES];
  const editorMenuOpen = Boolean(
    editorMenu && editorControls
    && editorMenu.editorId === activeEditorId
    && editorMenu.controller === editorControls,
  );
  const editorFileMenuOpen = editorMenuOpen && editorMenu.type === 'file';
  const editorLanguageMenuOpen = editorMenuOpen && editorMenu.type === 'language';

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

  // Focused terminal only: `metadata` is reset on every non-terminal
  // focus branch in `refresh`, so this is null for editors/workspace.
  const metadataView = kind === 'terminal' ? statusBarMetadataView(metadata) : null;
  // Dividers render only between two present modules, so startup
  // (path still unknown) or PID-only states leave no trailing dot.
  const hasPathModule = showFolderIcon || path !== '';
  const hasState = Boolean(metadataView?.state);

  const closeEditorMenu = (restoreFocus = false) => {
    setEditorMenu(null);
    editorMenuEditorIdRef.current = null;
    editorMenuControllerRef.current = null;
    editorMenuTypeRef.current = null;
    editorMenuShouldFocusRef.current = false;
    const toggle = editorMenuToggleRef.current;
    editorMenuToggleRef.current = null;
    if (!restoreFocus) return;
    if (toggle?.isConnected && typeof toggle.focus === 'function') toggle.focus();
  };

  useEffect(() => {
    if (!editorMenuOpen || !editorMenuShouldFocusRef.current) return;
    editorMenuShouldFocusRef.current = false;
    focusFirstMenuItem(editorMenuRef.current);
  }, [editorMenuOpen, editorMenu]);

  useEffect(() => {
    if (!editorMenuOpen) return undefined;
    const closeOnOutside = (event) => {
      if (editorMenuRef.current?.contains(event.target)) return;
      // The toggle's click handler owns open/close; closing here first would
      // let the following click reopen a menu that was meant to close.
      if (editorMenuToggleRef.current?.contains(event.target)) return;
      closeEditorMenu();
    };
    const closeOnContextMenu = () => closeEditorMenu();
    const closeOnEscape = (event) => {
      if (event.key === 'Escape') closeEditorMenu(true);
    };
    document.addEventListener('mousedown', closeOnOutside, true);
    document.addEventListener('contextmenu', closeOnContextMenu, true);
    document.addEventListener('keydown', closeOnEscape, true);
    return () => {
      document.removeEventListener('mousedown', closeOnOutside, true);
      document.removeEventListener('contextmenu', closeOnContextMenu, true);
      document.removeEventListener('keydown', closeOnEscape, true);
    };
    // The close callback reads only refs and the current toggle.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editorMenuOpen]);

  const getActiveEditorMenuControls = (type) => {
    // A queued action is valid only for the menu session that opened it;
    // focus and controller replacements must make that session inert.
    if (editorMenuTypeRef.current !== type) return null;
    const editorId = editorMenuEditorIdRef.current;
    const controller = editorMenuControllerRef.current;
    if (!editorId || !controller) return null;
    const controls = getActiveEditorControls(editorId);
    return controls === controller ? controls : null;
  };

  const runEditorFileAction = (action, ...args) => {
    // Re-read the active node and registry at invocation time. A queued
    // click from an old tab must never invoke that tab's callback.
    const controls = getActiveEditorMenuControls('file');
    if (!controls) {
      closeEditorMenu();
      return;
    }
    closeEditorMenu();
    controls[action]?.(...args);
  };

  const changeEditorLanguage = (nextLanguage) => {
    const controls = getActiveEditorMenuControls('language');
    if (!controls) {
      closeEditorMenu();
      return;
    }
    closeEditorMenu(true);
    controls.changeLanguage?.(nextLanguage);
  };

  const openCopyMenu = (event, value) => {
    if (value === null || value === undefined || value === '') return;
    event.preventDefault();
    event.stopPropagation();
    closeEditorMenu();
    // Capture before the capture-phase close of any previous menu clears it;
    // never restore to an item of the menu being replaced.
    if (!contextMenuRef.current?.contains(document.activeElement)) {
      contextMenuReturnFocusRef.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
    }
    contextMenuShouldFocusRef.current = true;
    contextMenuClosingRef.current = false;
    const menuWidth = 216;
    const menuHeight = 48;
    const clientX = Number.isFinite(event.clientX) ? event.clientX : 0;
    const clientY = Number.isFinite(event.clientY) ? event.clientY : 0;
    setContextMenu({
      x: Math.max(4, Math.min(clientX, window.innerWidth - menuWidth - 4)),
      y: Math.max(4, Math.min(clientY, window.innerHeight - menuHeight - 4)),
      value: String(value),
    });
  };

  const handlePathContextMenu = (event) => {
    const active = activeRef.current;
    if (!active?.path) return;
    openCopyMenu(event, active.path);
  };

  const handlePidContextMenu = (event) => {
    if (!metadataView) return;
    openCopyMenu(event, metadataView.pid);
  };

  const closeContextMenu = (restoreFocus = false) => {
    if (contextMenuClosingRef.current) return;
    contextMenuClosingRef.current = true;
    setContextMenu(null);
    const previous = contextMenuReturnFocusRef.current;
    contextMenuReturnFocusRef.current = null;
    if (!restoreFocus) return;
    if (previous?.isConnected && typeof previous.focus === 'function' && previous !== document.body) {
      previous.focus();
    }
  };

  const toggleEditorMenu = (type, event) => {
    if (!editorControls || !activeEditorId) {
      closeEditorMenu();
      return;
    }
    if (editorMenuOpen && editorMenu.type === type) {
      closeEditorMenu(true);
      return;
    }
    if (editorMenu) closeEditorMenu();
    closeContextMenu();
    const rect = event.currentTarget.getBoundingClientRect();
    const menuWidth = 216;
    const menuHeight = type === 'language'
      ? Math.min(360, languageOptions.length * 30 + 14, Math.max(0, rect.top - 11))
      : (editorControls?.filePath ? 5 : 4) * 30 + 14;
    const x = Math.max(4, Math.min(rect.left, window.innerWidth - menuWidth - 4));
    const y = Math.max(4, rect.top - menuHeight - 7);
    editorMenuEditorIdRef.current = activeEditorId;
    editorMenuControllerRef.current = editorControls;
    editorMenuTypeRef.current = type;
    editorMenuShouldFocusRef.current = true;
    editorMenuToggleRef.current = event.currentTarget;
    setEditorMenu({
      type, x, y, maxHeight: menuHeight, editorId: activeEditorId, controller: editorControls,
    });
  };

  useEffect(() => {
    if (!contextMenu || !contextMenuShouldFocusRef.current) return;
    contextMenuShouldFocusRef.current = false;
    focusFirstMenuItem(contextMenuRef.current);
  }, [contextMenu]);

  // Capture-phase close lets another terminal or Monaco menu handle its own
  // right-click after this menu closes.
  useEffect(() => {
    if (!contextMenu) return;
    const closeOnOutside = (event) => {
      if (contextMenuRef.current?.contains(event.target)) return;
      closeContextMenu();
    };
    const closeOnContextMenu = () => closeContextMenu();
    const closeOnEscape = (event) => {
      if (event.key === 'Escape') closeContextMenu(true);
    };
    document.addEventListener('mousedown', closeOnOutside, true);
    document.addEventListener('contextmenu', closeOnContextMenu, true);
    document.addEventListener('keydown', closeOnEscape, true);
    return () => {
      document.removeEventListener('mousedown', closeOnOutside, true);
      document.removeEventListener('contextmenu', closeOnContextMenu, true);
      document.removeEventListener('keydown', closeOnEscape, true);
    };
  }, [contextMenu]);

  const handleCopyToClipboard = async () => {
    const value = contextMenu?.value;
    closeContextMenu(true);
    if (value === null || value === undefined) return;
    try {
      await window.electronAPI?.writeClipboardText?.(value);
    } catch {
      return;
    }
  };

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
      {showHistoryModule && (hasPathModule || metadataView || hasState) && (
        <span className="status-bar__meta-dot" aria-hidden="true" />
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
      {/* Display form only; raw `path` drives gate/click/copy. */}
      <span className="status-bar__pwd" onContextMenu={handlePathContextMenu}>
        {formatDisplayPath(path)}
      </span>
      {metadataView && hasPathModule && (
        <span className="status-bar__meta-dot" aria-hidden="true" />
      )}
      {metadataView && (
        <span className="status-bar__pid" onContextMenu={handlePidContextMenu}>
          <span title={`PID ${metadataView.pid}`}>{metadataView.pid}</span>
        </span>
      )}
      {metadataView?.state && (
        <React.Fragment>
          <span className="status-bar__meta-dot" aria-hidden="true" />
          <span className={`status-bar__subprocess${metadataView.busy ? ' status-bar__subprocess--busy' : ''}`}>
            {metadataView.state}
          </span>
        </React.Fragment>
      )}
      <span className="status-bar__spacer" />
      {editorControls && (
        <div className="status-bar__editor-controls">
          <button
            type="button"
            className={`status-bar__file-actions-toggle${editorFileMenuOpen ? ' is-open' : ''}`}
            onClick={(event) => toggleEditorMenu('file', event)}
            aria-haspopup="menu"
            aria-expanded={editorFileMenuOpen}
            aria-label="File actions"
            title="File actions"
          >
            <MoreHorizontal size={14} strokeWidth={2} aria-hidden="true" />
          </button>
          <span className="status-bar__meta-dot status-bar__item-dot" aria-hidden="true" />
          <div className="status-bar__language">
            <Globe
              className="status-bar__language-globe"
              size={12}
              strokeWidth={1.8}
              aria-hidden="true"
            />
            <button
              type="button"
              className={`language-selector status-bar__language-selector status-bar__language-toggle${editorLanguageMenuOpen ? ' is-open' : ''}`}
              onClick={(event) => toggleEditorMenu('language', event)}
              aria-label="Language"
              title="Language"
              aria-haspopup="menu"
              aria-expanded={editorLanguageMenuOpen}
            >
              <span className="status-bar__language-value">{languageLabel(currentLanguage)}</span>
              <ChevronDown size={10} strokeWidth={2} aria-hidden="true" />
            </button>
          </div>
        </div>
      )}
      {editorControls && (
        <span className="status-bar__meta-dot status-bar__item-dot" aria-hidden="true" />
      )}
      <span className="status-bar__meta">
        <span>{kind === 'terminal' ? 'Terminal' : kind === 'editor' ? 'Editor' : 'Workspace'}</span>
        <span className="status-bar__meta-dot" aria-hidden="true" />
        <span>UTF-8</span>
      </span>
      {contextMenu && (
        <div
          ref={contextMenuRef}
          className="terminal-context-menu status-bar__context-menu"
          style={{ left: contextMenu.x, top: contextMenu.y }}
          role="menu"
          onKeyDown={(event) => handleMenuKeyDown(event, {
            container: contextMenuRef.current,
            onClose: () => closeContextMenu(true),
          })}
        >
          <button
            type="button"
            role="menuitem"
            className="terminal-context-menu-item"
            onClick={handleCopyToClipboard}
          >
            Copy to clipboard
          </button>
        </div>
      )}
      {editorFileMenuOpen && (
        <div
          ref={editorMenuRef}
          className="terminal-context-menu status-bar__editor-menu status-bar__file-menu status-bar__editor-menu--up"
          style={{ left: editorMenu.x, top: editorMenu.y }}
          role="menu"
          aria-label="File actions"
          data-placement="top"
          onKeyDown={(event) => handleMenuKeyDown(event, {
            container: editorMenuRef.current,
            onClose: () => closeEditorMenu(true),
          })}
        >
          <button
            type="button"
            role="menuitem"
            className="terminal-context-menu-item status-bar__file-menu-item"
            onClick={() => runEditorFileAction('open')}
            title="Open file in a new editor tab (Ctrl+O)"
          >
            <FolderOpen size={13} strokeWidth={1.8} aria-hidden="true" />
            Open
          </button>
          <button
            type="button"
            role="menuitem"
            className="terminal-context-menu-item status-bar__file-menu-item"
            onClick={() => runEditorFileAction('save')}
            title={editorControls.filePath ? `Save ${editorControls.filePath} (Ctrl+S)` : 'Save file… (Ctrl+S)'}
          >
            <Save size={13} strokeWidth={1.8} aria-hidden="true" />
            Save
          </button>
          <button
            type="button"
            role="menuitem"
            className="terminal-context-menu-item status-bar__file-menu-item"
            onClick={() => runEditorFileAction('saveAs')}
            title="Save a copy to a file…"
          >
            <Copy size={13} strokeWidth={1.8} aria-hidden="true" />
            Save As
          </button>
          {editorControls.filePath && (
            <button
              type="button"
              role="menuitem"
              className="terminal-context-menu-item status-bar__file-menu-item"
              onClick={() => runEditorFileAction('reveal')}
              title={revealFileLabel(editorControls.filePath)}
            >
              <FolderOpen size={13} strokeWidth={1.8} aria-hidden="true" />
              Open File location
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            className={`terminal-context-menu-item status-bar__file-menu-item${editorControls.minimapEnabled ? ' is-on' : ''}`}
            aria-pressed={Boolean(editorControls.minimapEnabled)}
            onClick={() => runEditorFileAction('toggleMinimap')}
            title={editorControls.minimapEnabled ? 'Hide minimap' : 'Show minimap'}
          >
            <Map size={13} strokeWidth={1.8} aria-hidden="true" />
            Minimap
          </button>
        </div>
      )}
      {editorLanguageMenuOpen && (
        <div
          ref={editorMenuRef}
          className="terminal-context-menu status-bar__editor-menu status-bar__language-menu status-bar__editor-menu--up"
          style={{
            left: editorMenu.x,
            top: editorMenu.y,
            maxHeight: editorMenu.maxHeight,
          }}
          role="menu"
          aria-label="Language"
          data-placement="top"
          onKeyDown={(event) => handleMenuKeyDown(event, {
            container: editorMenuRef.current,
            onClose: () => closeEditorMenu(true),
          })}
        >
          {languageOptions.map((lang) => {
            const isCurrent = lang === currentLanguage;
            return (
              <button
                key={lang}
                type="button"
                role="menuitem"
                className={`terminal-context-menu-item status-bar__language-menu-item${isCurrent ? ' is-current' : ''}`}
                aria-current={isCurrent ? 'true' : undefined}
                data-language={lang}
                onClick={() => changeEditorLanguage(lang)}
              >
                <span>{languageLabel(lang)}</span>
                {isCurrent && (
                  <span className="status-bar__language-current" aria-hidden="true">✓</span>
                )}
              </button>
            );
          })}
        </div>
      )}
    </footer>
  );
};

export default StatusBar;
