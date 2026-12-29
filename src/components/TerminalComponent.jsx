import React, { useEffect, useRef, useState } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { WebglAddon } from '@xterm/addon-webgl';
import { SearchAddon } from '@xterm/addon-search';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { openUrl } from '@tauri-apps/plugin-opener';
import { Copy, Eraser, FolderOpen, History, Search, SplitSquareHorizontal, X } from 'lucide-react';
import TerminalSearch from './TerminalSearch.jsx';
import { useSettings } from '../hooks/useSettings.jsx';
import { getTheme } from '../settings/themes.js';
import { matchesBinding } from '../platform/shortcuts';
import { captureScrollbackLines, parseHistoryEntry } from '../platform/scrollback';
import { contextMenuHistoryLabel, effectiveSaveHistory, shouldLoadHistory, shouldSaveHistory } from '../platform/terminalHistory';
import { isExplorerOpenablePath, openCurrentPathLabel } from '../platform/explorerPath';
import { findFileLinks, parseFileLinkText, resolveFileLinkPath } from '../platform/terminalFileLinks';
import { parseFileDropPath } from '../platform/fileDrop';
import { focusFirstMenuItem, handleMenuKeyDown } from '../platform/menuKeyboard';
import '@xterm/xterm/css/xterm.css';

// Search decorations mirror Monaco find colours, pre-blended opaque
// because xterm decorations accept only #RRGGBB.
const SEARCH_DECORATIONS = {
  matchBackground: '#623314',
  matchOverviewRuler: '#EA5C00',
  activeMatchBackground: '#515C6A',
  activeMatchColorOverviewRuler: '#515C6A',
};

// Scrollback persistence: plain-text history in backend files, opt-in
// per terminal (`saveHistory`). Writes on timer/lifecycle, never per
// keystroke; best-effort (logged, never fatal). Version-2/1 entries
// are read downgraded to text; legacy localStorage entries migrate once.
const SCROLLBACK_LINES = 800;
const SCROLLBACK_FLUSH_INTERVAL_MS = 5000;
const SCROLLBACK_VERSION = 3;
// Pre-backend builds used localStorage; keys drain into files once.
const LEGACY_SCROLLBACK_KEY_PREFIX = 'scrollback:';

// Unmount means tab closed, but deletion is deferred: HMR remounts
// cancel it; a real close has no remount.
const SCROLLBACK_REMOVE_GRACE_MS = 1500;
const pendingScrollbackRemovals = new Map(); // terminalId -> timeout id

// `ackedSeq`: last parsed PTY slice; queued slices replay via watermark.
const persistScrollback = (terminalId, terminal, ackedSeq = 0) => {
  let lines;
  try {
    lines = captureScrollbackLines(terminal);
  } catch (e) {
    console.warn('Scrollback capture failed:', e);
    return;
  }
  if (!lines || lines.length === 0) {
    // Empty buffer: drop the stored file.
    window.electronAPI.deleteTerminalHistory(terminalId).catch((e) => {
      console.warn('Scrollback remove failed:', e);
    });
    return;
  }
  const payload = { t: Date.now(), v: SCROLLBACK_VERSION, s: ackedSeq, lines };
  window.electronAPI.saveTerminalHistory(terminalId, payload).then((res) => {
    if (res?.success === false) console.warn('Scrollback persist failed:', res.error);
  }).catch((e) => {
    console.warn('Scrollback persist failed:', e);
  });
};

// Load history, migrating a legacy localStorage entry into the backend
// once when no backend file exists. Returns `{savedAt, seq, lines}` or null.
const loadScrollbackHistory = async (terminalId) => {
  // HMR remount restores the entry queued for deletion: cancel it.
  const pending = pendingScrollbackRemovals.get(terminalId);
  if (pending !== undefined) {
    clearTimeout(pending);
    pendingScrollbackRemovals.delete(terminalId);
  }
  try {
    const res = await window.electronAPI.loadTerminalHistory(terminalId);
    if (res?.success && res.exists && res.payload) {
      return parseHistoryEntry(res.payload);
    }
  } catch (e) {
    console.warn('Scrollback load failed:', e);
  }
  const legacyKey = `${LEGACY_SCROLLBACK_KEY_PREFIX}${terminalId}`;
  let raw = null;
  try {
    raw = localStorage.getItem(legacyKey);
  } catch {
    raw = null; // storage unavailable: nothing to migrate
  }
  if (raw === null) return null;
  let parsed = null;
  try {
    parsed = JSON.parse(raw);
  } catch {
    parsed = null;
  }
  const migrated = parseHistoryEntry(parsed);
  if (!migrated) {
    // Unparseable: dropping it loses nothing.
    try {
      localStorage.removeItem(legacyKey);
    } catch (e) {
      console.warn('Scrollback legacy cleanup failed:', e);
    }
    return null;
  }
  // Persist first, then delete legacy: a failed save keeps the retry source.
  let saved = false;
  try {
    const res = await window.electronAPI.saveTerminalHistory(terminalId, parsed);
    saved = res?.success !== false;
    if (!saved) console.warn('Scrollback migration save failed:', res?.error);
  } catch (e) {
    console.warn('Scrollback migration save failed:', e);
  }
  if (saved) {
    try {
      localStorage.removeItem(legacyKey);
    } catch (e) {
      console.warn('Scrollback legacy cleanup failed:', e);
    }
  }
  return migrated;
};

// Restore as plain text with `\r\n` (bare `\n` stair-steps in xterm).
const restorePlainLines = (terminal, lines, terminalId) => {
  let out = '';
  for (const text of lines) {
    if (typeof text !== 'string') continue;
    out += text + '\r\n';
  }
  // Blank filler + cursor-home: shell startup uses absolute CUPs
  // (viewport-relative in xterm); history in the viewport would be
  // overwritten. Filler pushes history above the viewport.
  const rows = terminal.rows;
  out += '\r\n'.repeat(rows);
  if (rows > 1) out += `\x1b[${rows - 1}A`;
  terminal.write(out);
  console.log('Scrollback restored for terminal:', terminalId, 'lines=', lines.length);
};

// WebGL canvas has no `preserveDrawingBuffer`, so screenshots come out
// blank in dev/test. Override: `--webgl` / `FLEXTERM_WEBGL=1`.
const ENABLE_WEBGL = !import.meta.env.DEV
  || (typeof window !== 'undefined' && window.__FLEXTERM_WEBGL__ === true);

const TerminalComponent = ({ terminalId, shellId, initialCwd, initialSaveHistory, splitDisabled, onResize, onProcessExit, onSplitTerminal, onCloseTerminal, onToggleSaveHistory, onOpenFilePath, registerFocusable, unregisterFocusable }) => {
  // Per-terminal history opt-in; toggle via prop -> ref, no remount.
  const saveHistory = effectiveSaveHistory({ saveHistory: initialSaveHistory });
  const saveHistoryRef = useRef(saveHistory);
  // Flip the ref before side effects; flushes re-check it synchronously.
  useEffect(() => {
    const was = saveHistoryRef.current;
    saveHistoryRef.current = saveHistory;
    if (was === saveHistory) return; // initial mount / unrelated re-render
    const terminal = xtermRef.current;
    if (saveHistory && terminal) {
      // ON: capture now, not only on the next flush.
      persistScrollback(terminalId, terminal, lastAckedSeqRef.current);
    } else if (!saveHistory) {
      // OFF: delete immediately so a later ON is not undone by a stale delete.
      try {
        window.electronAPI?.deleteTerminalHistory?.(terminalId).catch((e) => {
          console.warn('Scrollback remove failed:', e);
        });
      } catch (e) {
        console.warn('Scrollback remove failed:', e);
      }
    }
  }, [saveHistory, terminalId]);
  const terminalRef = useRef(null);
  // Last PTY slice seq parsed (ack watermark for scrollback captures).
  const lastAckedSeqRef = useRef(0);
  const xtermRef = useRef(null);
  const fitAddonRef = useRef(null);
  const containerRef = useRef(null);
  const [isReady, setIsReady] = useState(false);
  // Spawn failures resolve `{success:false}` (never reject): show overlay.
  const [spawnError, setSpawnError] = useState(null);
  // Retry re-runs this mount-effect closure.
  const spawnAttemptRef = useRef(null);

  // xterm has no contextmenu handler; Split targets this terminal's tabset.
  const [contextMenu, setContextMenu] = useState(null);
  const contextMenuRef = useRef(null);
  // Focus to restore on a keyboard dismissal, and a one-shot flag so the
  // async `canOpenInExplorer` update does not steal arrow-key navigation.
  const contextMenuReturnFocusRef = useRef(null);
  const contextMenuShouldFocusRef = useRef(false);
  const contextMenuClosingRef = useRef(false);

  // This terminal's cwd (same source as the status bar), openable only
  // when local for this platform. Fetched on open (gate) and on click.
  const fetchExplorerPath = async () => {
    try {
      const res = await window.electronAPI?.getTerminalCwd(terminalId);
      const cwd = res?.success ? res.cwd : null;
      return isExplorerOpenablePath(cwd) ? cwd : null;
    } catch {
      return null;
    }
  };

  const openCurrentPathInExplorer = async () => {
    const cwd = await fetchExplorerPath();
    if (!cwd) return;
    try {
      const res = await window.electronAPI.openPathInExplorer(cwd);
      if (res?.success === false) {
        console.warn('Terminal context menu: open in file manager failed:', res.error);
      }
    } catch (err) {
      console.warn('Terminal context menu: open in file manager failed:', err);
    }
  };

  const handleContextMenu = (event) => {
    event.preventDefault();
    event.stopPropagation();
    // Capture before the capture-phase close of any previous menu clears it;
    // never restore to an item of the menu being replaced.
    if (!contextMenuRef.current?.contains(document.activeElement)) {
      contextMenuReturnFocusRef.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
    }
    contextMenuShouldFocusRef.current = true;
    contextMenuClosingRef.current = false;
    // Clamp near edges so the menu stays fully visible.
    const menuWidth = 210;
    const menuHeight = 340;
    const x = Math.max(4, Math.min(event.clientX, window.innerWidth - menuWidth - 4));
    const y = Math.max(4, Math.min(event.clientY, window.innerHeight - menuHeight - 4));
    setContextMenu({
      x,
      y,
      hasSelection: Boolean(xtermRef.current?.getSelection()),
      canOpenInExplorer: false,
    });
    // Functional update: a menu closed before the fetch resolves stays closed.
    fetchExplorerPath().then((cwd) => {
      setContextMenu((prev) => (prev ? { ...prev, canOpenInExplorer: Boolean(cwd) } : prev));
    });
  };

  const closeContextMenu = (restoreFocus = false) => {
    // Both handlers can fire for one Escape; guard against double restore.
    if (contextMenuClosingRef.current) return;
    contextMenuClosingRef.current = true;
    setContextMenu(null);
    const previous = contextMenuReturnFocusRef.current;
    contextMenuReturnFocusRef.current = null;
    if (!restoreFocus) return;
    // Prefer the live textarea: right-click usually leaves focus there.
    const textarea = terminalRef.current?.querySelector?.('.xterm-helper-textarea');
    if (textarea) {
      textarea.focus();
      return;
    }
    if (previous?.isConnected && typeof previous.focus === 'function' && previous !== document.body) {
      previous.focus();
      return;
    }
    xtermRef.current?.focus?.();
  };

  useEffect(() => {
    if (!contextMenu || !contextMenuShouldFocusRef.current) return;
    contextMenuShouldFocusRef.current = false;
    focusFirstMenuItem(contextMenuRef.current);
  }, [contextMenu]);

  // Capture-phase close: a right-click elsewhere closes this menu before
  // that terminal's handler reopens its own.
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

  // Retry re-runs the mount effect's spawn attempt.
  const handleRetrySpawn = () => {
    setSpawnError(null);
    spawnAttemptRef.current?.();
  };

  // Native clipboard first: web grant is not assumed (WebKitGTK), and
  // Linux native write holds X11 selection ownership. Web = fallback.
  const copySelection = async () => {
    const selection = xtermRef.current?.getSelection();
    if (!selection) return;
    try {
      const res = await window.electronAPI?.writeClipboardText?.(selection);
      if (res?.success) return;
      if (res?.error) console.warn('Terminal: native copy failed, falling back:', res.error);
    } catch (err) {
      console.warn('Terminal: native copy failed, falling back:', err);
    }
    try {
      await navigator.clipboard?.writeText(selection);
    } catch (err) {
      console.warn('Terminal context menu: copy failed:', err);
    }
  };

  // First file link in the selection (first line only): backup for
  // paths the hover provider missed. Same resolution as Ctrl+click.
  const openSelectionInEditor = () => {
    const selection = xtermRef.current?.getSelection();
    if (!selection) return;
    const firstLine = selection.split(/\r?\n/).find((l) => l.trim()) || '';
    const match = findFileLinks(firstLine)[0];
    if (match) void openTerminalFileLink({ path: match.path, line: match.line });
  };

  // Web `readText()` never settles here; read via Rust and feed `paste()`.
  const pasteFromClipboard = async () => {
    try {
      const res = await window.electronAPI.readClipboardText();
      if (res?.success && res.text) {
        xtermRef.current?.paste(res.text);
      }
    } catch (err) {
      console.warn('Terminal: paste failed:', err);
    }
  };


  const { settings } = useSettings();

  // Latest bindings for the mount-once key handler; resize handle for
  // live-apply refits after font changes.
  const searchBindingRef = useRef(settings.shortcuts.terminalSearch);
  const copyBindingRef = useRef(settings.shortcuts.copySelection);
  const pasteBindingRef = useRef(settings.shortcuts.paste);
  const handleResizeRef = useRef(null);
  useEffect(() => {
    searchBindingRef.current = settings.shortcuts.terminalSearch;
    copyBindingRef.current = settings.shortcuts.copySelection;
    pasteBindingRef.current = settings.shortcuts.paste;
  }, [settings.shortcuts]);

  const searchAddonRef = useRef(null);
  const searchInputRef = useRef(null);
  const searchDebounceRef = useRef(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [wholeWord, setWholeWord] = useState(false);
  const [useRegex, setUseRegex] = useState(false);
  const [resultIndex, setResultIndex] = useState(-1);
  const [resultCount, setResultCount] = useState(0);

  // Latest search state for stable callbacks/key handlers.
  const searchOpenRef = useRef(false);
  const searchTermRef = useRef('');
  const searchOptionsRef = useRef({ caseSensitive: false, wholeWord: false, regex: false });
  const openSearchRef = useRef(null);
  
  // Latest values for ResizeObserver closures.
  const isReadyRef = useRef(false);
  const onResizeRef = useRef(onResize);
  const onProcessExitRef = useRef(onProcessExit);

  useEffect(() => {
    isReadyRef.current = isReady;
  }, [isReady]);

  useEffect(() => {
    onResizeRef.current = onResize;
  }, [onResize]);

  useEffect(() => {
    onProcessExitRef.current = onProcessExit;
  }, [onProcessExit]);

  // Latest callback so a fresh App callback never remounts the terminal.
  const onOpenFilePathRef = useRef(onOpenFilePath);
  useEffect(() => {
    onOpenFilePathRef.current = onOpenFilePath;
  }, [onOpenFilePath]);

  // Keep latest-state refs in sync.
  useEffect(() => {
    searchOpenRef.current = searchOpen;
  }, [searchOpen]);

  useEffect(() => {
    searchOptionsRef.current = { caseSensitive, wholeWord, regex: useRegex };
  }, [caseSensitive, wholeWord, useRegex]);

  // `onDidChangeResults` keeps index/count in sync; this only triggers.
  const performSearch = useRef((direction, term, config) => {
    const addon = searchAddonRef.current;
    if (!addon) return;

    if (!term) {
      addon.clearDecorations();
      setResultIndex(-1);
      setResultCount(0);
      return;
    }

    const options = {
      caseSensitive: config.caseSensitive,
      wholeWord: config.wholeWord,
      regex: config.regex,
      noScroll: false,
      decorations: SEARCH_DECORATIONS,
    };

    try {
      if (direction === 'prev') addon.findPrevious(term, options);
      else addon.findNext(term, options);
    } catch (error) {
      // Invalid regex: clear highlights, report no results.
      console.warn('Terminal search failed:', error);
      addon.clearDecorations();
      setResultIndex(-1);
      setResultCount(0);
    }
  }).current;

  // Drop a pending debounced search before every manual search.
  const cancelPendingSearch = () => {
    if (searchDebounceRef.current) {
      clearTimeout(searchDebounceRef.current);
      searchDebounceRef.current = null;
    }
  };

  const openSearch = () => {
    if (searchOpenRef.current) {
      // Already open: refocus the box.
      searchInputRef.current?.focus();
      searchInputRef.current?.select();
      return;
    }

    // Prefill from a single-line selection.
    let initial = searchTermRef.current;
    const terminal = xtermRef.current;
    if (terminal && terminal.hasSelection()) {
      const selection = terminal.getSelection();
      if (selection && !/[\r\n]/.test(selection)) {
        initial = selection;
      }
    }

    setSearchTerm(initial);
    searchTermRef.current = initial;
    setSearchOpen(true);
    cancelPendingSearch();

    if (initial) {
      performSearch('next', initial, searchOptionsRef.current);
    }
  };
  openSearchRef.current = openSearch;

  const closeSearch = () => {
    setSearchOpen(false);
    cancelPendingSearch();
    searchAddonRef.current?.clearDecorations();
    setResultIndex(-1);
    setResultCount(0);
    xtermRef.current?.focus();
  };

  const handleTermChange = (newTerm) => {
    setSearchTerm(newTerm);
    searchTermRef.current = newTerm;

    // Debounce so fast typing does not re-scan the buffer per keystroke.
    cancelPendingSearch();
    searchDebounceRef.current = setTimeout(() => {
      searchDebounceRef.current = null;
      performSearch('next', searchTermRef.current, searchOptionsRef.current);
    }, 120);
  };

  const handleToggleOption = (name) => {
    const next = { ...searchOptionsRef.current };
    if (name === 'caseSensitive') next.caseSensitive = !next.caseSensitive;
    else if (name === 'wholeWord') next.wholeWord = !next.wholeWord;
    else if (name === 'regex') next.regex = !next.regex;

    setCaseSensitive(next.caseSensitive);
    setWholeWord(next.wholeWord);
    setUseRegex(next.regex);
    searchOptionsRef.current = next;

    cancelPendingSearch();
    if (searchTermRef.current) {
      performSearch('next', searchTermRef.current, next);
    }
  };

  const handleNext = () => {
    cancelPendingSearch();
    performSearch('next', searchTermRef.current, searchOptionsRef.current);
  };
  const handlePrev = () => {
    cancelPendingSearch();
    performSearch('prev', searchTermRef.current, searchOptionsRef.current);
  };

  // Focus the search box as soon as the widget is shown.
  useEffect(() => {
    if (searchOpen && searchInputRef.current) {
      searchInputRef.current.focus();
      searchInputRef.current.select();
    }
  }, [searchOpen]);

  // Document-level so xterm routing does not matter; acts only when this
  // terminal is focused, and stands down while the settings modal is open.
  useEffect(() => {
    const handleKeyDown = (event) => {
      if (!containerRef.current || !containerRef.current.contains(document.activeElement)) {
        return;
      }
      if (document.querySelector('.settings-overlay')) {
        return;
      }
      if (matchesBinding(event, searchBindingRef.current)) {
        event.preventDefault();
        event.stopPropagation();
        openSearchRef.current?.();
      } else if (matchesBinding(event, copyBindingRef.current)) {
        event.preventDefault();
        event.stopPropagation();
        copySelection();
      } else if (
        matchesBinding(event, pasteBindingRef.current) &&
        // Not in the find widget: that input pastes natively.
        document.activeElement !== searchInputRef.current
      ) {
        event.preventDefault();
        event.stopPropagation();
        pasteFromClipboard();
      }
    };

    // Capture phase: intercept before xterm or the layout.
    document.addEventListener('keydown', handleKeyDown, true);
    return () => {
      document.removeEventListener('keydown', handleKeyDown, true);
    };
  }, []);

  // Live-apply appearance; a font-size change refits the character grid.
  useEffect(() => {
    const terminal = xtermRef.current;
    if (!terminal) return;
    try {
      terminal.options.theme = getTheme(settings.theme).theme;
      terminal.options.fontFamily = settings.fontFamily;
      terminal.options.cursorBlink = settings.cursorBlink;
      if (terminal.options.fontSize !== settings.fontSize) {
        terminal.options.fontSize = settings.fontSize;
        fitAddonRef.current?.fit();
      }
      terminal.refresh(0, Math.max(0, terminal.rows - 1));
      handleResizeRef.current?.();
    } catch (e) {
      console.warn('Live-apply terminal options failed:', e);
    }
  }, [settings.theme, settings.fontFamily, settings.fontSize, settings.cursorBlink]);

  // Resolve against this terminal's live cwd; no cwd => drop (never
  // resolve against the app process).
  const openTerminalFileLink = async (parsed) => {
    if (!parsed || !onOpenFilePathRef.current) return;
    let cwd = null;
    try {
      const res = await window.electronAPI?.getTerminalCwd(terminalId);
      cwd = res?.success ? (res.cwd ?? null) : null;
    } catch {
      cwd = null;
    }
    const absolute = resolveFileLinkPath(parsed, cwd);
    if (!absolute) return;
    onOpenFilePathRef.current(absolute, parsed.line ?? null, terminalId);
  };

  useEffect(() => {
    if (!terminalRef.current) return;

    // Cleanup flag: async scrollback load may resolve after teardown.
    let disposed = false;

    // Appearance from settings; the live-apply effect keeps it in sync.
    const terminal = new Terminal({
      theme: getTheme(settings.theme).theme,
      fontFamily: settings.fontFamily,
      fontSize: settings.fontSize,
      cursorBlink: settings.cursorBlink,
      allowProposedApi: true,
      scrollback: SCROLLBACK_LINES,
      // OSC 8: only `file://`, Ctrl/Cmd-gated; http handled by WebLinksAddon.
      linkHandler: {
        allowNonHttpProtocols: true,
        activate: (event, uri) => {
          if (!uri.startsWith('file:')) return;
          if (!event.ctrlKey && !event.metaKey) return;
          const path = parseFileDropPath(uri);
          if (path) void openTerminalFileLink({ path, line: null });
        },
      },
    });

    const fitAddon = new FitAddon();
    terminal.loadAddon(fitAddon);
    
    // WebGL skipped in dev/test (ENABLE_WEBGL) for screenshots/a11y.
    let webglAddon = null;
    if (ENABLE_WEBGL) {
      try {
        webglAddon = new WebglAddon();
        webglAddon.onContextLoss(() => {
          webglAddon.dispose();
        });
        terminal.loadAddon(webglAddon);
        console.log('WebGL renderer loaded successfully for terminal:', terminalId);
      } catch (error) {
        console.warn('WebGL renderer not supported, falling back to canvas renderer:', error);
      }
    }

    // Search addon for the find widget; loaded before open.
    const searchAddon = new SearchAddon();
    terminal.loadAddon(searchAddon);
    searchAddonRef.current = searchAddon;
    const searchResultsDisposable = searchAddon.onDidChangeResults((results) => {
      setResultIndex(results.resultIndex);
      setResultCount(results.resultCount);
    });

    // Route via opener plugin (window.open never reaches the OS browser);
    // xterm fires on plain mouseup, so gate on Ctrl/Cmd.
    const webLinksAddon = new WebLinksAddon((event, uri) => {
      if (!event.ctrlKey && !event.metaKey) return;
      openUrl(uri).catch((err) => console.warn('Failed to open link:', err));
    });
    terminal.loadAddon(webLinksAddon);

    // Plain-text file paths; `provideLinks` is hover-only, IPC on activation.
    // Ranges: start x = index + 1, end x exclusive, y 1-based.
    const fileLinkProvider = {
      provideLinks(bufferLineNumber, callback) {
        const bufferLine = terminal.buffer.active.getLine(bufferLineNumber - 1);
        if (!bufferLine) return callback(undefined);
        const links = findFileLinks(bufferLine.translateToString(true)).map((match) => ({
          range: {
            start: { x: match.start + 1, y: bufferLineNumber },
            end: { x: match.end, y: bufferLineNumber },
          },
          text: match.text,
          activate: (event) => {
            if (!event.ctrlKey && !event.metaKey) return;
            void openTerminalFileLink({ path: match.path, line: match.line });
          },
        }));
        callback(links.length ? links : undefined);
      },
    };
    const fileLinkDisposable = terminal.registerLinkProvider(fileLinkProvider);

    // Debounced resize, refs to avoid stale closures.
    let resizeTimeout;
    const lastDimensions = { cols: 0, rows: 0 };
    
    const handleResize = () => {
      if (resizeTimeout) clearTimeout(resizeTimeout);
      
      resizeTimeout = setTimeout(() => {
        if (disposed || !terminal || !fitAddonRef.current) return;

        // Zero dimensions when hidden/dragged.
        const element = terminalRef.current;
        if (!element || element.offsetWidth === 0 || element.offsetHeight === 0) {
          return;
        }

        try {
          fitAddon.fit();

          const { cols, rows } = terminal;

          if (cols <= 0 || rows <= 0 || isNaN(cols) || isNaN(rows)) {
            return;
          }

          if (cols === lastDimensions.cols && rows === lastDimensions.rows) {
            return;
          }

          // Unspawned: don't record, or post-spawn resize sees "unchanged".
          // Parent's onResize is the sole resize IPC owner.
          if (!isReadyRef.current) return;

          terminal.refresh(0, rows - 1);

          // Record only after dispatch.
          if (onResizeRef.current) {
            onResizeRef.current(cols, rows);
          }
          lastDimensions.cols = cols;
          lastDimensions.rows = rows;
        } catch (e) {
          console.warn('Resize error:', e);
        }
      }, 100);
    };

    // Restore only after open + final fit; live output gates until then,
    // so it can never be ordered above restored history. One load per
    // mount, shared with the spawn handshake. OFF: never load.
    const historyPromise = shouldLoadHistory(saveHistoryRef.current)
      ? loadScrollbackHistory(terminalId)
      : Promise.resolve(null);

    // Seed the watermark before any flush can read it: restored content
    // already covers slices up to `seq`, so capturing it must carry at
    // least that seq or reattach replays the same slices on top.
    // First-registered, so it runs before the spawn handshake and restore.
    let historySettled = false;
    historyPromise.then((history) => {
      historySettled = true;
      if (history && typeof history.seq === 'number') {
        lastAckedSeqRef.current = Math.max(lastAckedSeqRef.current, history.seq);
      }
    }, () => {
      historySettled = true;
    });

    // Ack after parse (write callback), not on enqueue.
    const ackData = (seq) => {
      if (seq != null) {
        // Watermark never regresses: a replayed slice at or below the
        // seeded history seq is already in the restored scrollback.
        lastAckedSeqRef.current = Math.max(lastAckedSeqRef.current, seq);
        window.electronAPI?.ackTerminalData?.(terminalId, seq);
      }
    };

    let restoreWritten = false;
    let restoreStarted = false;
    let pendingOutput = [];
    const writeRestoreOnce = () => {
      if (restoreStarted) return;
      restoreStarted = true;
      const writeRestored = (history) => {
        if (disposed) return; // unmounted while loading: nothing to write
        if (history) {
          restorePlainLines(terminal, history.lines, terminalId);
        }
        restoreWritten = true;
        for (const { out, seq } of pendingOutput) {
          terminal.write(out, () => ackData(seq));
        }
        pendingOutput = [];
      };
      // Gate must open even if the load misbehaves.
      historyPromise.then(writeRestored, () => writeRestored(null));
    };

    // Rows increases pad dead space below the prompt, so write the
    // restore only after a settle re-fit, never on the first fit.
    let restoreSettleTimer = null;
    const scheduleRestoreAfterSettle = () => {
      if (restoreSettleTimer !== null || restoreWritten) return;
      restoreSettleTimer = setTimeout(() => {
        restoreSettleTimer = null;
        if (disposed) return;
        try {
          fitAddon.fit(); // re-fit to the now-settled container
        } catch (e) {
          // keep last good size
        }
        writeRestoreOnce();
      }, 250);
    };

    // Tracked retries so cleanup cancels a pending open.
    let openTerminalTimer = null;
    const scheduleOpenTerminal = (delay) => {
      if (disposed) return;
      openTerminalTimer = setTimeout(() => {
        openTerminalTimer = null;
        openTerminal();
      }, delay);
    };
    const openTerminal = () => {
      if (disposed) return;
      if (terminalRef.current && terminalRef.current.offsetWidth > 0 && terminalRef.current.offsetHeight > 0) {
        try {
          terminal.open(terminalRef.current);
          fitAddon.fit();
          scheduleRestoreAfterSettle();
          handleResize();
        } catch (error) {
          console.warn('Error opening terminal:', error);
          scheduleOpenTerminal(100);
        }
      } else {
        scheduleOpenTerminal(10);
      }
    };

    openTerminal();

    xtermRef.current = terminal;

    fitAddonRef.current = fitAddon;
    handleResizeRef.current = handleResize;

    let dataHandler = null;
    let exitHandler = null;
    let dataListener = null;
    let exitListener = null;
    let inputDisposable = null;

    if (window.electronAPI) {
      dataHandler = (id, data, seq) => {
        if (id !== terminalId || !terminal) return;
        const out = data;
        if (!out || out.length === 0) return;
        if (!restoreWritten) {
          // Gate until restore; keep seq for post-parse ack.
          pendingOutput.push({ out, seq });
          return;
        }
        terminal.write(out, () => ackData(seq));
      };

      exitHandler = (id, exitCode) => {
        if (id === terminalId && terminal) {
          if (onProcessExitRef.current) {
            onProcessExitRef.current(terminalId, exitCode);
          }
        }
      };

      dataListener = window.electronAPI.onTerminalData(terminalId, dataHandler);
      exitListener = window.electronAPI.onTerminalExit(exitHandler);

      // Handshake: last capture's ack watermark + stamp; a surviving PTY
      // replays everything above it. `initialCwd` = inherited spawn dir
      // (null → home). Retry re-runs this attempt; check the resolved
      // value too (failures resolve, never reject).
      const attemptSpawn = () => {
        return historyPromise
          .then((history) => {
            // Unmounted while history read pending: no owner.
            if (disposed) return null;
            const sinceMs = history ? history.savedAt : 0;
            const sinceSeq = history ? history.seq : 0;
            return window.electronAPI.createTerminal(
              terminalId, shellId, sinceMs, initialCwd, sinceSeq,
            );
          })
          .then((result) => {
            if (result === null) return; // disposed before spawn
            if (result && result.success === false) {
              if (!disposed) {
                console.error('Failed to create terminal:', terminalId, result.error);
                setSpawnError(result.error || 'Failed to create terminal');
              }
              return;
            }
            if (disposed) {
              // Spawned after unmount: close the ownerless PTY.
              window.electronAPI.closeTerminal(terminalId).catch(() => {});
              return;
            }
            console.log('Terminal created successfully:', terminalId);
            setSpawnError(null);
            setIsReady(true);
            isReadyRef.current = true; // Update ref immediately for any pending resize

            inputDisposable = terminal.onData((data) => {
              window.electronAPI.writeTerminal(terminalId, data);
            });

            handleResize();
          })
          .catch((error) => {
            if (disposed) return;
            console.error('Failed to create terminal:', terminalId, error);
            setSpawnError(error?.message || String(error) || 'Failed to create terminal');
          });
      };
      spawnAttemptRef.current = attemptSpawn;
      attemptSpawn();
    }

    const resizeObserver = new ResizeObserver(handleResize);
    if (terminalRef.current) {
      resizeObserver.observe(terminalRef.current);
    }

    // Flush on timer + hide/pagehide (hidden WebView2 throttles timers);
    // `onWriteParsed` dirtiness skips idle terminals. Never per keystroke.
    let scrollbackDirty = true; // the restore above just wrote content
    const scrollbackParsedDisposable = terminal.onWriteParsed(() => {
      scrollbackDirty = true;
    });
    const flushScrollback = () => {
      // OFF: write nothing, keep dirty so a later ON captures.
      if (!shouldSaveHistory(saveHistoryRef.current)) return;
      // History still loading: the buffer holds no restored content yet,
      // so capturing now would overwrite the stored entry with seq 0 (or
      // delete it as empty). Stay dirty; the next flush persists the seed.
      if (!historySettled) return;
      if (!scrollbackDirty) return;
      scrollbackDirty = false;
      persistScrollback(terminalId, terminal, lastAckedSeqRef.current);
    };
    const flushTimer = setInterval(flushScrollback, SCROLLBACK_FLUSH_INTERVAL_MS);
    const handleVisibilityChange = () => {
      if (document.hidden) flushScrollback();
    };
    window.addEventListener('pagehide', flushScrollback);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      disposed = true;
      isReadyRef.current = false;
      spawnAttemptRef.current = null;
      if (openTerminalTimer !== null) {
        clearTimeout(openTerminalTimer);
        openTerminalTimer = null;
      }
      console.log('Cleaning up terminal:', terminalId);

      // Deferred history removal: a remount (HMR) cancels it.
      clearInterval(flushTimer);
      window.removeEventListener('pagehide', flushScrollback);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      try {
        scrollbackParsedDisposable.dispose();
      } catch (error) {
        console.warn('Error disposing scrollback handler:', error);
      }
      try {
        clearTimeout(pendingScrollbackRemovals.get(terminalId));
        pendingScrollbackRemovals.set(
          terminalId,
          setTimeout(() => {
            pendingScrollbackRemovals.delete(terminalId);
            try {
              window.electronAPI.deleteTerminalHistory(terminalId).catch((error) => {
                console.warn('Error removing scrollback file:', error);
              });
            } catch (error) {
              console.warn('Error removing scrollback file:', error);
            }
          }, SCROLLBACK_REMOVE_GRACE_MS)
        );
      } catch (error) {
        console.warn('Error scheduling scrollback removal:', error);
      }

      if (resizeTimeout) clearTimeout(resizeTimeout);

      // Cancel pending settle-restore.
      if (restoreSettleTimer !== null) {
        clearTimeout(restoreSettleTimer);
        restoreSettleTimer = null;
      }

      resizeObserver.disconnect();
      
      if (inputDisposable) {
        try {
          inputDisposable.dispose();
        } catch (error) {
          console.warn('Error disposing input handler:', error);
        }
      }
      
      if (window.electronAPI) {
        console.log('Closing terminal in main process:', terminalId);
        window.electronAPI.closeTerminal(terminalId);
        
        if (dataListener) {
          window.electronAPI.removeListener('terminal-data', dataListener, terminalId);
        }
        if (exitListener) {
          window.electronAPI.removeListener('terminal-exit', exitListener);
        }
      }
      
      // Dispose WebGL explicitly.
      if (webglAddon) {
        try {
          webglAddon.dispose();
        } catch (e) {
          console.warn('Error disposing WebGL addon:', e);
        }
      }

      // Tear down search (addon itself disposed with the terminal).
      if (searchDebounceRef.current) {
        clearTimeout(searchDebounceRef.current);
        searchDebounceRef.current = null;
      }
      try {
        searchResultsDisposable.dispose();
      } catch (e) {
        console.warn('Error disposing search results handler:', e);
      }
      try {
        searchAddon.clearDecorations();
      } catch (e) {
        console.warn('Error clearing search decorations:', e);
      }
      searchAddonRef.current = null;
      try {
        fileLinkDisposable.dispose();
      } catch (e) {
        console.warn('Error disposing file link provider:', e);
      }

      if (terminal) {
        console.log('Disposing terminal instance:', terminalId);
        try {
          setTimeout(() => {
            if (terminal) {
              terminal.dispose();
            }
          }, 100);
        } catch (error) {
          console.warn('Error disposing terminal:', error);
        }
      }
    };  }, [terminalId, shellId, initialCwd]);

  // `isReady` dep re-runs this once the terminal exists.
  useEffect(() => {
    if (registerFocusable && xtermRef.current) {
      const focusFunction = () => {
        if (xtermRef.current && terminalRef.current) {
          xtermRef.current.focus();
        }
      };
      
      // Container ref enables the already-focused no-op check.
      registerFocusable(terminalId, focusFunction, 'terminal', containerRef);
      
      return () => {
        if (unregisterFocusable) {
          unregisterFocusable(terminalId);
        }
      };
    }
  }, [terminalId, registerFocusable, unregisterFocusable, isReady]);

  return (
    <div
      className="terminal-container"
      ref={containerRef}
      onContextMenu={handleContextMenu}
      // Theme background for the padding ring / spawn-error overlay.
      style={{ '--terminal-bg': getTheme(settings.theme).theme.background }}
    >
      <div className="terminal-wrapper">
        {/* FitAddon measures parentElement; outer wrapper owns the ring. */}
        <div
          ref={terminalRef}
          className="terminal-xterm-host"
        />
      </div>
      {spawnError && (
        <div className="terminal-spawn-error" role="alert">
          <div className="terminal-spawn-error-text">
            <div className="terminal-spawn-error-title">Terminal failed to start</div>
            <div className="terminal-spawn-error-detail">{spawnError}</div>
          </div>
          <button
            type="button"
            className="terminal-spawn-error-retry"
            onClick={handleRetrySpawn}
          >
            Retry
          </button>
        </div>
      )}
      {contextMenu && (
        <div
          ref={contextMenuRef}
          className="terminal-context-menu"
          style={{ left: contextMenu.x, top: contextMenu.y }}
          role="menu"
          onKeyDown={(event) => handleMenuKeyDown(event, {
            container: contextMenuRef.current,
            onClose: () => closeContextMenu(true),
          })}
        >
          {/* Split is a no-op inside a maximized tabset. */}
          <button type="button" role="menuitem" className="terminal-context-menu-item"
            disabled={!!splitDisabled}
            title={splitDisabled ? 'Split is disabled while this tabset is maximized' : undefined}
            onClick={() => { closeContextMenu(); onSplitTerminal?.(); }}>
            <SplitSquareHorizontal size={13} strokeWidth={1.8} aria-hidden="true" />
            Split
          </button>
          <div className="terminal-context-menu-separator" />
          <button type="button" role="menuitem" className="terminal-context-menu-item"
            disabled={!contextMenu.canOpenInExplorer}
            title={contextMenu.canOpenInExplorer ? undefined : 'Current path is not available in the file manager'}
            onClick={() => { closeContextMenu(); openCurrentPathInExplorer(); }}>
            <FolderOpen size={13} strokeWidth={1.8} aria-hidden="true" />
            {openCurrentPathLabel()}
          </button>
          <div className="terminal-context-menu-separator" />
          <button type="button" role="menuitem" className="terminal-context-menu-item"
            disabled={!contextMenu.hasSelection}
            onClick={() => { closeContextMenu(); copySelection(); }}>
            <Copy size={13} strokeWidth={1.8} aria-hidden="true" />
            Copy
          </button>
          <button type="button" role="menuitem" className="terminal-context-menu-item"
            disabled={!contextMenu.hasSelection}
            onClick={() => { closeContextMenu(); openSelectionInEditor(); }}>
            <FolderOpen size={13} strokeWidth={1.8} aria-hidden="true" />
            Open selection in editor
          </button>
          <div className="terminal-context-menu-separator" />
          <button type="button" role="menuitem" className="terminal-context-menu-item"
            onClick={() => { closeContextMenu(); openSearchRef.current?.(); }}>
            <Search size={13} strokeWidth={1.8} aria-hidden="true" />
            Search in terminal
          </button>
          <button type="button" role="menuitem" className="terminal-context-menu-item"
            onClick={() => { closeContextMenu(); xtermRef.current?.clear(); }}>
            <Eraser size={13} strokeWidth={1.8} aria-hidden="true" />
            Clear terminal
          </button>
          {/* History toggle; reactive prop keeps menu/HST/flushes in sync. */}
          <button type="button" role="menuitem" className="terminal-context-menu-item"
            onClick={() => { closeContextMenu(); onToggleSaveHistory?.(terminalId); }}>
            <History size={13} strokeWidth={1.8} aria-hidden="true" />
            {contextMenuHistoryLabel(saveHistory)}
          </button>
          <div className="terminal-context-menu-separator" />
          <button type="button" role="menuitem" className="terminal-context-menu-item"
            onClick={() => { closeContextMenu(); onCloseTerminal?.(); }}>
            <X size={13} strokeWidth={1.8} aria-hidden="true" />
            Close tab
          </button>
        </div>
      )}
      {searchOpen && (
        <TerminalSearch
          term={searchTerm}
          onTermChange={handleTermChange}
          caseSensitive={caseSensitive}
          wholeWord={wholeWord}
          regex={useRegex}
          onToggleOption={handleToggleOption}
          resultIndex={resultIndex}
          resultCount={resultCount}
          onNext={handleNext}
          onPrev={handlePrev}
          onClose={closeSearch}
          inputRef={searchInputRef}
        />
      )}
    </div>
  );
};

export default TerminalComponent;
