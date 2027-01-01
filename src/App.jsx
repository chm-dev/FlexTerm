import React, { useState, useRef, useEffect, useCallback, lazy, Suspense } from 'react';
import { listen } from '@tauri-apps/api/event';
import { invoke } from '@tauri-apps/api/core';
import { homeDir } from '@tauri-apps/api/path';
import { open as openNativeDialog, save as saveNativeDialog, confirm as confirmNativeDialog } from '@tauri-apps/plugin-dialog';
import { Layout, Model, TabNode, Actions, DockLocation, DragDrop } from 'flexlayout-react';
import {
  FileCode2,
  Maximize2,
  Minimize2,
  MoreHorizontal,
  SquareTerminal,
  Table2,
  X,
} from 'lucide-react';
import { useFocusManager } from './hooks/useFocusManager.js';
import { useSettings } from './hooks/useSettings.jsx';
import { matchesBinding, matchesChord, cycleTabIndex, isTypingTarget } from './platform/shortcuts';
import {
  terminalTabBaseName,
  nextFreeSuffixedName,
  nextGenericTabName,
  capitalizeGenericTabName,
  dynamicTerminalTabName,
  dynamicTabNameDecision,
} from './platform/tabNaming';
import { parseCwdChangedPayload } from './platform/cwdTracking';
// Terminal-originated opens land in the next tabset, not the focused one.
import { collectTabsetIds, nextTabsetId, sourceTabsetId } from './platform/nextTabset';
import { resolveFocusTabsetSync } from './platform/focusTabset';
// SET_ACTIVE_TABSET is focus-only (no save/revision); StatusBar needs a signal.
import { isFocusOnlyModelChange } from './platform/statusBar';
import { captureCloseFocusContext, resolveCloseFocusTarget } from './platform/closeFocus';
import { resolveTabFocusTarget } from './platform/tabFocus';
import { resolveMoveFocusTarget } from './platform/moveFocus';
import { resolveMaximizeFocusTarget } from './platform/maximizeFocus';
import { isTabsetMaximized, isSplitBlocked } from './platform/splitGuard';
import { resolveEditorClosePrompt, dirtyEditorIds, dirtyCloseAction } from './platform/dirtyBuffer';
import { spreadsheetHasData } from './platform/spreadsheetData';
import { mergeLanguageState } from './platform/initialContentSync';
import { editorConfigForLayout, editorStateForLayout } from './platform/editorLayoutState';
import { languageForFileName } from './platform/editorLanguage';
// Fresh-install defaults; per-terminal `saveHistory` helpers.
import { buildDefaultLayoutJson, freshInstallEditorStates, classifyLoadLayoutResult } from './platform/defaultLayout';
import {
  effectiveSaveHistory,
  normalizeTerminalHistoryConfig,
  saveHistoryForNewTerminal,
  terminalConfigWithSaveHistory,
} from './platform/terminalHistory';
// File-drop helpers: classify a read failure, derive the tab name.
import { classifyReadError, fileBaseName } from './platform/fileDrop';
// Mirrored-drag lifecycle (fileDrag.js); this file adapts it to Tauri.
import {
  createNativeFileDragController,
  cancelMirroredDrag,
  suppressGlassDomDrag,
  toCssPosition,
} from './platform/fileDrag';
// Drag glass cursor: `grabbing` once a drag passes the threshold.
import { installDragGrabCursor } from './platform/dragCursor';
// Global actions for the editor context menu (per-tab callbacks below).
import { setEditorContextMenuGlobalActions } from './platform/editorContextMenu';
// Eager (not lazy) so a toast can appear the instant a PTY exits.
import ToastStack, { MAX_TOASTS } from './components/ToastStack.jsx';
import DirtyCloseModal from './components/DirtyCloseModal.jsx';
import './scss/style.scss';

installDragGrabCursor(DragDrop.instance);

const TerminalComponent = lazy(() => import('./components/TerminalComponent.jsx'));
const EditorComponent = lazy(() => import('./components/EditorComponent.jsx'));
const SpreadsheetComponent = lazy(() => import('./components/SpreadsheetComponent.jsx'));
const TopBar = lazy(() => import('./components/TopBar.jsx'));
const StatusBar = lazy(() => import('./components/StatusBar.jsx'));
const SettingsModal = lazy(() => import('./components/SettingsModal.jsx'));
const CommandPalette = lazy(() => import('./components/CommandPalette.jsx'));

// FlexLayout serializes only options differing from library defaults, so
// a model built from these writes `global: {}` and load resets them.
// `withGlobalOptions` re-applies them on every save.
const DEFAULT_GLOBAL_OPTIONS = {
  tabEnableClose: true,
  tabEnableRename: true,
  tabSetEnableClose: false,
  tabSetEnableDrop: true,
  tabSetEnableDrag: true,
  tabSetEnableRename: false,
  borderEnableDrop: true,
  // Metrics (34px strip, 6px splitter) must live here, not CSS.
  tabSetTabStripHeight: 34,
  splitterSize: 6,
};

const withGlobalOptions = (json) => ({
  ...json,
  global: { ...DEFAULT_GLOBAL_OPTIONS, ...(json?.global ?? {}) },
});

// Thin-stroke Lucide icons, not FlexLayout's heavy defaults.
const LAYOUT_ICONS = {
  close: <X size={12} strokeWidth={2} />,
  closeTabset: <X size={12} strokeWidth={2} />,
  more: <MoreHorizontal size={14} strokeWidth={2} />,
  maximize: <Maximize2 size={13} strokeWidth={1.8} />,
  restore: <Minimize2 size={13} strokeWidth={1.8} />,
};

const TAB_KIND_ICONS = {
  terminal: <SquareTerminal size={13} strokeWidth={1.75} />,
  editor: <FileCode2 size={13} strokeWidth={1.75} />,
  spreadsheet: <Table2 size={13} strokeWidth={1.75} />,
};

const normalizeSpreadsheetData = (rawData) => {
  if (!Array.isArray(rawData) || rawData.length === 0) {
    return [{ name: 'Sheet1' }];
  }

  return rawData.map((sheet, index) => ({
    ...sheet,
    name: sheet?.name || `Sheet${index + 1}`,
    data: Array.isArray(sheet?.data) ? sheet.data : [],
  }));
};

// Native drag delivers positions, not DOM mouse events; FlexLayout's
// drop engine needs mousemove/mouseup, so synthesise them (CSS px).
const synthesizeMouse = (type, clientX, clientY) => {
  document.dispatchEvent(new MouseEvent(type, {
    clientX,
    clientY,
    bubbles: true,
    cancelable: true,
    view: window,
  }));
};

const App = () => {
  const { settings, ready: settingsReady, applyLocalPatch, applyPatch } = useSettings();
  const layoutRef = useRef(null);
  // Latest `model` for handlers that must not re-subscribe on model swap.
  const modelRef = useRef(null);
  // Top-bar root; focusing it on re-show marks chord context. Null when hidden.
  const topBarRef = useRef(null);
  // Chord handlers via ref: the keydown effect precedes their definitions.
  const chordActionsRef = useRef({});
  const [terminalCounter, setTerminalCounter] = useState(1);
  const [editorCounter, setEditorCounter] = useState(1);
  // Synchronous id allocation (before any await) or two creations mint
  // the same id from the stale render counter.
  const terminalCounterRef = useRef(1);
  const editorCounterRef = useRef(1);
  const spreadsheetCounterRef = useRef(1);
  const allocateTerminalId = useCallback(() => {
    terminalCounterRef.current += 1;
    setTerminalCounter(terminalCounterRef.current);
    return `terminal-${terminalCounterRef.current}`;
  }, []);
  const allocateEditorId = useCallback(() => {
    editorCounterRef.current += 1;
    setEditorCounter(editorCounterRef.current);
    return `editor-${editorCounterRef.current}`;
  }, []);
  const allocateSpreadsheetId = useCallback(() => {
    spreadsheetCounterRef.current += 1;
    setSpreadsheetCounter(spreadsheetCounterRef.current);
    return `spreadsheet-${spreadsheetCounterRef.current}`;
  }, []);
  const [spreadsheetCounter, setSpreadsheetCounter] = useState(1);
  // Deferred mouse-drag state (top-bar buttons), so native drag-drop can
  // be enabled without killing the layout UX.
  const deferredDragRef = useRef(null);
  // Mirrored-drag controller; latest `showToast` via ref (re-created per render).
  const showToastRef = useRef(null);
  const spreadsheetStatesRef = useRef({});
  // Last-persisted JSON per spreadsheet, avoiding re-stringify on every change.
  const spreadsheetJsonRef = useRef({});
  // Shell id → profile name map (built-ins + custom), refreshed on `shells-changed`.
  const shellsNamesRef = useRef({});
  const [availableShells, setAvailableShells] = useState([]);
  // Latest ordered shell list for ref-only handlers; the available
  // list's first entry is the backend's default-shell fallback.
  const availableShellsRef = useRef([]);
  useEffect(() => {
    availableShellsRef.current = availableShells;
  }, [availableShells]);
  const editorStatesRef = useRef({}); // Mirror of `editorStates`, read at save flush.
  // Editor save handlers keyed by id; Ctrl+S calls the active one.
  const editorSaveHandlersRef = useRef({});
  // EditorComponent owns the buffer/language. The registry exposes stable
  // controllers; App only bumps a version to rerender the global StatusBar.
  const editorStatusBarRef = useRef(new Map());
  const [editorStatusBarVersion, setEditorStatusBarVersion] = useState(0);
  const registerEditorStatusBar = useCallback((editorId, controller) => {
    editorStatusBarRef.current.set(editorId, controller);
    setEditorStatusBarVersion((version) => version + 1);
    return () => {
      // A layout remount can register the same id before the old cleanup.
      if (editorStatusBarRef.current.get(editorId) !== controller) return;
      editorStatusBarRef.current.delete(editorId);
      setEditorStatusBarVersion((version) => version + 1);
    };
  }, []);
  const notifyEditorStatusBar = useCallback((editorId) => {
    if (!editorStatusBarRef.current.has(editorId)) return;
    setEditorStatusBarVersion((version) => version + 1);
  }, []);
  const registerSaveHandler = useCallback((editorId, handler) => {
    if (handler) editorSaveHandlersRef.current[editorId] = handler;
    else delete editorSaveHandlersRef.current[editorId];
  }, []);
  // External-change flags (ref: close interception reads synchronously);
  // tick bumps only on transition.
  const externalChangeRef = useRef({});
  const [, setExternalChangeTick] = useState(0);
  const handleExternalChange = useCallback((editorId, flagged) => {
    const was = !!externalChangeRef.current[editorId];
    if (flagged && !was) {
      externalChangeRef.current[editorId] = true;
      setExternalChangeTick((t) => t + 1);
    } else if (!flagged && was) {
      delete externalChangeRef.current[editorId];
      setExternalChangeTick((t) => t + 1);
    }
    // No transition → no re-render.
  }, []);
  // Dirty flags (same ref + transition-tick pattern as external change).
  const dirtyRef = useRef({});
  const [dirtyTick, setDirtyTick] = useState(0);
  // Pending Save/Discard/Cancel prompt for a dirty editor close
  // ({name, prompt, resolve}); null when no prompt is showing.
  const [dirtyClosePrompt, setDirtyClosePrompt] = useState(null);
  const handleDirtyChange = useCallback((editorId, dirty) => {
    const was = !!dirtyRef.current[editorId];
    if (dirty && !was) {
      dirtyRef.current[editorId] = true;
      setDirtyTick((t) => t + 1);
    } else if (!dirty && was) {
      delete dirtyRef.current[editorId];
      setDirtyTick((t) => t + 1);
    }
    // No transition → no re-render.
  }, []);
  // Synchronous dirty read for the status bar; `dirtyTick` re-renders it.
  const isEditorDirty = useCallback((editorId) => !!dirtyRef.current[editorId], []);
  // Pre-delete context (parent tabset, selection, siblings) consumed in
  // `handleModelChange`, the funnel both close paths pass through.
  const closeFocusRef = useRef(null);
  // Quit guard defined after layout persistence; palette routes via this ref.
  const requestQuitRef = useRef(null);
  const settingsReadyRef = useRef(settingsReady);
  useEffect(() => {
    settingsReadyRef.current = settingsReady;
  }, [settingsReady]);
  // Latest settings for ref-only handlers (dynamic tab naming); the
  // callback below must not resubscribe on every settings change.
  const settingsRef = useRef(settings);
  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);
  // Bumps on every layout swap so editor/spreadsheet tabs remount.
  const [layoutGeneration, setLayoutGeneration] = useState(0);
  const [layoutLoadError, setLayoutLoadError] = useState(null);
  // Launch focus fires once, on first non-null model; preset swaps skip it.
  const initialFocusDoneRef = useRef(false);
  const [model, setModel] = useState(null); // Initialize model as null
  useEffect(() => {
    modelRef.current = model;
  }, [model]);
  const [layoutRevision, setLayoutRevision] = useState(0);
  // Focus-only revision (SET_ACTIVE_TABSET): StatusBar refreshes without
  // a layout save or `layoutRevision` bump. FocusManager ignores it.
  const [focusRevision, setFocusRevision] = useState(0);
  const [editorStates, setEditorStates] = useState({}); // To store { editorId: { content: '', language: '' } }
  const [spreadsheetStates, setSpreadsheetStates] = useState({}); // To store { spreadsheetId: { data: [] } }
  // Top bar: transient launcher, hidden by default; Ctrl+T shows/focuses it
  // (arming single-key chords), Ctrl+T/Esc hides it.
  const [isTopBarVisible, setIsTopBarVisible] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false); // Command palette
  // Exit toasts — { id, name, exitCode }, oldest first.
  const [exitToasts, setExitToasts] = useState([]);
  const exitToastSeq = useRef(0);

  // Programmatic focus (alt+arrows) does not update flexlayout's active
  // tabset, so sync it here; returns null when already correct.
  const handleFocusChange = useCallback((componentId) => {
    const tabset = resolveFocusTabsetSync(model, componentId);
    if (tabset) {
      model.doAction(Actions.setActiveTabset(tabset.getId()));
    }
  }, [model]);

  // `layoutRevision` replaces a 1 s poll; listeners detach while modal open.
  const { registerFocusable, unregisterFocusable, requestFocus, focusComponent, focusFirstVisible, restoreLastFocus } = useFocusManager(model, layoutRevision, {
    shortcuts: settings.shortcuts,
    enabled: !settingsOpen && !paletteOpen,
    onFocusChange: handleFocusChange,
  });

  // Ctrl+T shows/focuses (arming chords) or hides and restores focus.
  const toggleTopBar = useCallback(() => {
    if (isTopBarVisible) {
      setIsTopBarVisible(false);
      restoreLastFocus();
    } else {
      setIsTopBarVisible(true);
    }
  }, [isTopBarVisible, restoreLastFocus]);

  // Pointer dismissal keeps focus where the click landed.
  const dismissTopBar = useCallback(() => {
    setIsTopBarVisible(false);
  }, []);

  // Launch focus once, when the model first appears; never on later swaps.
  useEffect(() => {
    if (!model || initialFocusDoneRef.current) return;
    initialFocusDoneRef.current = true;
    focusFirstVisible();
  }, [model, focusFirstVisible]);

  // Shared by startup load and preset apply: extract tab state, reseed
  // counters from tab ids, swap the model (old PTYs close).
  const applyLayoutJson = useCallback((loadedModelJson) => {
    // Older layouts lack the strip/splitter metrics; merge defaults back.
    loadedModelJson = withGlobalOptions(loadedModelJson);
    const newEditorStates = {};
    const newSpreadsheetStates = {};
    let maxTerm = 0;
    let maxEdit = 0;
    let maxSpreadsheet = 0;

    const processNodeConfig = (node) => {
      if (node.type === 'tab') { // In JSON, it's 'type', not getNodeType()
        // Capitalize legacy lowercase generic names ("terminal", "editor 2").
        if (typeof node.name === 'string') {
          node.name = capitalizeGenericTabName(node.name);
        }
        if (node.component === 'editor') {
          const editorId = node.id;
          // File-backed: language-only (content lives in the file; seeding
          // `content` would skip the mount read and blank the buffer).
          const seededState = editorStateForLayout(node.config);
          if (seededState) {
            newEditorStates[editorId] = seededState;
          }
          // Strip legacy dead file content from file-backed configs.
          if (node.config?.filePath && node.config.editorContent !== undefined) {
            delete node.config.editorContent;
          }
          // Counter from tab id, not name (file tabs are named after files).
          const num = parseInt(node.id?.split('-').pop());
          if (!isNaN(num) && num > maxEdit) maxEdit = num;

        } else if (node.component === 'terminal') {
          // Legacy tabs without the key become explicit OFF (not global default).
          node.config = normalizeTerminalHistoryConfig(node.config);
          // Counter from tab id, not the shell-based name.
          const num = parseInt(node.id?.split('-').pop());
          if (!isNaN(num) && num > maxTerm) maxTerm = num;
        } else if (node.component === 'spreadsheet') {
          const spreadsheetId = node.id;
          if (node.config && node.config.spreadsheetData !== undefined) {
            newSpreadsheetStates[spreadsheetId] = {
              data: normalizeSpreadsheetData(node.config.spreadsheetData)
            };
          }

          // Same id-based counter derivation.
          const num = parseInt(node.id?.split('-').pop());
          if (!isNaN(num) && num > maxSpreadsheet) maxSpreadsheet = num;
        }
      }
      if (node.children) {
        node.children.forEach(processNodeConfig);
      }
    };

    if (loadedModelJson.layout && loadedModelJson.layout.children) {
      loadedModelJson.layout.children.forEach(processNodeConfig);
    } else if (loadedModelJson.layout) { // Handle cases where layout might be a single tabset/tab
        processNodeConfig(loadedModelJson.layout)
    }


    setEditorStates(newEditorStates);
    editorStatesRef.current = newEditorStates;
    setSpreadsheetStates(newSpreadsheetStates);
    spreadsheetStatesRef.current = newSpreadsheetStates;
    spreadsheetJsonRef.current = Object.fromEntries(
      Object.entries(newSpreadsheetStates).map(([id, state]) => [id, JSON.stringify(state.data)])
    );
    // Layout swap replaces every tab: drop flags, re-recorded on mount.
    externalChangeRef.current = {};
    dirtyRef.current = {};
    setModel(Model.fromJson(loadedModelJson)); // Create the model instance for FlexLayout
    setLayoutLoadError(null);
    setLayoutGeneration((generation) => generation + 1);

    terminalCounterRef.current = maxTerm || 1;
    editorCounterRef.current = maxEdit || 1;
    spreadsheetCounterRef.current = maxSpreadsheet || 1;
    setTerminalCounter(maxTerm || 1);
    setEditorCounter(maxEdit || 1);
    setSpreadsheetCounter(maxSpreadsheet || 1);
  }, []);

  // Wait for settings: fresh-install fallback stamps `saveHistory`.
  // `ready` flips in a `finally`, so a failed load still proceeds
  // with the renderer defaults (OFF).
  useEffect(() => {
    if (!settingsReady) return;
    let cancelled = false;
    const loadLayout = async () => {
      if (window.electronAPI && window.electronAPI.loadLayout) {
        let result;
        try {
          result = await window.electronAPI.loadLayout();
        } catch (err) {
          if (!cancelled) {
            console.error('Error calling loadLayout:', err);
            setLayoutLoadError(err?.message || 'Failed to load the saved layout.');
          }
          return; // keep no model: a default would overwrite the stored layout
        }
        if (cancelled) return;
        const outcome = classifyLoadLayoutResult(result);
        if (outcome === 'stored') {
          console.log('Loaded layout from store:', result.layoutJson);
          applyLayoutJson(result.layoutJson);
          return;
        }
        if (outcome === 'error') {
          console.error('Failed to load layout:', result?.error);
          setLayoutLoadError(result?.error || 'Failed to load the saved layout.');
          return;
        }
        // 'no-stored': the backend confirmed nothing is stored.
      }
      // No saved layout: default (50/50, help-seeded editor).
      console.log('Using default layout');
      const editorStatesSeed = freshInstallEditorStates();
      setEditorStates(editorStatesSeed);
      editorStatesRef.current = editorStatesSeed;
      setModel(Model.fromJson(buildDefaultLayoutJson(
        DEFAULT_GLOBAL_OPTIONS,
        saveHistoryForNewTerminal(settings),
      )));
      terminalCounterRef.current = 1;
      editorCounterRef.current = 1;
      spreadsheetCounterRef.current = 1;
      setTerminalCounter(1);
      setEditorCounter(1);
    };
    loadLayout();
    return () => { cancelled = true; };
    // Once, when settings ready (fallback stamp needs them).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settingsReady]);

  // Shell id → name map (built-ins + custom) for tab naming and pickers.
  // A terminal created before this resolves falls back to "Terminal".
  useEffect(() => {
    let cancelled = false;
    const loadShells = async () => {
      if (!window.electronAPI?.getAvailableShells) return;
      try {
        const result = await window.electronAPI.getAvailableShells();
        if (cancelled) return;
        if (result?.success && Array.isArray(result.shells)) {
          const shells = result.shells.filter((shell) => shell?.id);
          const map = {};
          for (const shell of shells) {
            map[shell.id] = shell.name;
          }
          shellsNamesRef.current = map;
          // Palette builds one "New terminal · <shell>" command per shell.
          setAvailableShells(shells);
        }
      } catch (error) {
        console.error('Failed to load shell names for tab naming:', error);
      }
    };
    loadShells();
    window.addEventListener('shells-changed', loadShells);
    return () => {
      cancelled = true;
      window.removeEventListener('shells-changed', loadShells);
    };
  }, []);

  // Backfill file-backed tabs: helpText = full path, rename disabled.
  // Collect first, then act (doAction mutates the tree).
  useEffect(() => {
    if (!model) return;
    const patches = [];
    model.visitNodes((node) => {
      if (node.getType?.() !== 'tab' || node.getComponent?.() !== 'editor') return;
      const fp = node.getConfig?.()?.filePath;
      if (!fp) return;
      const patch = {};
      if (!node.getHelpText?.()) patch.helpText = fp;
      if (node.isEnableRename?.()) patch.enableRename = false;
      if (Object.keys(patch).length > 0) patches.push({ id: node.getId(), patch });
    });
    patches.forEach(({ id, patch }) => {
      model.doAction(Actions.updateNodeAttributes(id, patch));
    });
  }, [model]);

  // Split drops a fresh terminal beside the source tabset via `addNode`
  // (flexlayout has no addSplitToActiveNode). Defined before the keydown
  // effect: its dep array needs this binding during render.
  // Active-tabset cwd (backend-reported); null => spawn in home.
  const getTerminalCwd = async (terminalId) => {
    try {
      const res = await window.electronAPI.getTerminalCwd(terminalId);
      return res?.success ? (res.cwd ?? null) : null;
    } catch {
      return null;
    }
  };

  const getActiveTerminalCwd = async () => {
    const tabset = model?.getActiveTabset?.();
    const id = tabset?.getSelectedNode?.()?.getId?.();
    return id ? getTerminalCwd(id) : null;
  };

  // Current names of one component type, for free-suffix naming.
  const getComponentTabNames = (component) => {
    const names = new Set();
    model?.visitNodes?.((node) => {
      if (node.getType?.() === 'tab' && node.getComponent?.() === component) {
        const name = node.getName?.();
        if (name) names.add(name);
      }
    });
    return names;
  };

  // Shell-based base name; " 2" suffix only when the base is taken.
  // Absent shellId (backend default) falls back to "Terminal".
  const nextTerminalTabName = (shellId) => {
    const base = terminalTabBaseName(shellId, shellsNamesRef.current);
    return nextFreeSuffixedName(base, getComponentTabNames('terminal'));
  };

  // Dynamic tab names: rename terminal tabs from the shell's cwd on the
  // backend's change-only cwd push (no polling). Explicit user renames
  // (recorded in `handleModelChange` on RENAME_TAB) are sticky and are
  // never overwritten; for the rest, the last applied name plus the
  // auto-shape check in tabNaming decide whether a rename is
  // machine-generated. Reads refs only, so the subscription below
  // never resubscribes on re-renders.
  const dynamicTabNamesRef = useRef(new Map());
  const userRenamedTabsRef = useRef(new Set());
  // Real home dir for the dynamic-name `~`; null until fetched (or when
  // unavailable, in which case the shape fallback in tabNaming applies).
  const homeDirRef = useRef(null);
  const applyDynamicTabName = useCallback((terminalId, cwd) => {
    // A rename textbox is open: a model rename now would re-render
    // the tab and disturb the in-flight edit.
    if (typeof document !== 'undefined'
      && document.querySelector('.flexlayout__tab_button_textbox')) return;
    if (userRenamedTabsRef.current.has(terminalId)) return;
    const currentModel = modelRef.current;
    const node = currentModel?.getNodeById?.(terminalId);
    if (!node || node.getComponent?.() !== 'terminal') {
      dynamicTabNamesRef.current.delete(terminalId); // closed / stale id
      userRenamedTabsRef.current.delete(terminalId);
      return;
    }
    // Shell-less tabs name after the real default shell, not the
    // generic `Terminal` fallback; the available list is ordered
    // with the default first, mirroring the backend fallback.
    const shellId = node.getConfig?.()?.shellId
      ?? settingsRef.current?.defaultShell
      ?? availableShellsRef.current[0]?.id;
    const name = dynamicTerminalTabName(shellId, shellsNamesRef.current, cwd, homeDirRef.current);
    if (!name) return;
    const currentName = node.getName?.();
    if (currentName === name) {
      dynamicTabNamesRef.current.set(terminalId, name);
      return;
    }
    if (!dynamicTabNameDecision(
      currentName,
      dynamicTabNamesRef.current.get(terminalId),
      terminalTabBaseName(shellId, shellsNamesRef.current),
    )) return;
    dynamicTabNamesRef.current.set(terminalId, name);
    currentModel.doAction(Actions.updateNodeAttributes(terminalId, { name }));
  }, []);

  const dynamicTabNamesEnabled = settings?.dynamicTabNames === true;
  // Fallback for shell-less tabs, mirroring `applyDynamicTabName`. A scalar
  // dep (not the list/settings objects) re-runs the sweep only when the
  // resolved fallback actually changes — e.g. `null` → `bash` once the
  // shells list loads — so a first sweep that ran before that load does
  // not leave `Terminal:` names stale. The body reads refs, so the dep
  // is purely this trigger.
  const fallbackShellId = settings?.defaultShell ?? availableShells[0]?.id ?? null;
  useEffect(() => {
    if (!dynamicTabNamesEnabled) return;
    let cancelled = false;
    let unlisten;
    const start = async () => {
      // Real home first, so the sweep below (and every later push) sees
      // `~` only for the actual home; failure keeps the shape fallback.
      try {
        homeDirRef.current = await homeDir();
      } catch {
        homeDirRef.current = null;
      }
      if (cancelled) return;
      const maybePromise = window.electronAPI?.onTerminalCwdChanged?.((payload) => {
        const parsed = parseCwdChangedPayload(payload);
        if (parsed) applyDynamicTabName(parsed.terminalId, parsed.cwd);
      });
      if (maybePromise && typeof maybePromise.then === 'function') {
        maybePromise.then((fn) => {
          if (cancelled) fn?.();
          else unlisten = fn;
        }).catch(() => {
          // Stay silent; the one-shot sweep below still names open tabs.
        });
      }
      // One-shot sweep for already-open terminals: the push fires only on
      // change, so enabling mid-session would otherwise leave stale names
      // until the next `cd`.
      const nodes = [];
      modelRef.current?.visitNodes?.((node) => {
        if (node.getType?.() === 'tab' && node.getComponent?.() === 'terminal') {
          nodes.push(node.getId?.());
        }
      });
      for (const id of nodes) {
        if (cancelled || !id) continue;
        const cwd = await getTerminalCwd(id);
        if (!cancelled && cwd) applyDynamicTabName(id, cwd);
      }
    };
    void start();
    return () => {
      cancelled = true;
      unlisten?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dynamicTabNamesEnabled, applyDynamicTabName, fallbackShellId]);

  // `targetTerminalId` splits that terminal's tabset; omitted = active.
  // Shell: explicit shellId, then source tab config, then default.
  const addSplitTerminal = useCallback(async (shellId, targetTerminalId) => {
    if (!model) return;
    const targetNode = targetTerminalId ? model.getNodeById(targetTerminalId) : null;
    const activeTabset = targetNode?.getParent?.() ?? model.getActiveTabset();
    if (!activeTabset) return;
    // Splitting a maximized tabset is a no-op (invisible sibling);
    // guard before allocating an id or spawning.
    if (isTabsetMaximized(model, activeTabset.getId())) return;

    const terminalId = allocateTerminalId();
    const cwd = targetNode
      ? await getTerminalCwd(targetNode.getId())
      : await getActiveTerminalCwd();
    // Focus the new terminal once ready.
    requestFocus(terminalId);
    // Source shell: target node, else active tabset's selected tab.
    const sourceNode = targetNode ?? activeTabset.getSelectedNode?.() ?? null;
    const sourceShell = sourceNode?.getComponent?.() === 'terminal'
      ? sourceNode.getConfig?.()?.shellId
      : undefined;
    const shell = shellId ?? sourceShell ?? settings.defaultShell;

    const tab = {
      type: 'tab',
      name: nextTerminalTabName(shell),
      component: 'terminal',
      id: terminalId
    };
    // New terminals take the global default, not the source's flag.
    const config = { saveHistory: saveHistoryForNewTerminal(settings) };
    if (shell) config.shellId = shell;
    if (cwd) config.cwd = cwd;
    tab.config = config;

    model.doAction(
      Actions.addNode(tab, activeTabset.getId(), DockLocation.RIGHT, -1, true)
    );
  }, [model, settings, requestFocus, allocateTerminalId]);

  // Close the active tabset's selected node. Defined before keydown effect.
  const closeActiveTab = useCallback(() => {
    const tabset = model?.getActiveTabset?.();
    const node = tabset?.getSelectedNode?.();
    const id = node?.getId?.();
    if (!id) return;
    // Flagged/dirty editors and non-empty spreadsheets ask first
    // (same as the tab close button).
    if (isDirtyTab(node) || isExternallyModifiedTab(node) || isNonEmptySpreadsheetTab(node)) {
      void (async () => {
        const okToClose = await confirmTabClose(node);
        if (okToClose) handleTerminalProcessExit(id);
      })();
      return;
    }
    handleTerminalProcessExit(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model]);

  // Cycle within the active tabset only, wrapping. Defined before keydown.
  const cycleTab = useCallback((delta) => {
    const tabset = model?.getActiveTabset?.();
    if (!tabset) return;
    const tabs = tabset.getChildren?.() ?? [];
    if (tabs.length === 0) return;
    const current = tabset.getSelected?.() ?? -1;
    const next = cycleTabIndex(current, tabs.length, delta);
    const target = tabs[next];
    const targetId = target?.getId?.();
    if (targetId) {
      // SELECT_TAB funnel in handleModelChange focuses the target tab.
      model.doAction(Actions.selectTab(targetId));
    }
  }, [model]);

  // `getActiveTabset` is unset until a tab is added or clicked, so a
  // fresh model has no active tabset and `addTabToActiveTabSet` silently
  // returns undefined. Fall back to the first tabset in layout order.
  const addTabToActiveTabset = (tab) => {
    if (layoutRef.current?.addTabToActiveTabSet(tab)) return;
    const firstId = model ? collectTabsetIds(model)[0] : undefined;
    if (firstId) model.doAction(Actions.addNode(tab, firstId, DockLocation.CENTER, -1));
  };

  // Terminal-originated opens go to the next tabset cyclically; a single
  // tabset gets a new one split to the right.
  const addTabToNextTabset = (tab, sourceTerminalId) => {
    if (!model) {
      addTabToActiveTabset(tab);
      return;
    }
    const targetId = nextTabsetId(model, sourceTerminalId);
    if (targetId) {
      model.doAction(Actions.addNode(tab, targetId, DockLocation.CENTER, -1, true));
      return;
    }
    const sourceId = sourceTabsetId(model, sourceTerminalId);
    if (sourceId) {
      model.doAction(Actions.addNode(tab, sourceId, DockLocation.RIGHT, -1, true));
      return;
    }
    addTabToActiveTabset(tab);
  };

  // Open a file in a new file-backed editor tab (read failure toasts).
  // Config carries `filePath`; content stays out of the layout JSON.
  const openFilePathInEditor = useCallback(async (path, { line, sourceTerminalId, nextTabset } = {}) => {
    if (!path) return;
    const editorId = allocateEditorId();
    let res;
    try {
      res = await window.electronAPI.readTextFile(path);
    } catch (err) {
      showToast(fileBaseName(path), classifyReadError(err?.message ?? err));
      return;
    }
    if (!res?.success) {
      showToast(fileBaseName(path), classifyReadError(res?.error));
      return;
    }
    // Focus the new editor once Monaco is ready.
    requestFocus(editorId);
    const nextStates = {
      ...editorStatesRef.current,
      [editorId]: {
        ...(editorStatesRef.current[editorId] || {}),
        content: res.content ?? '',
        // Seed effective language so buildLayoutJson can persist it.
        language: languageForFileName(path) || 'plaintext',
        // CLI / Ctrl+click `:line` reveal: consumed once by
        // EditorComponent when Monaco becomes ready.
        pendingRevealLine: Number.isInteger(line) && line > 0 ? line : null,
      },
    };
    setEditorStates(nextStates);
    editorStatesRef.current = nextStates;

    const editorTab = {
      type: 'tab',
      name: fileBaseName(path),
      component: 'editor',
      id: editorId,
      // helpText renders as the tab's title; persisted with the layout.
      helpText: path,
      // Name is the file name, so rename is disabled for file-backed tabs.
      enableRename: false,
      config: { filePath: path },
    };
    if (nextTabset || sourceTerminalId) {
      addTabToNextTabset(editorTab, sourceTerminalId);
    } else {
      addTabToActiveTabset(editorTab);
    }
  }, [allocateEditorId, requestFocus, model]);

  // Native open dialog; read + tab creation in openFilePathInEditor.
  const openFileInEditor = useCallback(async () => {
    let selected;
    try {
      selected = await openNativeDialog({ title: 'Open file', multiple: false });
    } catch (e) {
      console.error('open dialog failed:', e);
      return;
    }
    const path = Array.isArray(selected) ? selected[0] : selected;
    if (!path) return;
    await openFilePathInEditor(path);
  }, [openFilePathInEditor]);

  // Global minimap setting (context menu + fab toggle identically).
  const toggleMinimap = useCallback(() => {
    applyPatch({ editorMinimap: !(settings.editorMinimap !== false) });
  }, [applyPatch, settings.editorMinimap]);

  // Global context-menu actions; per-tab actions register in EditorComponent.
  useEffect(() => {
    setEditorContextMenuGlobalActions({ openFile: openFileInEditor, toggleMinimap });
  }, [openFileInEditor, toggleMinimap]);

  // Save As: native dialog, write content, bind tab to the file.
  const saveAsInEditor = useCallback(async (editorId, content) => {
    const node = model?.getNodeById?.(editorId);
    let path;
    try {
      path = await saveNativeDialog({
        title: 'Save file',
        defaultPath: node?.getConfig?.()?.filePath,
      });
    } catch (e) {
      console.error('save dialog failed:', e);
      return;
    }
    if (!path) return;

    const res = await window.electronAPI.writeTextFile(path, content ?? '');
    if (!res?.success) {
      console.error('cannot save', path, res?.error);
      return;
    }

    const name = path.split(/[\\/]/).pop() || path;
    model?.doAction?.(Actions.updateNodeAttributes(editorId, {
      name,
      helpText: path,
      // Binding disables rename: name is the file name.
      enableRename: false,
      config: { ...(node?.getConfig?.() || {}), filePath: path },
    }));
  }, [model]);

  // Quake height: backend clamps/persists; patch local state only.
  const adjustQuakeHeight = useCallback(async (delta) => {
    try {
      const res = await window.electronAPI?.adjustQuakeHeight?.(delta);
      if (res?.success && typeof res.quakeHeightPercent === 'number') {
        applyLocalPatch({ quakeHeightPercent: res.quakeHeightPercent });
      } else if (res?.error) {
        console.error('adjustQuakeHeight:', res.error);
      }
    } catch (e) {
      console.error('adjustQuakeHeight:', e);
    }
  }, [applyLocalPatch]);

  // Capture-phase app shortcuts; stand down while modal/palette open.
  useEffect(() => {
    const handleKeyDown = (event) => {
      if (settingsOpen || paletteOpen) return;
      // Typing into a field is not a shortcut press.
      if (isTypingTarget(event.target) || isTypingTarget(document.activeElement)) return;
      // Top-bar chords: bare keys while the launcher has focus; checked
      // first so they never collide with modifier bindings.
      if (
        topBarRef.current &&
        topBarRef.current.contains(document.activeElement) &&
        !isTypingTarget(document.activeElement)
      ) {
        // Escape hides + restores focus (open shell menu eats the first).
        if (
          event.key === 'Escape' &&
          !event.ctrlKey && !event.shiftKey && !event.altKey && !event.metaKey
        ) {
          event.preventDefault();
          event.stopPropagation();
          setIsTopBarVisible(false);
          if (isTopBarVisible) restoreLastFocus();
          return;
        }
        const chordAction = matchesChord(event);
        if (chordAction) {
          event.preventDefault();
          event.stopPropagation();
          chordActionsRef.current[chordAction]?.();
          // Launcher closes behind the action.
          setIsTopBarVisible(false);
          return;
        }
      }
      if (matchesBinding(event, settings.shortcuts.toggleTopBar)) {
        event.preventDefault();
        event.stopPropagation();
        toggleTopBar();
      } else if (matchesBinding(event, settings.shortcuts.openSettings)) {
        event.preventDefault();
        event.stopPropagation();
        setSettingsOpen(true);
      } else if (matchesBinding(event, settings.shortcuts.openCommandPalette)) {
        event.preventDefault();
        event.stopPropagation();
        setPaletteOpen(true);
      } else if (matchesBinding(event, settings.shortcuts.splitTerminal)) {
        event.preventDefault();
        event.stopPropagation();
        addSplitTerminal();
      } else if (matchesBinding(event, settings.shortcuts.tabNext)) {
        event.preventDefault();
        event.stopPropagation();
        cycleTab(1);
      } else if (matchesBinding(event, settings.shortcuts.tabPrevious)) {
        event.preventDefault();
        event.stopPropagation();
        cycleTab(-1);
      } else if (matchesBinding(event, settings.shortcuts.quakeHeightUp)) {
        event.preventDefault();
        event.stopPropagation();
        adjustQuakeHeight(5);
      } else if (matchesBinding(event, settings.shortcuts.quakeHeightDown)) {
        event.preventDefault();
        event.stopPropagation();
        adjustQuakeHeight(-5);
      } else if (matchesBinding(event, settings.shortcuts.closeTab)) {
        event.preventDefault();
        event.stopPropagation();
        closeActiveTab();
      } else if (
        event.ctrlKey && !event.shiftKey && !event.altKey && !event.metaKey &&
        event.key.toLowerCase() === 'o'
      ) {
        event.preventDefault();
        event.stopPropagation();
        openFileInEditor();
      } else if (
        // Ctrl+S: registered handler decides (write back / Save As);
        // terminals pass through untouched.
        event.ctrlKey && !event.shiftKey && !event.altKey && !event.metaKey &&
        event.key.toLowerCase() === 's'
      ) {
        const node = model?.getActiveTabset?.()?.getSelectedNode?.();
        if (node?.getComponent?.() === 'editor') {
          event.preventDefault();
          event.stopPropagation();
          editorSaveHandlersRef.current[node.getId()]?.();
        }
      }
    };

    document.addEventListener('keydown', handleKeyDown, true);

    return () => {
      document.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [settings.shortcuts, settingsOpen, paletteOpen, addSplitTerminal, closeActiveTab, openFileInEditor, model, adjustQuakeHeight, cycleTab, isTopBarVisible, restoreLastFocus, toggleTopBar]);

  // Tray menu "Settings" (reachable while the launcher is hidden).
  useEffect(() => {
    let cancelled = false;
    let unlisten;
    listen('open-settings', () => {
      setSettingsOpen(true);
    }).then((fn) => {
      if (cancelled) fn();
      else unlisten = fn;
    });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  // Mirror native OS file drags into FlexLayout's drag engine (real paths,
  // drop zones, release position). Start synchronously on drag-enter;
  // the read runs in parallel as a validation gate. Created once.
  const fileDragControllerRef = useRef(null);
  if (!fileDragControllerRef.current) {
    fileDragControllerRef.current = createNativeFileDragController({
      readTextFile: (path) => window.electronAPI.readTextFile(path),
      allocateEditorId,
      seedEditorState: (editorId, path) => {
        // Language-only: EditorComponent does its own mount read.
        const nextStates = {
          ...editorStatesRef.current,
          [editorId]: { language: languageForFileName(path) || 'plaintext' },
        };
        editorStatesRef.current = nextStates;
        setEditorStates(nextStates);
      },
      removeEditorState: (editorId) => {
        if (!(editorId in editorStatesRef.current)) return;
        const nextStates = { ...editorStatesRef.current };
        delete nextStates[editorId];
        editorStatesRef.current = nextStates;
        setEditorStates(nextStates);
      },
      startDrag: (json, onDrop) => {
        if (!layoutRef.current) return false; // layout not mounted yet
        try {
          layoutRef.current.addTabWithDragAndDrop(undefined, json, onDrop);
          // Suppress HTML5 drag listeners while the native mirror owns it.
          suppressGlassDomDrag(DragDrop.instance);
          return true;
        } catch (e) {
          console.error('file drag start failed:', e);
          return false;
        }
      },
      synthesize: synthesizeMouse,
      cancelDrag: () => cancelMirroredDrag(DragDrop.instance),
      deleteTab: (editorId) => {
        // Direct model action (bypasses the close-confirm `onAction`):
        // a freshly dropped, unreadable file has no buffer worth keeping.
        // Guarded by existence — the user may have closed it already.
        const m = modelRef.current;
        if (m?.getNodeById?.(editorId)) m.doAction(Actions.deleteTab(editorId));
      },
      toast: (name, detail) => showToastRef.current?.(name, detail),
      requestFocus,
    });
  }

  const cssPosition = (event) =>
    toCssPosition(event?.payload?.position, window.devicePixelRatio || 1);

  const handleFileDragEnter = useCallback((event) => {
    fileDragControllerRef.current?.handleEnter({
      paths: event?.payload?.paths,
      position: cssPosition(event),
    });
  }, []);

  const handleFileDragOver = useCallback((event) => {
    fileDragControllerRef.current?.handleOver({ position: cssPosition(event) });
  }, []);

  const handleFileDragDrop = useCallback((event) => {
    fileDragControllerRef.current?.handleDrop({ position: cssPosition(event) });
  }, []);

  const handleFileDragLeave = useCallback(() => {
    fileDragControllerRef.current?.handleLeave();
  }, []);

  useEffect(() => {
    let cancelled = false;
    const unlistenFns = [];
    const register = (promise) => promise.then((fn) => {
      if (cancelled) fn();
      else unlistenFns.push(fn);
    });
    register(listen('tauri://drag-enter', handleFileDragEnter));
    register(listen('tauri://drag-over', handleFileDragOver));
    register(listen('tauri://drag-drop', handleFileDragDrop));
    register(listen('tauri://drag-leave', handleFileDragLeave));
    return () => {
      cancelled = true;
      unlistenFns.forEach((fn) => fn());
    };
  }, [handleFileDragEnter, handleFileDragOver, handleFileDragDrop, handleFileDragLeave]);

  const factory = node => {
    if (!model) return null; // Model might not be ready yet
    const component = node.getComponent();
    const id = node.getId();
    const config = node.getConfig();

    switch (component) {
      case 'terminal':
        return (
          <Suspense fallback={<div className="terminal-container" />}>
            <TerminalComponent
              key={id}
              terminalId={id}
              shellId={config?.shellId}
              initialCwd={config?.cwd}
              // Reactive flag: status-bar toggle re-renders without remounting.
              initialSaveHistory={config?.saveHistory}
              // Split is a no-op in a maximized tabset; factory re-runs per render.
              splitDisabled={isSplitBlocked(model, id)}
              onResize={(cols, rows) => handleTerminalResize(id, cols, rows)}
              onProcessExit={handleTerminalExitEvent}
              onSplitTerminal={() => addSplitTerminal(undefined, id)}
              onCloseTerminal={() => handleTerminalProcessExit(id)}
              // Same handler as the status-bar HST module.
              onToggleSaveHistory={handleToggleTerminalHistory}
              // Ctrl+click file paths / OSC 8 file:// links in the output;
              // lands in the next tabset after this terminal's tabset.
              onOpenFilePath={(path, line, sourceTerminalId) => openFilePathInEditor(path, { line: line ?? null, sourceTerminalId })}
              registerFocusable={registerFocusable}
              unregisterFocusable={unregisterFocusable}
            />
          </Suspense>
        );
      case 'editor':
        return (
          <Suspense fallback={<div className="editor-container" />}>
            <EditorComponent
              key={`${layoutGeneration}:${id}`}
              editorId={id}
              registerFocusable={registerFocusable}
              unregisterFocusable={unregisterFocusable}
              initialContent={editorStates[id]?.content}
              initialLanguage={editorStates[id]?.language}
              initialRevealLine={editorStates[id]?.pendingRevealLine ?? null}
              onContentChange={handleEditorContentChange}
              onLanguageChange={handleEditorLanguageChange}
              filePath={config?.filePath}
              registerSaveHandler={registerSaveHandler}
              registerEditorStatusBar={registerEditorStatusBar}
              notifyEditorStatusBar={notifyEditorStatusBar}
              onOpenFile={openFileInEditor}
              onSaveAs={saveAsInEditor}
              onExternalChange={handleExternalChange}
              onDirtyChange={handleDirtyChange}
            />
          </Suspense>
        );
      case 'spreadsheet':
        return (
          <Suspense fallback={<div className="spreadsheet-container" />}>
            <SpreadsheetComponent
              key={`${layoutGeneration}:${id}`}
              spreadsheetId={id}
              layoutRevision={layoutRevision}
              initialData={spreadsheetStates[id]?.data}
              onDataChange={handleSpreadsheetDataChange}
              registerFocusable={registerFocusable}
              unregisterFocusable={unregisterFocusable}
            />
          </Suspense>
        );
      default:
        return <div>Unknown component: {component}</div>;
    }
  };
  // HST toggle: flip `saveHistory` via updateNodeAttributes (saved
  // immediately); TerminalComponent reacts without remounting the PTY.
  const handleToggleTerminalHistory = (terminalId) => {
    if (!model) return;
    const node = model.getNodeById?.(terminalId);
    if (!node || node.getComponent?.() !== 'terminal') return;
    const config = terminalConfigWithSaveHistory(
      node.getConfig?.() || {},
      !effectiveSaveHistory(node.getConfig?.()),
    );
    model.doAction(Actions.updateNodeAttributes(terminalId, { config }));
  };

  const handleTerminalResize = (terminalId, cols, rows) => {
    if (window.electronAPI) {
      window.electronAPI.resizeTerminal(terminalId, cols, rows);
    }
  };

  const handleTerminalProcessExit = (terminalId) => {
    if (!model) return;
    const node = model.getNodeById(terminalId);
    if (node) {
      // Drop flags for the closing tab (editor unmounts; entries must not linger).
      delete externalChangeRef.current[terminalId];
      delete dirtyRef.current[terminalId];
      // Capture before delete; handleModelChange consumes it for focus.
      closeFocusRef.current = captureCloseFocusContext(model, terminalId);
      model.doAction(Actions.deleteTab(terminalId));
    }
  };

  // Renderer prompt for dirty/both closes: the native `confirm` dialog is
  // boolean only, so Save needs the three-choice modal. Resolves with
  // 'save' | 'discard' | 'cancel'.
  const showDirtyClosePrompt = (name, prompt) =>
    new Promise((resolve) => setDirtyClosePrompt({ name, prompt, resolve }));

  // Changed-on-disk close confirmation; dialog failure fails safe (false).
  const confirmExternalChangeClose = async (node) => {
    const name = node?.getName?.() || node?.getId?.() || 'the file';
    try {
      return await confirmNativeDialog(
        `"${name}" was changed on disk after this tab was opened.\n\n` +
        `The tab shows a stale view. Closing discards the current buffer; the ` +
        `newer file on disk is not modified. Close anyway?`,
        { title: 'File changed on disk', kind: 'warning', okLabel: 'Close tab', cancelLabel: 'Keep open' }
      );
    } catch (e) {
      console.error('close confirmation failed:', e);
      return false;
    }
  };

  // File-backed editor flagged as changed on disk.
  const isExternallyModifiedTab = (node) =>
    !!node && node.getComponent?.() === 'editor' && !!externalChangeRef.current[node.getId()];

  // File-backed editor with unsaved buffer changes.
  const isDirtyTab = (node) =>
    !!node && node.getComponent?.() === 'editor' && !!dirtyRef.current[node.getId()];

  // Close confirmation for dirty / changed-on-disk / both. 'external' has
  // no unsaved changes, so it keeps the binary native dialog (no Save);
  // dirty/both use the three-choice modal. Save runs the editor's
  // registered save handler (which itself confirms an overwrite for
  // 'both') and closes only when the write succeeds.
  const confirmEditorTabClose = async (node) => {
    const id = node?.getId?.();
    const prompt = resolveEditorClosePrompt(
      !!dirtyRef.current[id],
      !!externalChangeRef.current[id]
    );
    if (prompt === 'none') return true; // nothing to confirm
    if (prompt === 'external') return confirmExternalChangeClose(node);
    const name = node?.getName?.() || id || 'the file';
    let choice;
    try {
      choice = await showDirtyClosePrompt(name, prompt);
    } catch (e) {
      console.error('close confirmation failed:', e);
      return false; // fail safe — keep the tab open
    }
    let saveSucceeded = false;
    if (choice === 'save') {
      try {
        saveSucceeded = (await editorSaveHandlersRef.current[id]?.()) === true;
      } catch (e) {
        console.error('save on close failed:', id, e);
      }
    }
    return dirtyCloseAction(prompt, choice, saveSucceeded) === 'close';
  };

  // Spreadsheets have no file backing, so closing discards the workbook
  // itself. Read the ref `buildLayoutJson` saves from, not component state.
  const isNonEmptySpreadsheetTab = (node) =>
    !!node && node.getComponent?.() === 'spreadsheet' &&
    spreadsheetHasData(spreadsheetStatesRef.current[node.getId()]?.data);

  // Non-empty spreadsheet close confirmation; dialog failure fails safe.
  const confirmSpreadsheetTabClose = async (node) => {
    if (!isNonEmptySpreadsheetTab(node)) return true; // nothing to discard
    const id = node?.getId?.();
    const name = node?.getName?.() || id || 'the spreadsheet';
    try {
      return await confirmNativeDialog(
        `"${name}" contains workbook data.\n\n` +
        `Closing the tab discards it permanently; there is no file to reopen it from. Close anyway?`,
        { title: 'Discard workbook data?', kind: 'warning', okLabel: 'Close tab', cancelLabel: 'Keep open' }
      );
    } catch (e) {
      console.error('close confirmation failed:', e);
      return false; // fail safe — keep the tab open
    }
  };

  // Close confirmation dispatch: spreadsheets by contents, editors by flags.
  const confirmTabClose = (node) =>
    node?.getComponent?.() === 'spreadsheet'
      ? confirmSpreadsheetTabClose(node)
      : confirmEditorTabClose(node);

  // Tab close button goes through `onAction`; returning `undefined` cancels.
  // Dirty/flagged editors and non-empty spreadsheets confirm, then
  // re-dispatch directly (no re-entry).
  const handleLayoutAction = useCallback((action) => {
    if (action?.type === Actions.DELETE_TAB) {
      const id = action.data?.node;
      // Capture before flexlayout executes the delete (node gone by onModelChange).
      const captured = captureCloseFocusContext(model, id);
      closeFocusRef.current = captured;
      const node = model?.getNodeById?.(id);
      if (isDirtyTab(node) || isExternallyModifiedTab(node) || isNonEmptySpreadsheetTab(node)) {
        void (async () => {
          const okToClose = await confirmTabClose(node);
          if (okToClose) {
            delete externalChangeRef.current[id];
            delete dirtyRef.current[id];
            model?.doAction?.(action);
          } else if (closeFocusRef.current === captured) {
            // Cancelled: drop the capture (avoid stale consumption).
            closeFocusRef.current = null;
          }
        })();
        return undefined; // cancel — the confirmation decides
      }
    }
    return action;
    // Helpers read only refs/dialogs, so `model` is the only dep.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [model]);

  // Tab indicators: dirty = blue ●, changed-on-disk = amber ★; both can show.
  const iconFactory = useCallback((node) => {
    const dirty = isDirtyTab(node);
    const ext = isExternallyModifiedTab(node);
    const kind = node.getComponent?.();
    const kindIcon = TAB_KIND_ICONS[kind] ?? null;
    if (!kindIcon && !dirty && !ext) return null;
    return (
      <>
        {kindIcon && (
          <span className="tab-kind-icon" aria-hidden="true">
            {kindIcon}
          </span>
        )}
        {(dirty || ext) && (
          <span className="editor-tab-indicators">
            {dirty && (
              <span
                className="editor-tab-dirty-dot"
                role="img"
                aria-label="Unsaved changes — closing will discard them"
                title="Unsaved changes — closing will discard them"
              >
                <span aria-hidden="true">●</span>
              </span>
            )}
            {ext && (
              <span
                className="editor-tab-ext-star"
                role="img"
                aria-label="Changed on disk — the buffer may be stale"
                title="Changed on disk — the buffer may be stale"
              >
                <span aria-hidden="true">★</span>
              </span>
            )}
          </span>
        )}
      </>
    );
    // Helpers read only refs; tick re-render refreshes the indicators.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Dismiss one exit toast.
  const dismissExitToast = useCallback((toastId) => {
    setExitToasts((prev) => prev.filter((t) => t.id !== toastId));
  }, []);

  // Show a notification toast. `detail` is an explicit message — used for
  // non-exit notifications such as file-drop rejections. Exit toasts omit it
  // and ToastStack derives the detail from `exitCode` instead.
  const showToast = (name, detail) => {
    exitToastSeq.current += 1;
    setExitToasts((prev) => [
      ...prev.slice(-(MAX_TOASTS - 1)),
      { id: exitToastSeq.current, name, detail },
    ]);
  };
  // Keep the controller's toast adapter current (created once, above).
  useEffect(() => {
    showToastRef.current = showToast;
  });

  // Unexpected exit only (explicit closes suppress the event); toast
  // lives at app level, independent of tab removal.
  const handleTerminalExitEvent = (terminalId, exitCode) => {
    const name = model?.getNodeById(terminalId)?.getName?.() || terminalId;
    handleTerminalProcessExit(terminalId);
    exitToastSeq.current += 1;
    const toast = { id: exitToastSeq.current, name, exitCode };
    setExitToasts((prev) => [...prev.slice(-(MAX_TOASTS - 1)), toast]);
  };

  const addNewTerminal = async (shellId = null, explicitCwd = null, { nextTabset = false } = {}) => {
    // Inherit active cwd (explicit wins; null → home). CLI `nextTabset`
    // places the tab in the next tabset.
    const terminalId = allocateTerminalId();
    const cwd = explicitCwd || (await getActiveTerminalCwd());
    // Focus once ready.
    requestFocus(terminalId);

    const chosenShell = shellId || settings.defaultShell;
    const tab = {
      type: 'tab',
      name: nextTerminalTabName(chosenShell),
      component: 'terminal',
      id: terminalId
    };
    // `saveHistory` always stamped explicitly from the global default.
    const config = { saveHistory: saveHistoryForNewTerminal(settings) };
    if (chosenShell) config.shellId = chosenShell;
    if (cwd) config.cwd = cwd;
    tab.config = config;

    if (nextTabset) {
      addTabToNextTabset(tab, null);
    } else {
      addTabToActiveTabset(tab);
    }
  };

  const addNewEditor = () => {
    const editorId = allocateEditorId();
    // Focus once Monaco is ready.
    requestFocus(editorId);

    addTabToActiveTabset({
      type: 'tab',
      // Layout-derived name; id stays counter-based for uniqueness.
      name: nextGenericTabName('editor', getComponentTabNames('editor')),
      component: 'editor',
      id: editorId
    });
  };

  const addNewSpreadsheet = () => {
    const spreadsheetId = allocateSpreadsheetId();
    // Focus once ready.
    requestFocus(spreadsheetId);

    addTabToActiveTabset({
      type: 'tab',
      // Same layout-derived naming as the editor.
      name: nextGenericTabName('spreadsheet', getComponentTabNames('spreadsheet')),
      component: 'spreadsheet',
      id: spreadsheetId
    });
  };

  // CLI open requests queue in the backend; drain on mount, on each ping,
  // and on first readiness. `takePendingOpens` is idempotent. Refs keep
  // the mount-once effect calling the freshest handlers.
  const handlePendingOpensRef = useRef(null);
  handlePendingOpensRef.current = async () => {
    // Gate on readiness: no tabset / null layout before model + settings.
    if (!modelRef.current || !settingsReadyRef.current) return;
    let res;
    try {
      res = await window.electronAPI.takePendingOpens();
    } catch (e) {
      console.warn('CLI: takePendingOpens failed:', e);
      return;
    }
    for (const request of res?.requests ?? []) {
      try {
        // `fromInside` (inherited FLEXTERM_BIN) → next tabset, else active.
        const nextTabset = request.fromInside === true;
        if (request.kind === 'file') {
          await openFilePathInEditor(request.path, { line: request.line ?? null, nextTabset });
        } else if (request.kind === 'terminal') {
          await addNewTerminal(request.shell ?? null, request.cwd, { nextTabset });
        } else if (request.kind === 'error') {
          showToast('flexterm', request.message);
        }
      } catch (e) {
        console.warn('CLI: open request failed, continuing:', e);
      }
    }
  };
  useEffect(() => {
    let cancelled = false;
    let unlisten;
    const drain = () => { if (!cancelled) handlePendingOpensRef.current?.(); };
    drain();
    listen('flexterm-open-requests', drain).then((fn) => {
      if (cancelled) fn();
      else unlisten = fn;
    });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);
  // Re-drain when readiness first arrives (mount drain may have been early).
  const cliReadyRef = useRef(false);
  useEffect(() => {
    const ready = Boolean(settingsReady && model);
    if (ready && !cliReadyRef.current) {
      cliReadyRef.current = true;
      handlePendingOpensRef.current?.();
    } else if (!ready) {
      cliReadyRef.current = false;
    }
  }, [settingsReady, model]);

  // Launch actions dismiss the launcher; the new component takes focus.
  const handleTopBarAddComponent = (componentType) => {
    setIsTopBarVisible(false);
    if (componentType === 'terminal') addNewTerminal();
    else if (componentType === 'editor') addNewEditor();
    else if (componentType === 'spreadsheet') addNewSpreadsheet();
  };

  const handleTopBarAddShell = (shell) => {
    setIsTopBarVisible(false);
    addNewTerminal(shell.id);
  };

  const handleTopBarOpenSettings = () => {
    setIsTopBarVisible(false);
    setSettingsOpen(true);
  };

  // Click-to-add / drag-to-place via FlexLayout's mouse drag engine
  // (HTML5 drag is unavailable with native drag-drop). Hand off only
  // past the 5px threshold; a mouseup before that is a click.
  const cancelDeferredDrag = () => {
    const pending = deferredDragRef.current;
    if (!pending) return;
    deferredDragRef.current = null;
    document.removeEventListener('mousemove', pending.onMouseMove);
    document.removeEventListener('mouseup', pending.onMouseUp);
  };

  const startDeferredDrag = (e, buildDrag, onClickAction) => {
    if (e.button !== 0) return; // left button only; let right/middle behave normally
    // Suppress default mousedown so no text selection / native drag starts.
    e.preventDefault();
    cancelDeferredDrag(); // a new mousedown supersedes any pending drag
    const startX = e.clientX;
    const startY = e.clientY;

    const onMouseMove = (moveEvent) => {
      if (!deferredDragRef.current) return;
      if (Math.abs(startX - moveEvent.clientX) > 5 || Math.abs(startY - moveEvent.clientY) > 5) {
        cancelDeferredDrag();
        const { json, onDrop } = buildDrag();
        layoutRef.current?.addTabWithDragAndDrop(undefined, json, onDrop);
      }
    };

    const onMouseUp = () => {
      if (!deferredDragRef.current) return; // drag already started; FlexLayout owns it
      cancelDeferredDrag();
      onClickAction?.();
    };

    deferredDragRef.current = { startX, startY, onMouseMove, onMouseUp };
    document.addEventListener('mousemove', onMouseMove);
    document.addEventListener('mouseup', onMouseUp);
  };

  // Drag tab JSON mirrors the click paths; name computed at drag start.
  const buildComponentDragJson = (componentType) => {
    let json;
    if (componentType === 'terminal') {
      json = {
        type: 'tab',
        name: nextTerminalTabName(settings.defaultShell),
        component: 'terminal',
        id: allocateTerminalId(),
      };
      json.config = { saveHistory: saveHistoryForNewTerminal(settings) };
      if (settings.defaultShell) {
        json.config.shellId = settings.defaultShell;
      }
    } else if (componentType === 'editor') {
      json = {
        type: 'tab',
        name: nextGenericTabName('editor', getComponentTabNames('editor')),
        component: 'editor',
        id: allocateEditorId(),
      };
    } else {
      json = {
        type: 'tab',
        name: nextGenericTabName('spreadsheet', getComponentTabNames('spreadsheet')),
        component: 'spreadsheet',
        id: allocateSpreadsheetId(),
      };
    }
    return {
      json,
      onDrop: (node) => {
        // Focus the dropped component once ready (undefined = cancelled).
        if (node?.getId?.()) {
          requestFocus(node.getId());
          setIsTopBarVisible(false);
        }
      },
    };
  };

  // Shell entry drag: a terminal tab bound to the dragged shell.
  const buildShellDragJson = (shell) => {
    return {
      json: {
        type: 'tab',
        name: nextTerminalTabName(shell.id),
        component: 'terminal',
        id: allocateTerminalId(),
        config: terminalConfigWithSaveHistory({ shellId: shell.id }, saveHistoryForNewTerminal(settings)),
      },
      onDrop: (node) => {
        if (node?.getId?.()) {
          requestFocus(node.getId());
          setIsTopBarVisible(false);
        }
      },
    };
  };

  const handleComponentMouseDown = (componentType, e) => {
    startDeferredDrag(
      e,
      () => buildComponentDragJson(componentType),
      () => handleTopBarAddComponent(componentType)
    );
  };

  const handleShellMouseDown = (shell, e) => {
    // Click opens a terminal with that shell; drag still places a split.
    startDeferredDrag(e, () => buildShellDragJson(shell), () => handleTopBarAddShell(shell));
  };

  // Chord actions via ref (assigned after handlers exist; effect reads ref).
  chordActionsRef.current = {
    newTerminal: addNewTerminal,
    newEditor: addNewEditor,
    newSpreadsheet: addNewSpreadsheet,
    splitTerminal: addSplitTerminal,
    openSettings: () => setSettingsOpen(true),
    openCommandPalette: () => setPaletteOpen(true),
  };

  // Palette entries rebuilt each render; tab jumps reuse `selectTab`
  // (handleModelChange focuses the target through the shared funnel).
  const collectTabJumps = () => {
    const jumps = [];
    model?.visitNodes?.((node) => {
      if (node.getType?.() !== 'tab') return;
      const id = node.getId?.();
      if (!id) return;
      const name = node.getName?.() || id;
      jumps.push({
        id: `jump-${id}`,
        label: `Jump to: ${name}`,
        run: () => {
          // SELECT_TAB model change focuses the target; no explicit focus.
          model.doAction(Actions.selectTab(id));
        },
      });
    });
    return jumps;
  };

  // Omit Split while the active tabset is maximized (a no-op there);
  // per-render so it tracks live maximize state.
  const splitBlocked = isTabsetMaximized(model, model?.getActiveTabset?.()?.getId?.());

  const paletteCommands = [
    ...collectTabJumps(),
    {
      id: 'toggle-top-bar',
      label: 'Toggle launch panel',
      run: () => toggleTopBar(),
    },
    { id: 'open-settings', label: 'Open settings', run: () => setSettingsOpen(true) },
    { id: 'new-terminal', label: 'New terminal', run: () => addNewTerminal() },
    // One creation command per available shell (TopBar picker has the same list).
    ...availableShells.map((shell) => ({
      id: `new-terminal-${shell.id}`,
      label: `New terminal · ${shell.name}`,
      run: () => addNewTerminal(shell.id),
    })),
    // Omitted while maximized; reappears on restore.
    ...(splitBlocked ? [] : [
      { id: 'split-terminal', label: 'Split terminal', run: () => addSplitTerminal() },
    ]),
    { id: 'close-tab', label: 'Close tab', run: () => closeActiveTab() },
    { id: 'new-editor', label: 'New editor', run: () => addNewEditor() },
    { id: 'open-file', label: 'Open file…', run: () => openFileInEditor() },
    { id: 'new-spreadsheet', label: 'New spreadsheet', run: () => addNewSpreadsheet() },
    // Single guarded quit path (dirty prompt + flush + `confirm_app_close`).
    {
      id: 'quit',
      label: 'Quit',
      run: () => requestQuitRef.current?.(),
    },
  ];

  // Keystroke updates debounce into a trailing 250 ms save; structural
  // changes save immediately. Pending saves flush on unmount / pagehide.
  const saveTimerRef = useRef(null);
  const saveNowRef = useRef(null);
  const flushPendingSaveRef = useRef(null);

  const buildLayoutJson = useCallback((currentModel) => {
    const jsonOutput = currentModel.toJson();

    const updateNodeInJson = (nodeJson) => {
      if (nodeJson.type === 'tab') {
        if (nodeJson.component === 'editor') {
          const editorState = editorStatesRef.current[nodeJson.id];
          // File-backed: language only (content lives in the file); legacy
          // `editorContent` stripped. In-memory keeps content + language.
          const nextConfig = editorConfigForLayout(nodeJson.config, editorState);
          if (nextConfig !== undefined) {
            nodeJson.config = nextConfig;
          }
        } else if (nodeJson.component === 'spreadsheet') {
          const spreadsheetState = spreadsheetStatesRef.current[nodeJson.id];
          if (spreadsheetState) {
            nodeJson.config = {
              ...(nodeJson.config || {}),
              spreadsheetData: spreadsheetState.data
            };
          }
        }
      }
      if (nodeJson.children) {
        nodeJson.children.forEach(updateNodeInJson);
      }
    };

    if (jsonOutput.layout && jsonOutput.layout.children) {
      jsonOutput.layout.children.forEach(updateNodeInJson);
    } else if (jsonOutput.layout) {
      updateNodeInJson(jsonOutput.layout);
    }
    // Re-apply global options (an empty `global: {}` would drop them).
    return withGlobalOptions(jsonOutput);
  }, []);

  const saveNow = useCallback(async () => {
    if (!model || !window.electronAPI?.saveLayout) return;
    try {
      await window.electronAPI.saveLayout(buildLayoutJson(model));
    } catch (e) {
      console.error('Layout save failed:', e);
    }
  }, [model, buildLayoutJson]);

  // Presets: save snapshots current layout; apply swaps the model and
  // persists it (a pure `setModel` swap triggers no onModelChange).
  // Duplicate names overwrite. Old terminals close with the swap.
  const handleSavePreset = useCallback(async (name) => {
    if (!model || !window.electronAPI?.savePreset) {
      return { ok: false, error: 'No layout available' };
    }
    const res = await window.electronAPI.savePreset(name, buildLayoutJson(model));
    return res?.success ? { ok: true } : { ok: false, error: res?.error ?? 'Save failed' };
  }, [model, buildLayoutJson]);

  // Shared dirty guard: prompt per dirty editor; any cancel aborts all.
  const confirmDiscardDirtyTabs = async () => {
    for (const editorId of dirtyEditorIds(dirtyRef.current)) {
      const node = modelRef.current?.getNodeById?.(editorId);
      if (node && !(await confirmEditorTabClose(node))) return false;
    }
    return true;
  };

  // Preset apply replaces the whole layout, so a non-empty spreadsheet
  // loses its workbook the same way a dirty editor loses its buffer.
  // Live model nodes only: closed tabs leave stale entries in the ref.
  const confirmDiscardSpreadsheetTabs = async () => {
    const nodes = [];
    modelRef.current?.visitNodes?.((node) => {
      if (node.getType?.() === 'tab' && isNonEmptySpreadsheetTab(node)) nodes.push(node);
    });
    for (const node of nodes) {
      if (!(await confirmSpreadsheetTabClose(node))) return false;
    }
    return true;
  };

  const handleApplyPreset = useCallback(async (layoutJson) => {
    if (!(await confirmDiscardDirtyTabs())) return false;
    if (!(await confirmDiscardSpreadsheetTabs())) return false;
    await flushPendingSaveRef.current?.();
    applyLayoutJson(layoutJson);
    // Same global-option merge as the autosave path.
    window.electronAPI?.saveLayout?.(withGlobalOptions(layoutJson));
    return true;
  }, [applyLayoutJson]);

  // Latest `saveNow` for stable timer/pagehide callbacks.
  useEffect(() => {
    saveNowRef.current = saveNow;
  }, [saveNow]);

  const scheduleSave = useCallback(() => {
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => {
      saveTimerRef.current = null;
      saveNowRef.current?.();
    }, 250);
  }, []);

  const flushPendingSave = useCallback(async () => {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    await saveNowRef.current?.();
  }, []);

  useEffect(() => {
    flushPendingSaveRef.current = flushPendingSave;
  }, [flushPendingSave]);

  // Single guarded close path (palette Quit + `app-close-requested`):
  // prompt per dirty editor, flush, then confirm with the backend.
  // In-flight flag collapses concurrent requests; `closeConfirmedRef`
  // skips straight to confirming on re-emit.
  const quitInFlightRef = useRef(false);
  const closeConfirmedRef = useRef(false);
  const confirmCloseWithBackend = async () => {
    try {
      const res = await invoke('confirm_app_close');
      if (res?.success === false) throw new Error(res?.error || 'confirm_app_close failed');
      return true;
    } catch {
      // Fallback if the backend command is absent.
      await window.electronAPI?.windowControl?.('close');
      return false;
    }
  };
  const requestAppQuit = async () => {
    if (quitInFlightRef.current) return;
    quitInFlightRef.current = true;
    try {
      if (closeConfirmedRef.current) {
        await confirmCloseWithBackend();
        return;
      }
      if (!(await confirmDiscardDirtyTabs())) return;
      await flushPendingSave();
      closeConfirmedRef.current = true;
      await confirmCloseWithBackend();
    } finally {
      quitInFlightRef.current = false;
    }
  };
  requestQuitRef.current = requestAppQuit;

  // Native close is prevented; confirming here actually closes.
  useEffect(() => {
    let cancelled = false;
    let unlisten;
    listen('app-close-requested', () => {
      if (!cancelled) requestQuitRef.current?.();
    }).then((fn) => {
      if (cancelled) fn();
      else unlisten = fn;
    });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  useEffect(() => {
    window.addEventListener('pagehide', flushPendingSave);
    return () => {
      window.removeEventListener('pagehide', flushPendingSave);
      flushPendingSave();
    };
  }, [flushPendingSave]);

  // Last-resort guard for webview closes bypassing the intercept.
  useEffect(() => {
    const onBeforeUnload = (event) => {
      if (dirtyEditorIds(dirtyRef.current).length > 0) {
        event.preventDefault();
        event.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, []);

  const handleModelChange = (newModel, action) => {
    // SET_ACTIVE_TABSET is focus-only (not serialised): bump
    // `focusRevision` for the status bar, skip save + `layoutRevision`.
    if (isFocusOnlyModelChange(action, Actions.SET_ACTIVE_TABSET)) {
      setFocusRevision((prev) => prev + 1);
      return;
    }
    // User rename: mark the tab sticky so dynamic naming never
    // overwrites it, even if the new name looks machine-generated.
    if (action?.type === Actions.RENAME_TAB && action?.data?.node) {
      userRenamedTabsRef.current.add(action.data.node);
    }
    // Delete: focus the tab flexlayout revealed, or fall back to a
    // remaining component when the tabset emptied. Both close paths
    // funnel here.
    if (action?.type === Actions.DELETE_TAB) {
      const ctx = closeFocusRef.current;
      closeFocusRef.current = null;
      const targetId = resolveCloseFocusTarget(newModel, ctx);
      if (targetId) {
        focusComponent(targetId);
        handleFocusChange(targetId);
      }
    }
    // Select: focus the component in the selected tab (click, Ctrl+Tab,
    // palette Jump all dispatch `selectTab` — single funnel).
    if (action?.type === Actions.SELECT_TAB) {
      const targetId = resolveTabFocusTarget(newModel, action);
      if (targetId) {
        focusComponent(targetId);
      }
    }
    // Drag-move: flexlayout mutates selection/tabset inside its drop
    // handler (no SELECT_TAB), so focus the moved component here.
    if (action?.type === Actions.MOVE_NODE) {
      const targetId = resolveMoveFocusTarget(newModel, action);
      if (targetId) {
        focusComponent(targetId);
        handleFocusChange(targetId);
      }
    }
    // Maximize/restore: field mutations, no SELECT_TAB; focus the
    // toggled tabset's selected tab in both directions.
    if (action?.type === Actions.MAXIMIZE_TOGGLE) {
      const targetId = resolveMaximizeFocusTarget(newModel, action);
      if (targetId) {
        focusComponent(targetId);
        handleFocusChange(targetId);
      }
    }
    // Structural change: save immediately.
    if (model && window.electronAPI && window.electronAPI.saveLayout) {
      window.electronAPI.saveLayout(buildLayoutJson(newModel));
    }

    setLayoutRevision(prevRevision => prevRevision + 1);
  };

  const handleEditorContentChange = (editorId, content) => {
    // File-backed tabs keep content in the file; no save per keystroke.
    if (model?.getNodeById(editorId)?.getConfig?.()?.filePath) return;
    // Ref only: state is read solely at mount; re-rendering would re-feed
    // stale content. `buildLayoutJson` reads the ref at save flush time.
    editorStatesRef.current = {
      ...editorStatesRef.current,
      [editorId]: {
        ...(editorStatesRef.current[editorId] || { language: 'javascript' }), // Default language if new
        content
      }
    };
    scheduleSave();
  };

  const handleEditorLanguageChange = (editorId, language) => {
    // Base on the ref (keystrokes don't update state). Never fabricate
    // `content`: file-backed entries are language-only, and an empty
    // default would wipe the live buffer. Persisted as `editorLanguage`.
    const newEditorStates = {
      ...editorStatesRef.current,
      [editorId]: mergeLanguageState(editorStatesRef.current[editorId], language),
    };
    setEditorStates(newEditorStates);
    editorStatesRef.current = newEditorStates;
    scheduleSave();
  };

  const handleSpreadsheetDataChange = useCallback((spreadsheetId, data) => {
    const normalizedData = normalizeSpreadsheetData(data);
    const previousData = spreadsheetStatesRef.current[spreadsheetId]?.data;
    if (previousData === normalizedData) {
      return;
    }

    // Compare against cached JSON; stringify previous once if uncached.
    const cachedJson = spreadsheetJsonRef.current[spreadsheetId];
    const previousJson = cachedJson ?? (previousData ? JSON.stringify(previousData) : '');
    const nextJson = JSON.stringify(normalizedData);
    if (previousJson === nextJson) {
      return;
    }

    spreadsheetStatesRef.current = {
      ...spreadsheetStatesRef.current,
      [spreadsheetId]: {
        data: normalizedData
      }
    };
    spreadsheetJsonRef.current = {
      ...spreadsheetJsonRef.current,
      [spreadsheetId]: nextJson
    };

    scheduleSave();
  }, [scheduleSave]);

  return (
    <div className="app">
      {isTopBarVisible && (
        <Suspense fallback={null}>
          <TopBar
            shells={availableShells}
            onComponentMouseDown={handleComponentMouseDown}
            onAddComponent={handleTopBarAddComponent}
            onShellMouseDown={handleShellMouseDown}
            onAddShell={handleTopBarAddShell}
            onOpenSettings={handleTopBarOpenSettings}
            onDismiss={dismissTopBar}
            containerRef={topBarRef}
          />
        </Suspense>
      )}
      <div className="workspace-frame">
        {layoutLoadError && !model && (
          <div className="layout-load-error" role="alert" style={{ padding: 16 }}>
            Failed to load the saved layout: {layoutLoadError}
          </div>
        )}
        <div className="layout-container">
          {model && (
            <Layout
              ref={layoutRef}
              model={model}
              factory={factory}
              onModelChange={handleModelChange}
              iconFactory={iconFactory}
              icons={LAYOUT_ICONS}
              onAction={handleLayoutAction}
            />
          )}
        </div>
        {/* Lazy; `layoutRevision`/`focusRevision` refresh it on structural
            and focus-only changes respectively. */}
        <Suspense fallback={<footer className="status-bar" aria-label="Status bar" />}>
          <StatusBar
            model={model}
            dirtyTick={dirtyTick}
            isEditorDirty={isEditorDirty}
            layoutRevision={layoutRevision}
            focusRevision={focusRevision}
            onToggleSaveHistory={handleToggleTerminalHistory}
            editorStatusBar={editorStatusBarRef.current}
            editorStatusBarVersion={editorStatusBarVersion}
          />
        </Suspense>
      </div>
      {settingsOpen && (
        <Suspense fallback={null}>
          <SettingsModal
            open={settingsOpen}
            onClose={() => setSettingsOpen(false)}
            onSavePreset={handleSavePreset}
            onApplyPreset={handleApplyPreset}
          />
        </Suspense>
      )}
      {/* Always mounted (null while closed) so the chunk is warm. */}
      <Suspense fallback={null}>
        <CommandPalette
          open={paletteOpen}
          onClose={() => setPaletteOpen(false)}
          commands={paletteCommands}
        />
      </Suspense>
      <ToastStack toasts={exitToasts} onDismiss={dismissExitToast} />
      {dirtyClosePrompt && (
        <DirtyCloseModal
          name={dirtyClosePrompt.name}
          prompt={dirtyClosePrompt.prompt}
          onChoice={(choice) => {
            const { resolve } = dirtyClosePrompt;
            setDirtyClosePrompt(null);
            resolve(choice);
          }}
        />
      )}
    </div>
  );
};

export default App;
