import React, { useState, useRef, useEffect } from 'react';
import Editor, { loader } from '@monaco-editor/react';
import * as monaco from 'monaco-editor';
// F18: trim the navigation group (Go to Definition / References / Peek …) from
// Monaco's right-click context menu. Side-effect import — patches
// MenuRegistry.getMenuItems before any editor/menu is built. See the module.
import '../platform/monacoContextMenuTrimPatch.js';
// F22: copy the fab (⋮) menu options into Monaco's right-click context menu.
// Side-effect import registers the five context-menu items (Open / Save /
// Save As / Open File location / Minimap) via monaco.editor.addEditorAction;
// the per-tab callbacks + context key are wired below. See the modules.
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
// F14 / #55: external-change detection — pure mtime comparison + the
// push-event parsing/baseline helpers (the backend watcher emits
// change-only; this component subscribes instead of polling).
import {
  isExternallyModified,
  isFileMtimeEventForPath,
  mtimeBaselineFromWatchResult,
  replayPendingEvent,
} from '../platform/fileChangeDetection.js';
// Dirty-buffer (unsaved-changes) tracking — pure buffer-vs-baseline comparison.
import { isBufferDirty, initialDirtyBaseline } from '../platform/dirtyBuffer.js';
// Bug 9: the editorStates ↔ editor-component contract — the `initialContent`
// sync gate that stops a language change from clobbering a restored
// file-backed tab's buffer (pure, unit-tested) — see the module note.
import { shouldSyncInitialContent } from '../platform/initialContentSync.js';
// Bug 11: the editor-mount readiness gate — a restored file-backed tab defers
// its <Editor> mount until the mount read settles, so the initial file load
// never lands on Monaco's undo stack (pure, unit-tested) — see the module.
import { needsInitialFileRead, shouldMountEditor } from '../platform/editorLoading.js';
// F15 reveal tooltip wording is platform-dependent (Explorer on Windows,
// File Manager elsewhere) — platform/explorerPath.js. The visible menu
// label itself ("Open File location") is neutral and unchanged.
import { revealFileLabel } from '../platform/explorerPath.js';
// Bug 11: placeholder text — the file name from a path (shared with the drop path).
import { fileBaseName } from '../platform/fileDrop.js';
// F9: file extension → Monaco language id (shared with App's file-open paths).
// Bug 8: `editorLanguageOptions` feeds the dropdown so every id the map can
// produce is selectable; `languageForFileName` resolves a path's language.
import { editorLanguageOptions, languageForFileName } from '../platform/editorLanguage.js';
// #53: generic new-editor-tab content (empty; fresh-install help is
// seeded separately via `initialContent`).
import { GENERIC_EDITOR_INITIAL_CONTENT } from '../platform/editorDefaults';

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

// Provide a no-op blob worker so Monaco can "create" workers without erroring.
// In Electron + Vite dev mode, the real worker bundles are served as HTML (404),
// causing Monaco to emit Worker error events. A no-op blob worker accepts the
// connection silently; Monaco gracefully degrades to main-thread processing.
const _noopWorkerUrl = URL.createObjectURL(new Blob([''], { type: 'application/javascript' }));
self.MonacoEnvironment = {
  getWorker: () => new Worker(_noopWorkerUrl),
};

// Use locally bundled monaco-editor instead of CDN to avoid AMD loader conflicts
// with fortune-sheet's numeral.js (which detects window.define.amd and then clashes).
loader.config({ monaco });

// F9: file extension → Monaco language id lives in platform/editorLanguage.js
// (shared with App's file-open paths). Unknown extensions open as plaintext;
// the dropdown below can override. Bug 10: the override is persisted — App.jsx
// stores the effective language as `config.editorLanguage` for file-backed
// tabs (content stays out of the layout) and seeds it back as `initialLanguage`
// on restore, so the choice survives restarts; with no saved language the
// extension decides (bug 8's map).
// Bug 8: the dropdown is built from `editorLanguageOptions()`, which appends
// every id the extension map can produce to the curated base list, so a
// restored language (e.g. `bat` for a .bat tab) is always a selectable option.
const EDITOR_LANGUAGES = editorLanguageOptions();

// #53: a new editor tab opens empty (GENERIC_EDITOR_INITIAL_CONTENT).
// The help/welcome text lives only in the fresh-install default tab
// (platform/defaultLayout.js), seeded through `initialContent`.

const EditorComponent = ({
  editorId,
  registerFocusable,
  unregisterFocusable,
  initialContent,
  onContentChange,
  initialLanguage,
  // CLI / Ctrl+click `:line` reveal: 1-based line to center once Monaco
  // is ready (App.jsx seeds it from openFilePathInEditor's `line`).
  initialRevealLine,
  onLanguageChange,
  // F9: file-backed tab — path bound at open time (tab config `filePath`);
  // content lives in the file, not the layout JSON (R10).
  filePath,
  registerSaveHandler,
  // F9: floating-control actions (App.jsx owns the dialogs/model).
  onOpenFile,
  onSaveAs,
  // F14: external-change detection — App.jsx owns the tab star + the
  // close-time confirmation; this component reports the flag (true when the
  // bound file's mtime diverges from the recorded baseline, false otherwise).
  onExternalChange,
  // Dirty-buffer (unsaved-changes) tracking — App.jsx owns the tab star + the
  // close-time confirmation; this component reports the dirty state (true when
  // the live buffer differs from the load/save baseline, false otherwise).
  onDirtyChange
}) => {
  const [code, setCode] = useState(initialContent !== undefined ? initialContent : GENERIC_EDITOR_INITIAL_CONTENT);
  const [language, setLanguage] = useState(initialLanguage || 'javascript');
  // Bug 11: has the tab's initial content settled? A restored file-backed tab
  // (filePath set, no pre-read `initialContent`) starts false and defers its
  // <Editor> mount until the mount read below resolves: @monaco-editor/react
  // applies a post-mount `value` change via executeEdits + pushUndoStop (an
  // undoable edit), so mounting empty first would put the initial file load on
  // the undo stack — Ctrl+Z after launch cleared the buffer and broke the
  // dirty state. Seeded true when no initial read is required (in-memory tab,
  // or pre-read content), which also keeps a later Save As rebind from
  // unmounting a live editor. See platform/editorLoading.js.
  const [initialReadDone, setInitialReadDone] = useState(
    () => !needsInitialFileRead({ filePath, initialContent })
  );
  // F21: Monaco readiness. `onMount` fires outside React's render cycle (the
  // loader resolves asynchronously), so the focus-manager registration effect
  // below needs this state to re-run once the editor instance exists —
  // otherwise a newly created editor would only register on a later unrelated
  // re-render, and its pending "focus me" request (App.jsx) could fire late
  // and steal focus from whatever the user opened in the meantime.
  const [isEditorReady, setIsEditorReady] = useState(false);
  // Minimap visibility is a persisted setting (mirrors `Settings` in
  // settings.rs); default on, matching Monaco's own default.
  const { settings, applyPatch } = useSettings();
  const minimapEnabled = settings.editorMinimap !== false;
  const editorRef = useRef(null);
  // F22: per-editor context key "flexclaudeFileBacked" — drives the "Open File
  // location (if applicable)" context-menu item (hidden for in-memory tabs).
  // Created on the Monaco instance in the effect below; kept in a ref so the
  // filePath-change effect can update it without re-creating it.
  const fileBackedKeyRef = useRef(null);
  // Tab-click focus fix: the component's root DOM node, registered with the
  // focus manager so focusComponent can detect "already focused" (root
  // contains document.activeElement) and no-op when this tab is clicked again.
  // editorRef holds the Monaco *instance* (not a DOM node), so a separate ref
  // on the container div is needed for the containment check.
  const containerRef = useRef(null);
  const codeRef = useRef(code);
  const initialLanguageRef = useRef(initialLanguage);
  // F9: round file-actions button — expands upward; collapses on outside
  // click or when the round button is toggled again.
  const [fileMenuOpen, setFileMenuOpen] = useState(false);
  const fileMenuRef = useRef(null);
  // F14: the bound file's mtime (ms since epoch) when the buffer was loaded
  // from disk, or re-recorded after the app's own Save wrote it. The
  // `file-mtime-changed` subscription below compares each event's mtime
  // against this baseline; a difference means the file changed on disk
  // (external change). null until the first watch resolves (unknown —
  // never flags).
  const baselineMtimeRef = useRef(null);
  // #55: push-watch bookkeeping for the F14 effect below. `epoch` is
  // bumped on every rebind/unmount so a late watch promise or a stale
  // event handler from a previous path cannot touch the new baseline.
  // `baselineReady` gates event application until the watch return has
  // been applied; `saving` gates it while an own Save re-baselines.
  // Events arriving while gated are stashed (latest wins) and replayed
  // against the baseline once it lands, so an event queued between the
  // write and the baseline update cannot raise a false
  // external-change flag.
  const watchRef = useRef({ epoch: 0, baselineReady: false, saving: false, pendingMtimeMs: null });
  // Dirty-buffer (unsaved-changes) tracking. `baselineContentRef` holds the
  // content the buffer was loaded from / last saved to; the tab is dirty when
  // the live buffer differs from it (exact comparison — undoing back to the
  // original clears the flag). File-backed tabs only: null until the file
  // content is known (pre-read path seeds it from `initialContent`; the
  // restore read seeds it on resolve). In-memory editors never seed a
  // baseline — their content auto-persists to the layout, so there is no
  // unsaved state to track (see `initialDirtyBaseline`).
  const baselineContentRef = useRef(initialDirtyBaseline(filePath, initialContent));
  // Last dirty value reported up to App.jsx — `reportDirty` only fires on a
  // transition so a keystroke-per-change stream does not churn the parent.
  const lastDirtyReportedRef = useRef(false);
  // Previous `filePath` — the Save As rebind effect below fires only on an
  // actual change (not on mount), so it never clobbers the initial baseline.
  const prevFilePathRef = useRef(filePath);

  // Report a dirty-state transition up to App.jsx (tab star + close prompt).
  // No-op when the value is unchanged from the last report.
  const reportDirty = (isDirty) => {
    if (isDirty !== lastDirtyReportedRef.current) {
      lastDirtyReportedRef.current = isDirty;
      onDirtyChange?.(editorId, isDirty);
    }
  };

  useEffect(() => {
    if (!fileMenuOpen) return undefined;
    const onDocMouseDown = (e) => {
      if (fileMenuRef.current && !fileMenuRef.current.contains(e.target)) {
        setFileMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocMouseDown, true);
    return () => document.removeEventListener('mousedown', onDocMouseDown, true);
  }, [fileMenuOpen]);

  useEffect(() => {
    codeRef.current = code;
  }, [code]);

  // Effect to update code when initialContent changes (e.g. loading from store after component is already mounted).
  // Bug 9: file-backed tabs never sync — their content lives in the file,
  // not in the parent's `editorStates`. The useState initializer consumes a
  // pre-read at mount, and the mount read below re-reads the file when no
  // pre-read landed by mount, so a later `initialContent` change must not
  // overwrite the live buffer or re-baseline the dirty state. Before the
  // fix, changing the language dropdown on a restored file-backed tab seeded
  // `editorStates[id] = { content: '' }` (App.jsx), which fed `initialContent
  // = ''` into this effect and wiped the buffer + baseline. In-memory tabs
  // keep syncing: `initialContent` is their layout-persisted source of truth.
  // See platform/initialContentSync.js.
  useEffect(() => {
    if (!shouldSyncInitialContent({ filePath, initialContent, currentContent: code })) return;
    setCode(initialContent);
    // Keep `codeRef` in sync immediately: effects that baseline the dirty
    // state from `codeRef` (e.g. the Save-As rebind below) must see the new
    // content in the same commit, not a stale ref.
    codeRef.current = initialContent;
  }, [initialContent]);

  useEffect(() => {
    if (initialLanguage && initialLanguage !== language) {
      setLanguage(initialLanguage);
    }
  }, [initialLanguage]);

  // F9: file-backed tab load — runs once (mount). `initialContent !==
  // undefined` means App.jsx pre-read the file on the open-file path — skip
  // the re-read; on app start (restore from layout) it reads here. Later
  // `filePath` changes (Save As binding) must NOT re-read: the in-memory
  // buffer is the source of truth.
  // Bug 11: when this read owns the buffer (restored tab), it also flips
  // `initialReadDone` on settle — success or failure — so the deferred
  // <Editor> mount starts from the disk content instead of being populated by
  // a later `value` prop change (an undoable edit).
  const loadedRef = useRef(initialContent !== undefined);
  useEffect(() => {
    if (!filePath || loadedRef.current) return;
    let cancelled = false;
    (async () => {
      loadedRef.current = true;
      if (initialContent === undefined) {
        let res;
        try {
          res = await window.electronAPI.readTextFile(filePath);
        } catch (err) {
          // A thrown IPC error is a read failure too: log it and still mark
          // the tab ready so the editor mounts (empty) instead of hanging on
          // the bug-11 placeholder.
          if (!cancelled) {
            console.error('F9: cannot read', filePath, err);
            setInitialReadDone(true);
          }
          return;
        }
        if (cancelled) return;
        if (res?.success) {
          setCode(res.content ?? '');
          // Dirty baseline: the freshly-read file content is what the buffer
          // started from, so the tab is clean until the user edits.
          baselineContentRef.current = res.content ?? '';
        } else {
          console.error('F9: cannot read', filePath, res?.error);
        }
        // Success or failure: the initial content has settled — mount the
        // editor now (empty on failure, matching the pre-fix behaviour). The
        // setCode above and this flip batch into one render, so the
        // <Editor>'s first render already carries the disk content as
        // `value` — the model starts from the file, no undoable load entry.
        setInitialReadDone(true);
      }
    })();
    return () => {
      cancelled = true;
    };
    // `initialContent` is deliberately not a dep: it is only consulted for
    // the mount-time decision above (the pre-read content must not bounce).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filePath]);

  // Bug 8: the syntax language of a file-backed tab comes from its file
  // extension (EXT_LANGUAGE_MAP via `languageForFileName`), applied once per
  // mount — including when the read above is skipped because App.jsx pre-read
  // the content (Open dialog / native drag-drop), which previously left the
  // tab on the 'javascript' default. Mount-only on purpose: a Save As rebind
  // must not re-derive (the tab keeps the language it already shows), matching
  // the pre-bug-8 behaviour. An explicit `initialLanguage` wins; an unknown
  // extension falls back to plaintext, the editor's default.
  // Bug 10: `initialLanguage` now carries the persisted choice — App.jsx seeds
  // it from `config.editorLanguage` on restore (language-only entry, no
  // content) or from the extension when the file is opened — so a restored tab
  // starts with the language the user last chose instead of re-deriving it.
  useEffect(() => {
    if (!filePath) return;
    setLanguage(initialLanguageRef.current || languageForFileName(filePath) || 'plaintext');
    // `filePath` / `initialLanguageRef` are mount-time inputs only — see above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Dirty: Save As rebinds the tab to a new file (`filePath` changes) after
  // App.jsx has written the current buffer there, so the buffer is clean
  // against the new file. Re-baseline and clear the flag. Fires only on an
  // actual change (prevFilePathRef guard) — never on mount, so it cannot
  // clobber the initial baseline set from `initialContent` / the restore read.
  useEffect(() => {
    if (prevFilePathRef.current === filePath) return;
    prevFilePathRef.current = filePath;
    if (filePath) {
      baselineContentRef.current = codeRef.current;
      reportDirty(false);
    }
    // `reportDirty`/`codeRef` are stable-enough (refs + a stable callback);
    // `filePath` is the only meaningful dep.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filePath]);

  // F14 / #55: external-change detection for file-backed tabs, push-based.
  // On mount (and again whenever `filePath` changes — the Save As binding)
  // subscribe to `file-mtime-changed` FIRST, then call `watch_file_mtime`:
  // an event delivered between the two is stashed (see `watchRef`) and
  // replayed against the baseline once the watch return lands, so a late
  // event cannot flag before a baseline exists. The watch return's
  // non-null mtime is the initial baseline — no racing extra
  // `get_file_mtime`. Change-only events then compare against the
  // baseline via `isExternallyModified`; stat failures never emit, so
  // "unknown" never flags. The app's own Save re-baselines (see
  // `saveFile`) so its write never reads as an external change.
  // Cleanup (unmount / Save As rebind) unlistens and un-watches only
  // the subscription this binding actually established — see the
  // `watchEstablished` note below; `unwatch_file_mtime` is idempotent
  // and refcounted, so several editors on one path stay safe. Re-runs
  // only on `filePath` / `editorId` / callback identity —
  // `onExternalChange` is a stable useCallback in App.jsx, so this
  // does not restart on unrelated re-renders.
  useEffect(() => {
    if (!filePath) return undefined;
    const epoch = ++watchRef.current.epoch;
    watchRef.current.baselineReady = false;
    watchRef.current.saving = false;
    watchRef.current.pendingMtimeMs = null;
    baselineMtimeRef.current = null;

    let cancelled = false;
    let unlisten = null;
    // Whether this binding's `watchFileMtime` has resolved successfully.
    // Cleanup unwatches ONLY when true: unwatching unconditionally would
    // (a) leak a backend ref when cleanup runs before the watch resolves
    // and the late resolution then returns without releasing it, and
    // (b) decrement another editor's ref for the same path when this
    // binding never established one (watch still in flight or failed).
    // Interleavings covered:
    //   1. watch resolves before cleanup → watchEstablished, cleanup
    //      unwatches exactly once.
    //   2. cleanup runs first, then watch resolves successfully → the
    //      async branch below sees `cancelled` and unwatches exactly
    //      once, releasing the ref this watch added.
    //   3. watch resolves as a failure → backend-side subscribe only
    //      errors on an empty path, before any entry is created, so
    //      there is no ref to release in either order.
    let watchEstablished = false;
    const applyEvent = (payload) => {
      if (cancelled || watchRef.current.epoch !== epoch) return;
      if (!isFileMtimeEventForPath(payload, filePath)) return;
      const mtimeMs = payload.mtimeMs;
      const w = watchRef.current;
      if (!w.baselineReady || w.saving) {
        // No baseline yet, or an own Save is re-baselining: stash the
        // latest observation and decide once the baseline lands.
        w.pendingMtimeMs = mtimeMs;
        return;
      }
      onExternalChange?.(editorId, isExternallyModified(baselineMtimeRef.current, mtimeMs));
    };
    const maybePromise = window.electronAPI?.onFileMtimeChanged?.(applyEvent);
    if (maybePromise && typeof maybePromise.then === 'function') {
      maybePromise.then((fn) => {
        if (cancelled) fn?.();
        else unlisten = fn;
      }).catch(() => {
        // Commands never reject (IPC contract); stay silent on any
        // unexpected failure and keep the last known state.
      });
    }

    (async () => {
      const res = await window.electronAPI?.watchFileMtime(filePath);
      if (cancelled || watchRef.current.epoch !== epoch) {
        // Interleaving 2: this binding was cleaned up (unmount /
        // Save As rebind) before the watch resolved. If it succeeded,
        // release exactly the ref this watch added — cleanup could
        // not, because it ran before `watchEstablished` was set.
        if (res?.success) window.electronAPI?.unwatchFileMtime?.(filePath);
        return;
      }
      if (!res?.success) {
        // Watch failed (backend-side this is only an empty path):
        // the baseline stays unknown, so events never flag.
        watchRef.current.baselineReady = true;
        watchRef.current.pendingMtimeMs = null;
        return;
      }
      watchEstablished = true;
      baselineMtimeRef.current = mtimeBaselineFromWatchResult(res);
      watchRef.current.baselineReady = true;
      const pending = watchRef.current.pendingMtimeMs;
      watchRef.current.pendingMtimeMs = null;
      // An event stashed before the baseline landed is compared
      // against it now — the baseline was statted at subscribe time,
      // so a differing stashed mtime is a genuine post-baseline
      // change. With no stash, the file as it is now is the buffer's
      // source of truth — clear any stale flag from the old binding.
      onExternalChange?.(
        editorId,
        replayPendingEvent({ baselineMtimeMs: baselineMtimeRef.current, pendingMtimeMs: pending }) ?? false,
      );
    })();

    return () => {
      cancelled = true;
      unlisten?.();
      // Only release a subscription this binding established (see the
      // `watchEstablished` note above); a watch still in flight is
      // released by its async branch when it resolves. Idempotent +
      // refcounted backend-side; fire-and-forget.
      if (watchEstablished) window.electronAPI?.unwatchFileMtime?.(filePath);
      // Invalidate this binding so a late watch resolve or an event
      // from the unlisten window cannot touch the next path's state.
      watchRef.current.epoch++;
      watchRef.current.baselineReady = false;
      watchRef.current.pendingMtimeMs = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filePath, editorId, onExternalChange]);

  // F9: write the current buffer back to the file (Save button / Ctrl+S).
  const saveFile = async () => {
    const epoch = watchRef.current.epoch;
    // F14 / #55: hold event application while the write + re-baseline
    // run, so an event queued between them is stashed and replayed
    // against the fresh baseline instead of flagging the own write.
    watchRef.current.saving = true;
    const res = await window.electronAPI.writeTextFile(filePath, codeRef.current);
    if (!res?.success) {
      console.error('F9: cannot save', filePath, res?.error);
      if (watchRef.current.epoch === epoch) {
        watchRef.current.saving = false;
        // The write never landed, so the baseline is unchanged: replay
        // any event stashed during the attempt against it NOW instead
        // of leaving a stale pending mtime behind. A later successful
        // Save would otherwise replay that stale observation against
        // its fresh baseline and falsely flag an external change for
        // a change that predates the Save. No stash → leave the flag
        // untouched (failed save changes no external-change state).
        const pending = watchRef.current.pendingMtimeMs;
        watchRef.current.pendingMtimeMs = null;
        const flagged = replayPendingEvent({ baselineMtimeMs: baselineMtimeRef.current, pendingMtimeMs: pending });
        if (flagged !== null) onExternalChange?.(editorId, flagged);
      }
      return;
    }
    // Re-baseline after the app's own write so it does not read as an
    // external change. `write_text_file` already refreshes the backend
    // watcher's baseline, so this fresh watch only reads the post-write
    // mtime — and, being a repeat subscribe, it bumps the backend
    // refcount without resetting that baseline, so pair it with an
    // unwatch to keep the refcount balanced.
    let rebased = false;
    const watchRes = await window.electronAPI?.watchFileMtime(filePath);
    if (watchRes?.success) {
      baselineMtimeRef.current = mtimeBaselineFromWatchResult(watchRes);
      rebased = true;
    }
    window.electronAPI?.unwatchFileMtime?.(filePath);
    if (watchRef.current.epoch !== epoch) return; // rebound mid-save; the rebind effect owns state now
    watchRef.current.saving = false;
    const pending = watchRef.current.pendingMtimeMs;
    watchRef.current.pendingMtimeMs = null;
    if (rebased) {
      // A stashed event that differs from the post-write baseline is a
      // genuine change after our write; one that matches is our own
      // write's observation. No stash → the buffer and the file are
      // identical again — clear the star.
      onExternalChange?.(
        editorId,
        replayPendingEvent({ baselineMtimeMs: baselineMtimeRef.current, pendingMtimeMs: pending }) ?? false,
      );
    } else {
      // Re-baseline failed: buffer and file are still identical after
      // the successful write — clear the star, drop any stash.
      onExternalChange?.(editorId, false);
    }
    // Dirty: the buffer was just written to the file, so it is the new
    // baseline — the tab is clean until the next edit.
    baselineContentRef.current = codeRef.current;
    reportDirty(false);
  };

  // F15: reveal the bound file in the OS file manager ("Open File location"
  // menu item). File-backed tabs only — the item is not rendered for plain
  // in-memory tabs, so `filePath` is always set here.
  const handleRevealFile = async () => {
    const res = await window.electronAPI.revealFileInExplorer(filePath);
    if (!res?.success) {
      console.error('F15: cannot reveal', filePath, res?.error);
    }
  };

  // Ctrl+S path — App.jsx looks the handler up by editor id for any editor
  // tab. File-backed: write the buffer back to the file. Plain in-memory:
  // hand the freshest buffer (codeRef) to the Save As flow. It closes over
  // `codeRef`, so it always saves the latest content without re-registering
  // per keystroke.
  useEffect(() => {
    if (!registerSaveHandler) return undefined;
    const handler = filePath
      ? saveFile
      : () => onSaveAs?.(editorId, codeRef.current);
    registerSaveHandler(editorId, handler);
    return () => registerSaveHandler(editorId, null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filePath, editorId, registerSaveHandler, onSaveAs]);

  // F22: context-menu wiring for this editor tab.
  //
  // (a) "Open File location (if applicable)" — a per-editor context key that
  //     tracks whether the tab is bound to a file. Monaco evaluates the menu
  //     item's `when` against the editor's scoped context-key service (the
  //     same service `editor.createContextKey` writes to), so the item hides
  //     for plain in-memory tabs — mirroring the fab menu, which only renders
  //     the button when `filePath` is set. Created once, updated on rebind.
  useEffect(() => {
    const editor = editorRef.current;
    if (!editor || !isEditorReady) return undefined;
    if (!fileBackedKeyRef.current) {
      fileBackedKeyRef.current = editor.createContextKey(FILE_BACKED_CONTEXT_KEY, false);
    }
    fileBackedKeyRef.current.set(!!filePath);
  }, [isEditorReady, filePath]);

  // (b) Save / Save As / Open File location — per-tab callbacks registered in
  //     the platform registry, keyed by the Monaco editor instance. The
  //     registered commands receive the focused editor (Monaco's own
  //     Cut/Copy items resolve it the same way) and look the callbacks up.
  //     Re-registered when the bound file changes (Save As rebind) so the
  //     closures stay fresh; `handleSave`/`handleRevealFile` close over
  //     `filePath` + refs, so this is the only dep that matters.
  useEffect(() => {
    const editor = editorRef.current;
    if (!editor || !isEditorReady) return undefined;
    registerEditorContext(editor, {
      save: () => handleSave(),
      saveAs: () => onSaveAs?.(editorId, codeRef.current),
      reveal: () => handleRevealFile(),
    });
    return () => unregisterEditorContext(editor);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isEditorReady, editorId, filePath, onSaveAs]);

  const handleEditorDidMount = (editor, monaco) => {
    editorRef.current = editor;
    // F21: signal readiness so the focus-manager registration effect re-runs
    // now that `editorRef.current` is set (see the state declaration above).
    setIsEditorReady(true);
    
    // Set up the dark theme
    monaco.editor.defineTheme('vs-dark-custom', {
      base: 'vs-dark',
      inherit: true,
      // POV: components are allowed to be colourful. This is a Tokyo Night–
      // style syntax palette that lands close to the UI accents (lime-green
      // strings, the same electric-blue functions, violet keywords, amber
      // types, coral variables, cyan operators). The chrome stays ink-dark;
      // the code gets the full VSCode-like range it expects.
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
    
    // Set up auto-resize
    const resizeEditor = () => {
      editor.layout();
    };
    
    window.addEventListener('resize', resizeEditor);
    
    // Clean up event listener
    return () => {
      window.removeEventListener('resize', resizeEditor);
    };
  };

  const handleEditorChange = (value) => {
    const newCode = value || '';
    setCode(newCode);
    if (onContentChange) {
      onContentChange(editorId, newCode);
    }
    // Dirty tracking: file-backed tabs only. In-memory editors (top-bar
    // created, never opened from a file) never report — their content is
    // auto-saved to the layout on every keystroke, so there is no unsaved
    // state. Gating on `filePath` (not on a non-null baseline) matters after
    // a restart: a restored in-memory editor's content round-trips through
    // `initialContent`, and that must not turn its edits into a dirty flag.
    // For file-backed tabs a null baseline (pre-read) makes `isBufferDirty`
    // return false, so nothing is reported until the file content is known.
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

  // F9: Save button — file-backed tab writes back; a plain in-memory tab
  // falls into the Save As flow (App owns the dialog and the path binding).
  const handleSave = () => {
    if (filePath) {
      saveFile();
    } else {
      onSaveAs?.(editorId, codeRef.current);
    }
  };

  // Handle layout changes by triggering editor resize
  useEffect(() => {
    const handleLayoutResize = () => {
      setTimeout(() => {
        if (editorRef.current) {
          editorRef.current.layout();
        }
      }, 100);
    };

    window.addEventListener('resize', handleLayoutResize);
    
    // Also trigger on component mount
    handleLayoutResize();

    return () => {
      window.removeEventListener('resize', handleLayoutResize);    };
  }, []);

  // Register/unregister with focus manager
  // (F21: `isEditorReady` — not `editorRef.current` — is the dep that makes
  // this effect re-run once Monaco has created the instance; a ref change
  // alone never re-renders.)
  useEffect(() => {
    if (registerFocusable && editorRef.current) {
      const focusFunction = () => {
        if (editorRef.current) {
          editorRef.current.focus();
        }
      };
      
      // 4th arg (tab-click focus fix): the container ref, so focusComponent can
      // detect "already focused" and no-op when this tab is clicked again.
      registerFocusable(editorId, focusFunction, 'editor', containerRef);
      
      return () => {
        if (unregisterFocusable) {
          unregisterFocusable(editorId);
        }
      };
    }
  }, [editorId, registerFocusable, unregisterFocusable, isEditorReady]);

  // CLI / Ctrl+click `:line` reveal: once, when Monaco is ready, center
  // the requested line and park the cursor there. Guarded by a ref so
  // later re-renders never re-reveal (and a restored tab without a
  // pending line is untouched).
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

  // Bug 8: the option list lives in `EDITOR_LANGUAGES` (module scope, built
  // from `editorLanguageOptions()`) so it is computed once and always contains
  // every language id the extension map can produce.

  return (
    <div className="editor-container" ref={containerRef}>
     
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
              readOnly: false,
              cursorStyle: 'line',
              cursorBlinking: 'smooth',
              cursorSmoothCaretAnimation: 'on',
              smoothScrolling: true,
              lineNumbersMinChars: 3,
              padding: { top: 14, bottom: 18 },
              guides: { indentation: false, bracketPairs: false },
              // 7px matches --scrollbar-width/height (terminal viewport);
              // no arrows and no shadows, so the scrollbar area is
              // borderless like the terminal's.
              scrollbar: { verticalScrollbarSize: 7, horizontalScrollbarSize: 7, arrowSize: 0, useShadows: false },
              // The decorations overview ruler (same 7px strip as the
              // scrollbar) strokes a 1px border at its left/top edges
              // when focused — the "border around the scrollbar" that
              // only appears after clicking. Decorations (cursor/find
              // ticks) still draw; only the border is off.
              overviewRulerBorder: false
            }}
          />
        ) : (
          // Bug 11: placeholder while the restored file-backed tab's initial
          // read is in flight. Mounting <Editor> empty first would let the
          // read's setCode() change the `value` prop, which @monaco-editor/react
          // applies via executeEdits + pushUndoStop — an undoable edit that
          // Ctrl+Z after launch would undo (clearing the buffer and breaking
          // the dirty state). See platform/editorLoading.js.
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
      {/* Floating controls pinned bottom-left over the editor: a round
          file-actions button that expands upward (Open / Save / Save As,
          collapses on outside click or toggle) + language selector +
          minimap toggle. */}
      <div className="editor-floating-controls">
        <div className="editor-fab" ref={fileMenuRef}>
          {fileMenuOpen && (
            <div className="editor-fab-menu" role="menu">
              <button
                type="button"
                className="editor-action-btn"
                role="menuitem"
                onClick={() => {
                  setFileMenuOpen(false);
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
                  setFileMenuOpen(false);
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
                  setFileMenuOpen(false);
                  onSaveAs?.(editorId, codeRef.current);
                }}
                title="Save a copy to a file…"
              >
                <Copy size={13} strokeWidth={1.8} aria-hidden="true" />
                Save As
              </button>
              {/* F15: file-backed tabs only — plain in-memory tabs have no
                  file to reveal. */}
              {filePath && (
                <button
                  type="button"
                  className="editor-action-btn"
                  role="menuitem"
                  onClick={() => {
                    setFileMenuOpen(false);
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
                  setFileMenuOpen(false);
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
            className={`editor-fab-toggle${fileMenuOpen ? ' is-open' : ''}`}
            onClick={() => setFileMenuOpen((v) => !v)}
            aria-haspopup="menu"
            aria-expanded={fileMenuOpen}
            aria-label="File actions"
            title="File actions"
          >
            <MoreHorizontal size={15} strokeWidth={2} aria-hidden="true" />
          </button>
        </div>
      </div>
      {/* Language dropdown pinned bottom-right (moved out of the bottom-left
          cluster so the file-actions menu has the whole corner to itself). */}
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
