// Ctrl+click file paths → editor. Backend `read_text_file` guards are the
// final arbiter. Accepts absolute/relative/~/separator paths and bare
// `name.ext`; rejects URLs, bare words, extensionless `a/b`, `1/2`.
// Trailing `:line` / `:line:col` is returned as `line`.

// Quoted runs (with spaces) stay one token; unmatched quotes run to EOL.
function tokenizeLine(lineText) {
  const tokens = [];
  let i = 0;
  while (i < lineText.length) {
    while (i < lineText.length && /\s/.test(lineText[i])) i++;
    if (i >= lineText.length) break;
    const start = i;
    const quote = lineText[i];
    if (quote === '"' || quote === "'" || quote === '`') {
      i++;
      while (i < lineText.length && lineText[i] !== quote) i++;
      if (i < lineText.length) i++; // closing quote
    } else {
      while (i < lineText.length && !/\s/.test(lineText[i]) && !['"', "'", '`'].includes(lineText[i])) i++;
    }
    if (i > start) tokens.push({ text: lineText.slice(start, i), start });
  }
  return tokens;
}

const LEADING_TRIM = /^[\[(<]+/;
const TRAILING_TRIM = /[,;]+$/;
// Bare `name.ext`: 1–10 char extension, not all digits (`v1.2` is not a file).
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
    // Separator alone is not enough: basename needs a dot.
    const base = path.split(/[\\/]/).pop() || '';
    return base.includes('.');
  }
  const match = BARE_FILE_RE.exec(path);
  return Boolean(match && /[A-Za-z]/.test(match[1]));
}

// One trailing non-zero `:digits` → [head, n], or null.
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

// One token → `{ path, line }`, or null when not a candidate.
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
      const [base, lineNo] = second;
      if (!looksLikePath(base)) return null;
      text = base;
      line = lineNo;
    } else if (looksLikePath(head)) {
      text = head;
      line = n;
    }
  }
  // Sentence-final `.` is prose — drop only if still a candidate.
  if (text.endsWith('.') && isFileLinkCandidate(text.slice(0, -1))) {
    text = text.slice(0, -1);
  }
  // Trailing `)`/`]`/`>` from prose — drop only if still a candidate.
  if (/[)\]}>$]$/.test(text)) {
    const trimmed = text.replace(/[)\]}>$]+$/, '');
    if (isFileLinkCandidate(trimmed)) text = trimmed.replace(TRAILING_TRIM, '');
  }
  if (!isFileLinkCandidate(text)) return null;
  return { path: text, line };
}

// All links in a buffer line: 0-based `start`/`end` columns + parsed path.
export function findFileLinks(lineText) {
  if (!lineText || typeof lineText !== 'string') return [];
  const links = [];
  for (const { text, start } of tokenizeLine(lineText)) {
    const parsed = parseFileLinkText(text);
    if (parsed) {
      links.push({
        start,
        end: start + text.length,
        text,
        path: parsed.path,
        line: parsed.line,
      });
    }
  }
  return links;
}

// Resolve to absolute against the source terminal's cwd. Relative with no
// cwd → null (backend would resolve against the app process's dir).
// `~` expands from cwd's leading segments — no extra IPC round-trip.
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
  // Home depth: 2 POSIX segments, 3 Windows (drive included).
  const parts = cwd.split(/[\\/]/).filter(Boolean);
  const depth = /^[A-Za-z]:$/.test(parts[0] || '') ? 3 : 2;
  const prefix = cwd.startsWith('/') ? '/' : '';
  return `${prefix}${parts.slice(0, Math.min(depth, parts.length)).join(sep)}`;
}
