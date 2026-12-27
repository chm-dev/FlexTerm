// #55: push-based cwd tracking for the status bar — pure logic, no DOM /
// no IPC, so it is unit-testable in the node vitest env.
//
// The backend (per-terminal watcher thread, `pty/session.rs`) polls each
// terminal's cwd at 500 ms and emits `terminal-cwd-changed` only when it
// changes; the first successful read emits the initial value. The payload
// is `{terminalId, cwd}` with `cwd` ALWAYS a string — a failed read is
// "unknown" and never emits, so a transient failure cannot clear a good
// displayed path. StatusBar.jsx used to poll `get_terminal_cwd` every
// 500 ms for the focused terminal only; it now subscribes once and keeps
// one `get_terminal_cwd` one-shot read for the initial value when focus
// lands on a terminal (the click handler's re-read is unchanged).
//
// The display rule this module enforces: an event updates the bar only
// when it belongs to the currently focused terminal — the active
// tabset's selected node. Events for other (or closed) terminals are
// ignored, so a background `cd` or a stale event for a tab that closed
// mid-flight can never overwrite the focused terminal's path. The
// one-shot initial read keeps the same guard: a response whose id no
// longer matches the focus is dropped by the caller.

export const TERMINAL_CWD_CHANGED_EVENT = 'terminal-cwd-changed';

/**
 * Validate a `terminal-cwd-changed` payload.
 *
 * @param {*} payload the event payload (`{terminalId, cwd}`).
 * @returns {{terminalId: string, cwd: string}|null} the parsed event, or
 *   null when the payload is malformed (non-object, missing/empty
 *   `terminalId`, or a non-string `cwd` — the backend never emits null).
 */
export function parseCwdChangedPayload(payload) {
  if (!payload || typeof payload !== 'object') return null;
  const { terminalId, cwd } = payload;
  if (typeof terminalId !== 'string' || terminalId === '') return null;
  if (typeof cwd !== 'string') return null;
  return { terminalId, cwd };
}

/**
 * Whether a `terminal-cwd-changed` event may update the status bar.
 *
 * @param {{kind: string, id: *}|null|undefined} active the focused
 *   component as tracked by StatusBar (`{kind: 'terminal', id}` for a
 *   terminal focus, `{kind: 'editor', …}` otherwise, null when there is
 *   no focus).
 * @param {*} payload the raw event payload.
 * @returns {boolean} true only for a well-formed event whose
 *   `terminalId` is the focused terminal.
 */
export function isCwdEventForActiveTerminal(active, payload) {
  const parsed = parseCwdChangedPayload(payload);
  if (!parsed) return false;
  return active?.kind === 'terminal' && active.id === parsed.terminalId;
}

/**
 * Display value for a one-shot `get_terminal_cwd` result (initial focus
 * value and the click re-read's fallback shape). A failed read resolves
 * to `''` — the pre-push behaviour — leaving the pushed value to land
 * within one watcher tick.
 *
 * @param {*} res the `{success, cwd}` envelope.
 * @returns {string} the cwd, or `''` when unknown / failed.
 */
export function cwdFromOneShot(res) {
  return res?.success ? (res.cwd ?? '') : '';
}
