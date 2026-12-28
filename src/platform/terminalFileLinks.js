// Ctrl+click file paths in terminal output → open in the Monaco editor.
//
// Pure parsing / resolution logic (no DOM, no IPC); TerminalComponent.jsx
// feeds it buffer lines and forwards the resolved absolute path to App's
// `openFilePathInEditor` funnel. The backend `read_text_file` guards
// (regular file, ≤ 20 MiB, UTF-8) stay the final arbiter — a candidate
// that does not resolve to a readable file just toasts, like Ctrl+O.
//
// Accepted shapes (see `isFileLinkCandidate`):
//   - absolute: /home/u/x.rs, C:\x\y.rs, C:/x/y.rs, \\server\share\f.txt
//   - relative: ./x.rs, ../x/y.rs, ~/x.rs
//   - any path containing a separator, or a bare `name.ext`
// Rejected: URLs (WebLinksAddon's job), bare words, `a/b` with no
// extension, pure numbers (`1/2`), `C:` alone. Trailing `:line` /
// `:line:col` is stripped and returned as `line` (the editor reveals it).
// Surrounding quotes/brackets and trailing `,.!?;` punctuation are trimmed.

const TOKEN_RE = /[^\s"'`]+/g;

// Characters that may surround a path in prose / shell output.
const LEADING_TRIM = /^[\[(<]+/;
const TRAILING_TRIM = /[,;]+$/;
// A bare `name.ext`: non-empty stem, 1–10 char alphanumeric extension
// that is not all digits (so `v1.2` and `1.2.3` are not files).
const BARE_FILE_RE = /^[^/\\]+?\.([A-Za-z0-9]{1,10})$/;
const DRIVE_RE = /^[A-Za-z]:[\\/]/;
const UNC_RE = /^\\\\/;

function isFileLinkCandidate(path) {
  if (!path) return false;
  if (path.includes('://')) return false; // URLs: WebLinksAddon owns these
  if (DRIVE_RE.test(path) || UNC_RE.test(path) || path.startsWith('/')) return true;
  if (path.startsWith('./') || path.startsWith('../') || path.startsWith('~/') || path.startsWith('~\\')) {
    return true;
  }
  if (path.includes('/') || path.includes('\\')) {
    // A separator alone is not enough (`a/b`, `1/2`): the basename needs a
    // dot, as in `src/main.rs` or `foo/bar.txt`.
    const base = path.split(/[\\/]/).pop() || '';
    return base.includes('.');
  }
  const match = BARE_FILE_RE.exec(path);
  return Boolean(match && /[A-Za-z]/.test(match[1]));
}

// Strip one trailing `:digits` (non-zero); returns [head, n] or null.
function numericTail(s) {
  const idx = s.lastIndexOf(':');
  if (idx < 0) return null;
  const tail = s.slice(idx + 1);
  if (!tail || !/^\d+$/.test(tail)) return null;
  const n = Number(tail);
  return n > 0 ? [s.slice(0, idx), n] : null;
}

function looksLikePath(s) {
  return s.includes('/') || s.includes('\\') || (s.split(/[\\/]/).pop() || '').includes('.');
}

/**
 * Parse one candidate token into `{ path, line }` or null when it is not a
 * file-link candidate. Trims surrounding brackets/quotes and trailing
 * `,;` punctuation, then strips a `:line` / `:line:col` suffix.
 */
export function parseFileLinkText(raw) {
  if (!raw || typeof raw !== 'string') return null;
  let text = raw.trim().replace(/^["'`]+/, '').replace(/["'`]+$/, '')
    .replace(LEADING_TRIM, '').replace(TRAILING_TRIM, '');
  if (!text) return null;
  let line = null;
  const first = numericTail(text);
  if (first) {
    const [head, n] = first;
    const second = numericTail(head);
    if (second) {
      // `path:line:col` — the line is the inner number.
      const [base, lineNo] = second;
      if (!looksLikePath(base)) return null;
      text = base;
      line = lineNo;
    } else if (looksLikePath(head)) {
      text = head;
      line = n;
    }
  }
  // A sentence-final `.` is prose, not part of the path — drop it only
  // when what remains is still a candidate.
  if (text.endsWith('.') && isFileLinkCandidate(text.slice(0, -1))) {
    text = text.slice(0, -1);
  }
  // A trailing `)` / `]` / `>` from enclosing prose was not part of the
  // path; only drop it when what remains is still a candidate (a path may
  // legitimately end in `)` on disk, but that is far rarer than prose).
  if (/[)\]}>$]$/.test(text)) {
    const trimmed = text.replace(/[)\]}>$]+$/, '');
    if (isFileLinkCandidate(trimmed)) text = trimmed.replace(TRAILING_TRIM, '');
  }
  if (!isFileLinkCandidate(text)) return null;
  return { path: text, line };
}

/**
 * Find every file link in one terminal buffer line. Returns
 * `[{ start, end, text, path, line }]` where `start`/`end` are 0-based
 * column offsets into `lineText` (the range the link provider underlines)
 * and `text` is the matched token (including any `:line` suffix).
 */
export function findFileLinks(lineText) {
  if (!lineText || typeof lineText !== 'string') return [];
  const links = [];
  for (const match of lineText.matchAll(TOKEN_RE)) {
    const parsed = parseFileLinkText(match[0]);
    if (parsed) {
      links.push({
        start: match.index,
        end: match.index + match[0].length,
        text: match[0],
        path: parsed.path,
        line: parsed.line,
      });
    }
  }
  return links;
}

/**
 * Resolve a parsed link's path to an absolute path against the source
 * terminal's cwd. Returns null when the path is relative and no cwd is
 * known (handing a relative path to the backend would resolve it against
 * the app process's directory, which is never what the user meant).
 * `~`/`~/` expands to the home directory inferred from the cwd's leading
 * segments (`/home/u/proj` → `/home/u`, `C:\Users\u\proj` →
 * `C:\Users\u`) — the only home information available without an extra
 * IPC round-trip. Windows drive paths and UNC are already absolute.
 */
export function resolveFileLinkPath(parsed, cwd) {
  if (!parsed || typeof parsed.path !== 'string') return null;
  const { path } = parsed;
  if (DRIVE_RE.test(path) || UNC_RE.test(path) || path.startsWith('/')) {
    return path;
  }
  if (!cwd || typeof cwd !== 'string') return null;
  const sep = cwd.includes('\\') ? '\\' : '/';
  if (path === '~') {
    return homeOf(cwd, sep);
  }
  if (path.startsWith('~/') || path.startsWith('~\\')) {
    return `${homeOf(cwd, sep)}${sep}${path.slice(2)}`;
  }
  return `${cwd.replace(/[\\/]+$/, '')}${sep}${path}`;
}

function homeOf(cwd, sep) {
  // `/home/u/proj` → `/home/u`; `C:\Users\u\proj` → `C:\Users\u`.
  // Home depth is two segments on POSIX, three on Windows (drive included).
  const parts = cwd.split(/[\\/]/).filter(Boolean);
  const depth = /^[A-Za-z]:$/.test(parts[0] || '') ? 3 : 2;
  const prefix = cwd.startsWith('/') ? '/' : '';
  return `${prefix}${parts.slice(0, Math.min(depth, parts.length)).join(sep)}`;
}
