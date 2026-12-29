// OS file drops: `text/uri-list` is best-effort (WebView2 usually sends
// none, and `File` has no `path`). Fallback reads bytes in memory, no
// path binding. Native Tauri drag-drop stays off: it kills HTML5 drag.
// 10 MiB cap enforced up front so oversized files are never read.
export const MAX_DROP_FILE_SIZE = 10 * 1024 * 1024;

// First `file:` URI → local path (drive or UNC form), or null. Comments
// and non-file lines are skipped; malformed encoding keeps the raw path.
export function parseFileDropPath(uriList) {
  if (!uriList || typeof uriList !== 'string') return null;
  for (const rawLine of uriList.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    if (!/^file:/i.test(line)) continue;
    let path;
    try {
      const url = new URL(line);
      if (url.host) {
        path = `\\\\${url.host}${url.pathname}`;
      } else {
        // Leading slash before a drive letter is a URI artifact.
        path = url.pathname;
        if (/^\/[A-Za-z]:/.test(path)) path = path.slice(1);
      }
      try {
        path = decodeURIComponent(path);
      } catch {
        // Keep the raw path.
      }
    } catch {
      path = line.replace(/^file:\/\/\/?/i, '');
      try {
        path = decodeURIComponent(path);
      } catch {
        // keep raw
      }
    }
    if (path) return path;
  }
  return null;
}

// Missing/non-numeric size is not oversized (backend cap is the backstop).
export function isOversizedDrop(size) {
  return typeof size === 'number' && Number.isFinite(size) && size > MAX_DROP_FILE_SIZE;
}

// Invalid UTF-8 is the app's definition of "binary" (`read_to_string`
// rejects it); other errors surface as-is.
export function classifyReadError(error) {
  const message = String(error ?? '');
  if (/utf-?8/i.test(message)) {
    return 'The file is not a valid text file (binary content).';
  }
  return message || 'The file could not be read.';
}

// Last segment, either separator.
export function fileBaseName(path) {
  if (!path) return '';
  const parts = String(path).split(/[\\/]/);
  return parts[parts.length - 1] || String(path);
}

// UTF-8 decode with `fatal: true`: `File.text()` would silently replace
// invalid bytes with U+FFFD instead of rejecting binary content.
export function decodeDroppedText(bytes) {
  if (bytes == null) return null;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}
