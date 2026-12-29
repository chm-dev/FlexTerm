// Push-based cwd: the backend emits only on change, always with a string
// `cwd` (a failed read never emits). Only events for the focused terminal
// update the bar, so background/stale events cannot overwrite it.

export const TERMINAL_CWD_CHANGED_EVENT = 'terminal-cwd-changed';

// Parsed `{terminalId, cwd}`, or null for a malformed payload.
export function parseCwdChangedPayload(payload) {
  if (!payload || typeof payload !== 'object') return null;
  const { terminalId, cwd } = payload;
  if (typeof terminalId !== 'string' || terminalId === '') return null;
  if (typeof cwd !== 'string') return null;
  return { terminalId, cwd };
}

// True only for a well-formed event for the focused terminal.
export function isCwdEventForActiveTerminal(active, payload) {
  const parsed = parseCwdChangedPayload(payload);
  if (!parsed) return false;
  return active?.kind === 'terminal' && active.id === parsed.terminalId;
}

// One-shot `get_terminal_cwd` value, or `''` when unknown/failed.
export function cwdFromOneShot(res) {
  return res?.success ? (res.cwd ?? '') : '';
}
