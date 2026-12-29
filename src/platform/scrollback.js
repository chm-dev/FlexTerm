// Pure scrollback capture/parse helpers; IPC persist/load stays in
// TerminalComponent.jsx.

export const SCROLLBACK_MAX_TEXT = 128 * 1024; // cap per terminal (~100–150 KB per design)
// No longer written; stripped from old saved entries on read.
export const LEGACY_SESSION_MARKER = '--- previous session ---';

// Trailing blank viewport rows would restore as dead space under the prompt.
export const trimTrailingBlankLines = (lines) => {
  let end = lines.length;
  while (end > 0 && !(lines[end - 1] && lines[end - 1].trim())) end--;
  return end === lines.length ? lines : lines.slice(0, end);
};

// `normal`, not `active`: full-screen apps put scratch content on the
// alternate screen. Newest→oldest so the cap keeps the most recent lines.
export const captureScrollbackLines = (terminal) => {
  const buffer = terminal.buffer.normal;
  const physical = [];
  let bytes = 0;
  let hasContent = false;
  for (let y = buffer.length - 1; y >= 0; y--) {
    const line = buffer.getLine(y);
    if (!line) continue;
    const text = line.translateToString(true);
    if (text) hasContent = true;
    const lineBytes = text.length + 1; // text + '\n' separator
    if (physical.length > 0 && bytes + lineBytes > SCROLLBACK_MAX_TEXT) {
      break; // cap reached: keep the most recent lines only
    }
    physical.push({ text, wrapped: line.isWrapped === true });
    bytes += lineBytes;
  }
  if (!hasContent) return null;
  // Re-join wrap continuations: restored fragments are not flagged
  // `isWrapped`, so xterm reflow could never merge them again.
  physical.reverse();
  const lines = [];
  for (const { text, wrapped } of physical) {
    if (wrapped && lines.length > 0) {
      lines[lines.length - 1] += text;
    } else {
      lines.push(text);
    }
  }
  const trimmed = trimTrailingBlankLines(lines);
  if (trimmed.length === 0) return null;
  return trimmed;
};

// Stored envelope → `{savedAt, seq, lines}` (plain text, oldest→newest).
// `seq` is the reattach watermark; v1/v2 shapes are downgraded to text.
export const parseHistoryEntry = (parsed) => {
  const savedAt = parsed && typeof parsed.t === 'number' ? parsed.t : 0;
  const seq = parsed && typeof parsed.s === 'number' ? parsed.s : 0;
  // v3: plain-text lines.
  if (parsed && Array.isArray(parsed.lines) && typeof parsed.lines[0] === 'string') {
    const sourceLines =
      parsed.lines[0] === LEGACY_SESSION_MARKER ? parsed.lines.slice(1) : parsed.lines;
    const trimmed = trimTrailingBlankLines(sourceLines);
    return trimmed.length > 0 ? { savedAt, seq, lines: trimmed } : null;
  }
  // v2 (retired): per-line colored runs; downgrade to plain text.
  if (parsed && Array.isArray(parsed.lines)) {
    const texts = parsed.lines
      .map((l) => (l && typeof l.t === 'string' ? l.t : ''))
      .filter((t) => t.trim() !== '');
    if (texts.length > 0) {
      const trimmed = trimTrailingBlankLines(texts);
      return trimmed.length > 0 ? { savedAt, seq, lines: trimmed } : null;
    }
    return null;
  }
  // v1: raw string or {text}.
  let text = '';
  if (typeof parsed === 'string') text = parsed;
  else if (parsed && typeof parsed.text === 'string') text = parsed.text;
  if (!text) return null;
  if (text.startsWith(`${LEGACY_SESSION_MARKER}\n`)) {
    text = text.slice(LEGACY_SESSION_MARKER.length + 1);
  }
  const trimmed = trimTrailingBlankLines(text.split('\n'));
  return trimmed.length > 0 ? { savedAt, seq, lines: trimmed } : null;
};
