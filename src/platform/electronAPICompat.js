// `window.electronAPI` over Tauri invoke/Channel, Electron names unchanged.
import { invoke, Channel } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';

// `terminal-data` is keyed by terminal id (avoids O(N) fan-out per chunk);
// `terminal-exit` broadcasts (rare).
const terminalDataListeners = new Map(); // terminalId -> Set<cb>
const listeners = { 'terminal-exit': new Set() };
const live = new Map(); // terminalId -> { data, exit } to keep refs alive

// Output arrives as `"<seq>:<base64>"`: raw-byte channels serialise as JSON
// number arrays (slow). Base64 has no `:`, so first-colon split is safe.
// `seq` is the ack key, acked once `terminal.write` parses the bytes.
const decodeBase64 =
  typeof Uint8Array.fromBase64 === 'function'
    ? (b64) => Uint8Array.fromBase64(b64)
    : (b64) => {
        const bin = atob(b64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        return bytes;
      };

const splitDataPayload = (payload) => {
  try {
    if (typeof payload !== 'string') return { seq: null, bytes: new Uint8Array() };
    const colon = payload.indexOf(':');
    if (colon < 0) return { seq: null, bytes: decodeBase64(payload) };
    const seq = Number(payload.slice(0, colon));
    return { seq: Number.isFinite(seq) ? seq : null, bytes: decodeBase64(payload.slice(colon + 1)) };
  } catch {
    // Malformed chunk must not throw into the dispatcher.
    return { seq: null, bytes: new Uint8Array() };
  }
};

// IPC contract: every command resolves `{success, ...}` / failure envelope,
// never rejects. `invoke` may reject or return a non-envelope.
const errorMessage = (e) => (e instanceof Error ? e.message : String(e ?? 'IPC invocation failed'));
const isEnvelope = (v) => v !== null && typeof v === 'object' && typeof v.success === 'boolean';
const safeInvoke = async (command, args) => {
  try {
    const result = args === undefined ? await invoke(command) : await invoke(command, args);
    return isEnvelope(result)
      ? result
      : { success: false, error: `Malformed response from ${command}` };
  } catch (e) {
    return { success: false, error: errorMessage(e) };
  }
};

window.electronAPI = {
  // `sinceSeq` preferred over `sinceMs` for reattach replay (fallback if no
  // seq captured); `cwd` is ignored when null/not a directory.
  async createTerminal(terminalId, shellId, sinceMs = null, cwd = null, sinceSeq = null) {
    if (typeof terminalId !== 'string' || terminalId === '') {
      return { success: false, error: 'createTerminal requires a terminalId' };
    }
    const data = new Channel();
    data.onmessage = (payload) => {
      try {
        const { seq, bytes } = splitDataPayload(payload); // "<seq>:<base64>" -> Uint8Array
        const cbs = terminalDataListeners.get(terminalId);
        if (cbs) for (const cb of cbs) cb(terminalId, bytes, seq);
      } catch {
        // Bad chunk must not break the channel for later chunks.
      }
    };
    const exit = new Channel();
    // Only unexpected exits fire (explicit close sets backend `closing`).
    exit.onmessage = (payload) => {
      live.delete(terminalId);
      for (const cb of listeners['terminal-exit']) cb(terminalId, payload?.exitCode ?? null);
    };
    // Keep refs only once spawn is confirmed; `existed:true` passes through.
    const result = await safeInvoke('create_terminal', {
      terminalId, shellId, onData: data, onExit: exit, sinceMs, cwd, sinceSeq,
    });
    if (result.success) live.set(terminalId, { data, exit });
    return result;
  },
  // OSC 7 cwd (null when unknown), for split/new-tab inheritance.
  getTerminalCwd: (terminalId) => safeInvoke('get_terminal_cwd', { terminalId }),
  // One-shot status-bar metadata: pid on both OSes, busy/foreground
  // name on Unix (nulls on Windows / probe failure).
  getTerminalMetadata: (terminalId) => safeInvoke('get_terminal_metadata', { terminalId }),
  writeTerminal: (terminalId, data) => safeInvoke('write_terminal', { terminalId, data }),
  // `navigator.clipboard.readText()` hangs in WebKitGTK/WebView2; native
  // first, web API only as fallback (TerminalComponent copySelection).
  readClipboardText: () => safeInvoke('read_clipboard_text'),
  writeClipboardText: (text) => safeInvoke('write_clipboard_text', { text }),
  resizeTerminal: (terminalId, cols, rows) => safeInvoke('resize_terminal', { terminalId, cols, rows }),
  closeTerminal: (terminalId) => {
    // Exit channel never fires for explicit close; drop refs or leak.
    live.delete(terminalId);
    return safeInvoke('close_terminal', { terminalId });
  },
  // Ack one slice after parse; fire-and-forget (never branched on).
  ackTerminalData(terminalId, seq) {
    if (seq == null) return;
    void safeInvoke('pty_data_ack', { terminalId, seq });
  },
  getAvailableShells: () => safeInvoke('get_available_shells'),

  // Scrollback files under the config dir, stored verbatim. Load with
  // nothing stored: `{exists:false}` and **no** `payload` key.
  saveTerminalHistory: (terminalId, payload) =>
    safeInvoke('save_terminal_history', { terminalId, payload }),
  loadTerminalHistory: (terminalId) => safeInvoke('load_terminal_history', { terminalId }),
  deleteTerminalHistory: (terminalId) => safeInvoke('delete_terminal_history', { terminalId }),

  // Custom shell profiles: raw records, built-ins excluded; save replaces
  // the whole list (missing ids assigned backend-side).
  getCustomShells: () => safeInvoke('get_custom_shells'),
  saveShells: (shells) => safeInvoke('save_shells', { shells }),

  // UTF-8 only (binary fails); write creates missing parent directories.
  readTextFile: (path) => safeInvoke('read_text_file', { path }),
  writeTextFile: (path, content) => safeInvoke('write_text_file', { path, content }),
  // Reveal in file manager; exit code never surfaced (non-zero on success).
  revealFileInExplorer: (path) => safeInvoke('reveal_file_in_explorer', { path }),
  // Directory only; backend rejects non-directories.
  openPathInExplorer: (path) => safeInvoke('open_path_in_explorer', { path }),
  // Push-based mtime watch: `mtimeMs` is the initial baseline, null =
  // unstattable. Refcounted per path; repeat watch does not reset the
  // backend baseline, so re-watch pairs with unwatch.
  watchFileMtime: (path) => safeInvoke('watch_file_mtime', { path }),
  unwatchFileMtime: (path) => safeInvoke('unwatch_file_mtime', { path }),
  // `listen` resolves to unlisten; callback gets payload directly.
  onTerminalCwdChanged(cb) {
    return listen('terminal-cwd-changed', (event) => cb(event.payload));
  },
  onTerminalMetadataChanged(cb) {
    return listen('terminal-metadata-changed', (event) => cb(event.payload));
  },
  onFileMtimeChanged(cb) {
    return listen('file-mtime-changed', (event) => cb(event.payload));
  },
  // Drain pending CLI open-requests; empty when nothing is queued.
  takePendingOpens: () => safeInvoke('take_pending_opens_cmd'),
  // Returns the callback for `removeListener` on unmount.
  onTerminalData(terminalId, cb) {
    let cbs = terminalDataListeners.get(terminalId);
    if (!cbs) terminalDataListeners.set(terminalId, (cbs = new Set()));
    cbs.add(cb);
    return cb;
  },
  onTerminalExit(cb) { listeners['terminal-exit'].add(cb); return cb; },
  // `terminal-data` needs the id (prunes empty buckets); others are Sets.
  removeListener(channel, listener, terminalId) {
    if (channel === 'terminal-data') {
      if (terminalId !== undefined) {
        const cbs = terminalDataListeners.get(terminalId);
        if (cbs) {
          cbs.delete(listener);
          if (cbs.size === 0) terminalDataListeners.delete(terminalId);
        }
      } else {
        for (const [id, cbs] of terminalDataListeners) {
          cbs.delete(listener);
          if (cbs.size === 0) terminalDataListeners.delete(id);
        }
      }
      return;
    }
    listeners[channel]?.delete(listener);
  },
  windowControl: (action) => safeInvoke('window_control', { action }),

  // Layout is a JSON *object*, stored verbatim. `loadLayout` with nothing
  // stored omits `layoutJson` — that absence drives the default fallback.
  saveLayout: (layoutJson) => safeInvoke('save_layout', { layoutJson }),
  loadLayout: () => safeInvoke('load_layout'),

  // `savePreset` overwrites a same-named preset; applying is renderer-side.
  listPresets: () => safeInvoke('list_presets'),
  savePreset: (name, layoutJson) => safeInvoke('save_preset', { name, layoutJson }),
  deletePreset: (name) => safeInvoke('delete_preset', { name }),

  // Partial camelCase patch; `setQuakeShortcut` persists only once live.
  getSettings: () => safeInvoke('get_settings'),
  saveSettings: (patch) => safeInvoke('save_settings', { patch }),
  setQuakeShortcut: (shortcut) => safeInvoke('set_quake_shortcut', { shortcut }),
  // `delta` in percentage points; backend clamps 10–100 and live-resizes.
  adjustQuakeHeight: (delta) => safeInvoke('adjust_quake_height', { delta }),
};
