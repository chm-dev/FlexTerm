import React, { useState, useRef, useEffect } from 'react';
import Editor, { loader } from '@monaco-editor/react';
import * as monaco from 'monaco-editor';
// Trims the navigation group from the context menu; patches MenuRegistry
// before any editor/menu is built.
import '../platform/monacoContextMenuTrimPatch.js';
// Registers fab-menu items as Monaco context-menu actions (wired below).
import '../platform/editorContextMenuActions.js';
import {
  FILE_BACKED_CONTEXT_KEY,
  registerEditorContext,
  unregisterEditorContext,
} from '../platform/editorContextMenu.js';
import { editor_bg, editor_fg, editor_line_highlight } from '../scss/colors.module.scss';
import { useSettings } from '../hooks/useSettings.jsx';
import {
  Copy,
  FolderOpen,
  Globe,
  Map,
  MoreHorizontal,
  Save,
} from 'lucide-react';
// External-change detection: mtime comparison + push-event helpers.
import {
  isExternallyModified,
  isFileMtimeEventForPath,
  mtimeBaselineFromWatchResult,
  replayPendingEvent,
} from '../platform/fileChangeDetection.js';
import { isBufferDirty, initialDirtyBaseline } from '../platform/dirtyBuffer.js';
import { shouldSyncInitialContent } from '../platform/initialContentSync.js';
import { needsInitialFileRead, shouldMountEditor, shouldRegisterSaveHandler } from '../platform/editorLoading.js';
// Reveal tooltip wording is platform-dependent (Explorer / File Manager).
import { revealFileLabel } from '../platform/explorerPath.js';
import { fileBaseName } from '../platform/fileDrop.js';
import { editorLanguageOptions, languageForFileName } from '../platform/editorLanguage.js';
import { GENERIC_EDITOR_INITIAL_CONTENT } from '../platform/editorDefaults';
import { focusFirstMenuItem, handleMenuKeyDown } from '../platform/menuKeyboard.js';
import { confirm as confirmNativeDialog } from '@tauri-apps/plugin-dialog';

// Display names for the language dropdown; the stored ids stay lowercase.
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

// No-op blob worker: real worker bundles serve as HTML (404) in Vite dev.
const _noopWorkerUrl = URL.createObjectURL(new Blob([''], { type: 'application/javascript' }));
self.MonacoEnvironment = {
  getWorker: () => new Worker(_noopWorkerUrl),
};

// Local bundle, not CDN: numeral.js detects `window.define.amd` and clashes.
loader.config({ monaco });

// Every id the extension map can produce, so restored languages stay selectable.
const EDITOR_LANGUAGES = editorLanguageOptions();

const EditorComponent = ({
  editorId,
  registerFocusable,
  unregisterFocusable,
  initialContent,
  onContentChange,
  initialLanguage,
  // 1-based line to center once Monaco is ready.
  initialRevealLine,
  onLanguageChange,
  // File-backed tab: content lives in the file, not the layout JSON.
  filePath,
  registerSaveHandler,
  onOpenFile,
  onSaveAs,
  // Reports mtime-divergence flag; App owns star + close confirmation.
  onExternalChange,
  // Reports buffer-vs-baseline dirty state; App owns star + confirmation.
  onDirtyChange
}) => {
  const [code, setCode] = useState(initialContent !== undefined ? initialContent : GENERIC_EDITOR_INITIAL_CONTENT);
  const [language, setLanguage] = useState(initialLanguage || 'javascript');
  // Defer <Editor> mount until the initial read settles: a post-mount
  // `value` change is an undoable edit, so mounting empty first would
  // put the file load on the undo stack. True when no read is required.
  const [initialReadDone, setInitialReadDone] = useState(
    () => !needsInitialFileRead({ filePath, initialContent })
  );
  // Failed initial read: mount read-only, no save handler.
  const [initialReadFailed, setInitialReadFailed] = useState(false);
  // Tabs that started in-memory never re-read after a Save As binds one.
  const startedInMemoryRef = useRef(!filePath);
  // Save As snapshot; rebind baselines from it, not the live buffer.
  const pendingSaveAsContentRef = useRef(null);
  // `onMount` fires outside render; this state re-runs registration once
  // the editor instance exists (refs alone never re-render).
  const [isEditorReady, setIsEditorReady] = useState(false);
  const { settings, applyPatch } = useSettings();
  const minimapEnabled = settings.editorMinimap !== false;
  const editorRef = useRef(null);
  // Context key hiding "Open File location" for in-memory tabs; ref so
  // rebinds update it without re-creating.
  const fileBackedKeyRef = useRef(null);
  // Container ref for the already-focused containment check (editorRef
  // holds the Monaco instance, not a DOM node).
  const containerRef = useRef(null);
  const codeRef = useRef(code);
  const initialLanguageRef = useRef(initialLanguage);
  const [fileMenuOpen, setFileMenuOpen] = useState(false);
  const fileMenuRef = useRef(null);
  const fileMenuListRef = useRef(null);
  const fabToggleRef = useRef(null);
  // One-shot: only a fresh open focuses the first item.
  const fileMenuShouldFocusRef = useRef(false);

  // Keyboard dismissal restores focus to the toggle; mouse closes do not.
  const closeFileMenu = (restoreFocus = false) => {
    setFileMenuOpen(false);
    if (restoreFocus) fabToggleRef.current?.focus();
  };
  const toggleFileMenu = () => {
    if (fileMenuOpen) {
      closeFileMenu(true);
      return;
    }
    fileMenuShouldFocusRef.current = true;
    setFileMenuOpen(true);
  };

  useEffect(() => {
    if (!fileMenuOpen || !fileMenuShouldFocusRef.current) return;
    fileMenuShouldFocusRef.current = false;
    focusFirstMenuItem(fileMenuListRef.current);
  }, [fileMenuOpen]);

  useEffect(() => {
    if (!fileMenuOpen) return undefined;
    const onKeyDown = (event) => {
      if (event.key === 'Escape') closeFileMenu(true);
    };
    document.addEventListener('keydown', onKeyDown, true);
    return () => document.removeEventListener('keydown', onKeyDown, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fileMenuOpen]);
  // Mirror of the last reported flag: saveFile must consult it locally,
  // since App's copy is not reachable from the save path.
  const externalChangeRef = useRef(false);
  // Load/save mtime baseline; events diverge => external change. null = unknown.
  const baselineMtimeRef = useRef(null);
  // Watch gate: `epoch` invalidates stale paths; gated events stash
  // (latest wins) and replay once the baseline lands, avoiding false flags.
  const watchRef = useRef({ epoch: 0, baselineReady: false, saving: false, pendingMtimeMs: null });
  // Load/save baseline; exact compare (undo back to original clears flag).
  // File-backed only; in-memory content auto-persists, so no unsaved state.
  const baselineContentRef = useRef(initialDirtyBaseline(filePath, initialContent));
  // Fire on transition only, so keystroke streams do not churn the parent.
  const lastDirtyReportedRef = useRef(false);
  // Rebind effect fires only on an actual change, never on mount.
  const prevFilePathRef = useRef(filePath);

  // Transition-only report up to App.jsx.
  const reportDirty = (isDirty) => {
    if (isDirty !== lastDirtyReportedRef.current) {
      lastDirtyReportedRef.current = isDirty;
      onDirtyChange?.(editorId, isDirty);
    }
  };

  // Keep the local flag in sync with every report, so saveFile gates on
  // the same state App renders as the tab star.
  const reportExternalChange = (flagged) => {
    externalChangeRef.current = flagged;
    onExternalChange?.(editorId, flagged);
  };

  useEffect(() => {
    if (!fileMenuOpen) return undefined;
    const onDocMouseDown = (e) => {
      if (fileMenuRef.current && !fileMenuRef.current.contains(e.target)) {
        closeFileMenu();
      }
    };
    document.addEventListener('mousedown', onDocMouseDown, true);
    return () => document.removeEventListener('mousedown', onDocMouseDown, true);
  }, [fileMenuOpen]);

  useEffect(() => {
    codeRef.current = code;
  }, [code]);

  // File-backed tabs never sync: a language change seeds `content: ''` and
  // would wipe the buffer. In-memory tabs sync from layout-persisted content.
  useEffect(() => {
    if (!shouldSyncInitialContent({ filePath, initialContent, currentContent: code })) return;
    setCode(initialContent);
    // Same-commit ref sync so rebind baselining sees the new content.
    codeRef.current = initialContent;
  }, [initialContent]);

  useEffect(() => {
    if (initialLanguage && initialLanguage !== language) {
      setLanguage(initialLanguage);
    }
  }, [initialLanguage]);

  // Mount-only load: pre-read content skips the read; later Save As
  // rebinds must not re-read (buffer is the truth). Flips
  // `initialReadDone` on settle so the deferred mount starts from disk.
  const loadedRef = useRef(initialContent !== undefined || !filePath);
  useEffect(() => {
    if (!filePath || loadedRef.current || startedInMemoryRef.current) return;
    let cancelled = false;
    (async () => {
      loadedRef.current = true;
      if (initialContent === undefined) {
        let res;
        try {
          res = await window.electronAPI.readTextFile(filePath);
        } catch (err) {
          if (!cancelled) {
            console.error('cannot read', filePath, err);
            setInitialReadFailed(true);
            setInitialReadDone(true);
          }
          return;
        }
        if (cancelled) return;
        if (res?.success) {
          setCode(res.content ?? '');
          baselineContentRef.current = res.content ?? '';
        } else {
          console.error('cannot read', filePath, res?.error);
          setInitialReadFailed(true);
        }
        // Batched with setCode: first render already carries disk content.
        setInitialReadDone(true);
      }
    })();
    return () => {
      cancelled = true;
    };
    // Mount-only decision; pre-read content must not bounce.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filePath]);

  // Mount-only: persisted `initialLanguage` wins, else extension, else
  // plaintext. Save As rebind must not re-derive the shown language.
  useEffect(() => {
    if (!filePath) return;
    setLanguage(initialLanguageRef.current || languageForFileName(filePath) || 'plaintext');
    // Mount-time inputs only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Save As rebind: buffer is clean against the new file; re-baseline.
  // Guard prevents firing on mount and clobbering the initial baseline.
  useEffect(() => {
    if (prevFilePathRef.current === filePath) return;
    prevFilePathRef.current = filePath;
    if (filePath) {
      // Snapshot Save As wrote; in-flight edits stay dirty.
      const written = pendingSaveAsContentRef.current;
      pendingSaveAsContentRef.current = null;
      baselineContentRef.current = written ?? codeRef.current;
      reportDirty(isBufferDirty(baselineContentRef.current, codeRef.current));
      // The new binding was written by Save As, so the old failed read
      // no longer applies: re-enable editing and save for the new file.
      setInitialReadFailed(false);
    }
    // `filePath` is the only meaningful dep.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filePath]);

  // Push-based external-change detection: subscribe first, then watch;
  // events between the two stash and replay against the watch baseline.
  // Cleanup un-watches only a watch this binding established (refcounted).
  useEffect(() => {
    if (!filePath) return undefined;
    const epoch = ++watchRef.current.epoch;
    watchRef.current.baselineReady = false;
    watchRef.current.saving = false;
    watchRef.current.pendingMtimeMs = null;
    baselineMtimeRef.current = null;
    // New binding: the previous file's flag must not gate its saves.
    externalChangeRef.current = false;

    let cancelled = false;
    let unlisten = null;
    // Unwatch only if this binding established a watch: unconditional
    // unwatch leaks a ref (cleanup before resolve) or decrements
    // another editor's ref on the same path.
    let watchEstablished = false;
    const applyEvent = (payload) => {
      if (cancelled || watchRef.current.epoch !== epoch) return;
      if (!isFileMtimeEventForPath(payload, filePath)) return;
      const mtimeMs = payload.mtimeMs;
      const w = watchRef.current;
      if (!w.baselineReady || w.saving) {
        // Gated: stash latest, decide once the baseline lands.
        w.pendingMtimeMs = mtimeMs;
        return;
      }
      reportExternalChange(isExternallyModified(baselineMtimeRef.current, mtimeMs));
    };
    const maybePromise = window.electronAPI?.onFileMtimeChanged?.(applyEvent);
    if (maybePromise && typeof maybePromise.then === 'function') {
      maybePromise.then((fn) => {
        if (cancelled) fn?.();
        else unlisten = fn;
      }).catch(() => {
        // Stay silent; keep the last known state.
      });
    }

    (async () => {
      let res;
      try {
        res = await window.electronAPI?.watchFileMtime(filePath);
      } catch {
        res = null; // transport failure: same as a failed watch below
      }
      if (cancelled || watchRef.current.epoch !== epoch) {
        // Cleaned up before resolve: release the ref this watch added.
        if (res?.success) window.electronAPI?.unwatchFileMtime?.(filePath);
        return;
      }
      if (!res?.success) {
        // Failed watch: baseline stays unknown, events never flag.
        watchRef.current.baselineReady = true;
        watchRef.current.pendingMtimeMs = null;
        return;
      }
      watchEstablished = true;
      baselineMtimeRef.current = mtimeBaselineFromWatchResult(res);
      watchRef.current.baselineReady = true;
      const pending = watchRef.current.pendingMtimeMs;
      watchRef.current.pendingMtimeMs = null;
      // Stashed event vs subscribe-time baseline: a difference is a
      // genuine change; no stash clears any stale flag.
      reportExternalChange(
        replayPendingEvent({ baselineMtimeMs: baselineMtimeRef.current, pendingMtimeMs: pending }) ?? false,
      );
    })();

    return () => {
      cancelled = true;
      unlisten?.();
      // In-flight watches release themselves when they resolve.
      if (watchEstablished) window.electronAPI?.unwatchFileMtime?.(filePath);
      // Invalidate so late resolves/events cannot touch the next path.
      watchRef.current.epoch++;
      watchRef.current.baselineReady = false;
      watchRef.current.pendingMtimeMs = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filePath, editorId, onExternalChange]);

  // Write the current buffer back to the file. Resolves to whether the
  // write landed, so a close prompt can discard only on success.
  const saveFile = async () => {
    if (!filePath || baselineContentRef.current === null || baselineContentRef.current === undefined) return false;
    const epoch = watchRef.current.epoch;
    // Gate events during write + re-baseline so the own write is not flagged.
    watchRef.current.saving = true;
    // Snapshot first: in-flight edits stay dirty once the save lands.
    const contentToSave = codeRef.current;
    try {
      if (externalChangeRef.current) {
        // The on-disk file moved since load; overwriting would destroy
        // the newer version, so require explicit acknowledgement.
        let confirmed = false;
        try {
          confirmed = await confirmNativeDialog(
            `"${filePath}" was changed on disk after this tab was opened.\n\n` +
            `The buffer is stale. Saving overwrites the newer on-disk version. Save anyway?`,
            { title: 'File changed on disk', kind: 'warning', okLabel: 'Overwrite', cancelLabel: 'Cancel' }
          );
        } catch (e) {
          console.error('save confirmation failed:', filePath, e);
          // Dialog failure fails safe: do not write.
        }
        if (!confirmed) return false; // flag stays set; finally releases the gate
      }
      let res;
      try {
        res = await window.electronAPI.writeTextFile(filePath, contentToSave);
      } catch (err) {
        res = { success: false, error: String(err?.message ?? err) };
      }
      if (!res?.success) {
        console.error('cannot save', filePath, res?.error);
        if (watchRef.current.epoch === epoch) {
          // Replay stashed events against the unchanged baseline now;
          // a stale stash would falsely flag on a later successful Save.
          const pending = watchRef.current.pendingMtimeMs;
          watchRef.current.pendingMtimeMs = null;
          const flagged = replayPendingEvent({ baselineMtimeMs: baselineMtimeRef.current, pendingMtimeMs: pending });
          if (flagged !== null) reportExternalChange(flagged);
        }
        return false;
      }
      // Re-baseline post-write (backend already refreshed its baseline);
      // pair the repeat subscribe with an unwatch to balance the refcount.
      let rebased = false;
      let watchRes;
      try {
        watchRes = await window.electronAPI?.watchFileMtime(filePath);
      } catch {
        watchRes = null;
      }
      if (watchRes?.success) {
        baselineMtimeRef.current = mtimeBaselineFromWatchResult(watchRes);
        rebased = true;
      }
      try {
        window.electronAPI?.unwatchFileMtime?.(filePath);
      } catch { /* idempotent refcount release; nothing to recover */ }
      if (watchRef.current.epoch !== epoch) return false; // rebound mid-save
      const pending = watchRef.current.pendingMtimeMs;
      watchRef.current.pendingMtimeMs = null;
      if (rebased) {
        // Stashed event differing from post-write baseline = genuine change.
        reportExternalChange(
          replayPendingEvent({ baselineMtimeMs: baselineMtimeRef.current, pendingMtimeMs: pending }) ?? false,
        );
      } else {
        // Re-baseline failed, but buffer and file are still identical.
        reportExternalChange(false);
      }
      // Baseline is what was written, not the live buffer.
      baselineContentRef.current = contentToSave;
      reportDirty(isBufferDirty(contentToSave, codeRef.current));
      return true;
    } finally {
      if (watchRef.current.epoch === epoch) watchRef.current.saving = false;
    }
  };

  // Remember the snapshot so the rebind effect baselines from what was written.
  const requestSaveAs = async () => {
    if (initialReadFailed && filePath) {
      // The buffer was never loaded, so it holds no content to copy:
      // re-attempt the read and Save As only what the disk actually holds.
      let res;
      try {
        res = await window.electronAPI.readTextFile(filePath);
      } catch (err) {
        res = null;
        console.error('cannot read', filePath, err);
      }
      if (!res?.success) {
        console.error('cannot read', filePath, res?.error);
        return false; // no dialog, no write; the read-only banner stays
      }
      const content = res.content ?? '';
      // Sync the buffer too, so the rebind's dirty check sees the copy
      // as clean against the content just written.
      setCode(content);
      codeRef.current = content;
      pendingSaveAsContentRef.current = content;
      onSaveAs?.(editorId, content);
      return true;
    }
    pendingSaveAsContentRef.current = codeRef.current;
    onSaveAs?.(editorId, codeRef.current);
    return true;
  };

  // Reveal in OS file manager; file-backed tabs only (item is hidden otherwise).
  const handleRevealFile = async () => {
    let res;
    try {
      res = await window.electronAPI.revealFileInExplorer(filePath);
    } catch (err) {
      console.error('cannot reveal', filePath, err);
      return;
    }
    if (!res?.success) {
      console.error('cannot reveal', filePath, res?.error);
    }
  };

  // Ctrl+S: file-backed writes back; in-memory goes through Save As.
  // Closes over `codeRef`, so it always saves the latest content.
  useEffect(() => {
    if (!registerSaveHandler) return undefined;
    // Gate until the initial read settles with a baseline (avoid
    // overwriting the file with the still-empty buffer).
    if (!shouldRegisterSaveHandler({ filePath, initialReadDone, baselineContent: baselineContentRef.current })) {
      registerSaveHandler(editorId, null);
      return undefined;
    }
    const handler = filePath ? saveFile : () => requestSaveAs();
    registerSaveHandler(editorId, handler);
    return () => registerSaveHandler(editorId, null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filePath, editorId, registerSaveHandler, onSaveAs, initialReadDone]);

  // Context key hiding "Open File location" for in-memory tabs.
  useEffect(() => {
    const editor = editorRef.current;
    if (!editor || !isEditorReady) return undefined;
    if (!fileBackedKeyRef.current) {
      fileBackedKeyRef.current = editor.createContextKey(FILE_BACKED_CONTEXT_KEY, false);
    }
    fileBackedKeyRef.current.set(!!filePath);
  }, [isEditorReady, filePath]);

  // Per-tab Save/Save As/reveal callbacks, keyed by editor instance.
  // Re-register on rebind so closures stay fresh.
  useEffect(() => {
    const editor = editorRef.current;
    if (!editor || !isEditorReady) return undefined;
    registerEditorContext(editor, {
      save: () => handleSave(),
      saveAs: () => requestSaveAs(),
      reveal: () => handleRevealFile(),
    });
    return () => unregisterEditorContext(editor);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isEditorReady, editorId, filePath, onSaveAs]);

  const handleEditorDidMount = (editor, monaco) => {
    editorRef.current = editor;
    // Signal readiness so registration re-runs (see state above).
    setIsEditorReady(true);
    
    // Tokyo Night-style palette over ink-dark chrome.
    monaco.editor.defineTheme('vs-dark-custom', {
      base: 'vs-dark',
      inherit: true,
      rules: [
        { token: 'comment', foreground: '606a93', fontStyle: 'italic' },
        { token: 'keyword', foreground: 'bb9af7' },
        { token: 'keyword.control', foreground: 'bb9af7' },
        { token: 'keyword.operator', foreground: '89ddff' },
        { token: 'string', foreground: '9ece6a' },
        { token: 'string.escape', foreground: '89ddff' },
        { token: 'number', foreground: 'ff9e64' },
        { token: 'regexp', foreground: '89ddff' },
        { token: 'type', foreground: 'e0af68' },
        { token: 'type.identifier', foreground: 'e0af68' },
        { token: 'class', foreground: 'e0af68' },
        { token: 'class.identifier', foreground: 'e0af68' },
        { token: 'namespace', foreground: 'e0af68' },
        { token: 'enum', foreground: 'e0af68' },
        { token: 'function', foreground: '7aa2f7' },
        { token: 'identifier', foreground: 'c0caf5' },
        { token: 'variable', foreground: 'f7768e' },
        { token: 'variable.parameter', foreground: 'f7768e' },
        { token: 'constant', foreground: 'ff9e64' },
        { token: 'delimiter', foreground: '9aa5ce' },
        { token: 'operator', foreground: '89ddff' },
        { token: 'annotation', foreground: 'bb9af7' },
        { token: 'tag', foreground: 'f7768e' },
        { token: 'attribute.name', foreground: 'e0af68' },
        { token: 'attribute.value', foreground: '9ece6a' },
        { token: 'metatag', foreground: '606a93' },
      ],
      colors: {
        'editor.background': editor_bg,
        'editor.foreground': editor_fg,
        'editorCursor.foreground': '#c9f45a',
        'editor.lineHighlightBackground': editor_line_highlight,
        'editor.lineHighlightBorder': '#00000000',
        'editor.selectionBackground': '#2f3b58',
        'editor.inactiveSelectionBackground': '#252c3e',
        'editorLineNumber.foreground': '#4a4a52',
        'editorLineNumber.activeForeground': '#7aa2ff',
        'editorIndentGuide.background': '#1a1a1d',
        'editorIndentGuide.activeBackground': '#2c2c31',
        'editorWhitespace.foreground': '#26262a',
        'editorWidget.background': '#101012',
        'editorWidget.border': '#ffffff12',
        'editorSuggestWidget.background': '#101012',
        'editorSuggestWidget.border': '#ffffff12',
        'editorSuggestWidget.selectedBackground': '#1c1c1f',
        // Scrollbar: exactly the terminal viewport's tokens
        // (--scrollbar-thumb-bg / -hover-bg: white at 0.11 / 0.2, 7px, pill —
        // see app.scss). The CSS override there pins the radius and borderless
        // track/thumb that Monaco's base CSS leaves square; keep these hex
        // values in sync with those variables.
        'scrollbar.background': '#00000000',
        'scrollbar.shadow': '#00000000',
        'scrollbarSlider.background': '#ffffff1c',
        'scrollbarSlider.hoverBackground': '#ffffff33',
        'scrollbarSlider.activeBackground': '#ffffff33',
      }
    });
    
    monaco.editor.setTheme('vs-dark-custom');
    // Resize handling is a useEffect below; onMount's return is ignored.
  };

  const handleEditorChange = (value) => {
    const newCode = value || '';
    setCode(newCode);
    if (onContentChange) {
      onContentChange(editorId, newCode);
    }
    // File-backed only: in-memory content auto-persists, so no unsaved
    // state. Gate on `filePath`, not baseline, so restored in-memory
    // editors stay clean.
    if (filePath) {
      reportDirty(isBufferDirty(baselineContentRef.current, newCode));
    }
  };

  const handleLanguageChange = (newLanguage) => {
    setLanguage(newLanguage);
    if (onLanguageChange) {
      onLanguageChange(editorId, newLanguage);
    }
  };

  const handleMinimapToggle = () => {
    applyPatch({ editorMinimap: !minimapEnabled });
  };

  // File-backed writes back; in-memory falls into Save As.
  const handleSave = () => {
    if (filePath) {
      // No baseline yet: do not save over the file.
      if (baselineContentRef.current === null || baselineContentRef.current === undefined) return;
      saveFile();
    } else {
      requestSaveAs();
    }
  };

  // Debounced resize layout; timer cleared on unmount.
  useEffect(() => {
    let timer = null;
    const scheduleLayout = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        editorRef.current?.layout();
      }, 100);
    };
    window.addEventListener('resize', scheduleLayout);
    scheduleLayout();
    return () => {
      window.removeEventListener('resize', scheduleLayout);
      if (timer) clearTimeout(timer);
    };
  }, []);

  // `isEditorReady` dep re-runs this once Monaco exists (refs don't render).
  useEffect(() => {
    if (registerFocusable && editorRef.current) {
      const focusFunction = () => {
        if (editorRef.current) {
          editorRef.current.focus();
        }
      };
      
      // Container ref enables the already-focused no-op check.
      registerFocusable(editorId, focusFunction, 'editor', containerRef);
      
      return () => {
        if (unregisterFocusable) {
          unregisterFocusable(editorId);
        }
      };
    }
  }, [editorId, registerFocusable, unregisterFocusable, isEditorReady]);

  // `:line` reveal once, when ready; ref guard prevents re-reveals.
  const revealLineDoneRef = useRef(false);
  useEffect(() => {
    if (revealLineDoneRef.current || !isEditorReady || !editorRef.current) return;
    if (!Number.isInteger(initialRevealLine) || initialRevealLine <= 0) return;
    revealLineDoneRef.current = true;
    try {
      editorRef.current.revealLineInCenter(initialRevealLine);
      editorRef.current.setPosition({ lineNumber: initialRevealLine, column: 1 });
    } catch (e) {
      console.warn('Editor: reveal line failed:', e);
    }
  }, [isEditorReady, initialRevealLine]);

  return (
    <div className="editor-container" ref={containerRef}>
      {initialReadFailed && (
        <div className="editor-read-error" role="alert" style={{ padding: '8px 12px', color: 'var(--text-secondary, #969696)', fontSize: 13 }}>
          Could not load this file. Read-only — use Save As to write a copy.
        </div>
      )}
      <div className="editor-wrapper">
        {shouldMountEditor({ filePath, initialContent, initialReadDone }) ? (
          <Editor
            height="100%"
            language={language}
            value={code}
            onChange={handleEditorChange}
            onMount={handleEditorDidMount}
            theme="vs-dark-custom"
            options={{
              fontSize: 14,
              lineHeight: 22,
              fontFamily: '"Geist Mono Variable", "Geist Mono", ui-monospace, monospace',
              minimap: { enabled: minimapEnabled },
              scrollBeyondLastLine: false,
              automaticLayout: true,
              wordWrap: 'on',
              lineNumbers: 'on',
              folding: true,
              renderLineHighlight: 'all',
              selectOnLineNumbers: true,
              roundedSelection: false,
              readOnly: initialReadFailed,
              cursorStyle: 'line',
              cursorBlinking: 'smooth',
              cursorSmoothCaretAnimation: 'on',
              smoothScrolling: true,
              lineNumbersMinChars: 3,
              padding: { top: 14, bottom: 18 },
              guides: { indentation: false, bracketPairs: false },
              // 7px matches the terminal viewport; no shadows/arrows.
              scrollbar: { verticalScrollbarSize: 7, horizontalScrollbarSize: 7, arrowSize: 0, useShadows: false },
              // Overview ruler draws a focus-only border; decorations stay.
              overviewRulerBorder: false
            }}
          />
        ) : (
          // Placeholder while the initial read is in flight; mounting
          // empty first would make the load an undoable edit.
          <div
            className="editor-loading-placeholder"
            style={{
              padding: '12px 16px',
              color: 'var(--text-secondary, #969696)',
              fontSize: 13,
              userSelect: 'none',
            }}
          >
            Loading {fileBaseName(filePath)}…
          </div>
        )}
      </div>
      {/* File-actions FAB bottom-left; collapses on outside click/toggle. */}
      <div className="editor-floating-controls">
        <div className="editor-fab" ref={fileMenuRef}>
          {fileMenuOpen && (
            <div
              className="editor-fab-menu"
              role="menu"
              ref={fileMenuListRef}
              onKeyDown={(event) => handleMenuKeyDown(event, {
                container: fileMenuListRef.current,
                onClose: () => closeFileMenu(true),
              })}
            >
              <button
                type="button"
                className="editor-action-btn"
                role="menuitem"
                onClick={() => {
                  closeFileMenu();
                  onOpenFile?.();
                }}
                title="Open file in a new editor tab (Ctrl+O)"
              >
                <FolderOpen size={13} strokeWidth={1.8} aria-hidden="true" />
                Open
              </button>
              <button
                type="button"
                className="editor-action-btn"
                role="menuitem"
                onClick={() => {
                  closeFileMenu();
                  handleSave();
                }}
                title={filePath ? `Save ${filePath} (Ctrl+S)` : 'Save file… (Ctrl+S)'}
              >
                <Save size={13} strokeWidth={1.8} aria-hidden="true" />
                Save
              </button>
              <button
                type="button"
                className="editor-action-btn"
                role="menuitem"
                onClick={() => {
                  closeFileMenu();
                  requestSaveAs();
                }}
                title="Save a copy to a file…"
              >
                <Copy size={13} strokeWidth={1.8} aria-hidden="true" />
                Save As
              </button>
              {/* File-backed only: no file to reveal otherwise. */}
              {filePath && (
                <button
                  type="button"
                  className="editor-action-btn"
                  role="menuitem"
                  onClick={() => {
                    closeFileMenu();
                    handleRevealFile();
                  }}
                  title={revealFileLabel(filePath)}
                >
                  <FolderOpen size={13} strokeWidth={1.8} aria-hidden="true" />
                  Open File location
                </button>
              )}
              <button
                type="button"
                className={`editor-action-btn${minimapEnabled ? ' is-on' : ''}`}
                role="menuitem"
                aria-pressed={minimapEnabled}
                onClick={() => {
                  closeFileMenu();
                  handleMinimapToggle();
                }}
                title={minimapEnabled ? 'Hide minimap' : 'Show minimap'}
              >
                <Map size={13} strokeWidth={1.8} aria-hidden="true" />
                Minimap
              </button>
            </div>
          )}
          <button
            type="button"
            ref={fabToggleRef}
            className={`editor-fab-toggle${fileMenuOpen ? ' is-open' : ''}`}
            onClick={toggleFileMenu}
            aria-haspopup="menu"
            aria-expanded={fileMenuOpen}
            aria-label="File actions"
            title="File actions"
          >
            <MoreHorizontal size={15} strokeWidth={2} aria-hidden="true" />
          </button>
        </div>
      </div>
      {/* Bottom-right, clear of the file-actions corner. */}
      <div className="editor-lang-controls">
        <Globe size={12} strokeWidth={1.8} aria-hidden="true" />
        <select
          value={language}
          onChange={(e) => handleLanguageChange(e.target.value)}
          className="language-selector"
          aria-label="Language"
          title="Language"
        >
          {EDITOR_LANGUAGES.map(lang => (
            <option key={lang} value={lang}>
              {languageLabel(lang)}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
};

export default EditorComponent;
