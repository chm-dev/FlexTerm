// Terminal metadata (PID + foreground state), pushed change-only on
// `terminal-metadata-changed` and read one-shot via
// `get_terminal_metadata`. Only events for the focused terminal update
// the status bar, so background/stale events cannot overwrite it.
// `busy`/`foregroundPid`/`foregroundName` are nullable: Windows has no
// foreground signal, and a probe failure is unknown, never a change.

export const TERMINAL_METADATA_CHANGED_EVENT = 'terminal-metadata-changed';

const isPid = (v) => typeof v === 'number' && Number.isInteger(v) && v > 0;
const isNullableBool = (v) => v === null || typeof v === 'boolean';
const isNullablePid = (v) => v === null || isPid(v);
const isNullableString = (v) => v === null || typeof v === 'string';

// Parsed `{terminalId, pid, busy, foregroundPid, foregroundName}`, or
// null for a malformed payload.
export function parseMetadataChangedPayload(payload) {
  if (!payload || typeof payload !== 'object') return null;
  const { terminalId, pid, busy, foregroundPid, foregroundName } = payload;
  if (typeof terminalId !== 'string' || terminalId === '') return null;
  if (!isPid(pid)) return null;
  if (!isNullableBool(busy) || !isNullablePid(foregroundPid) || !isNullableString(foregroundName)) {
    return null;
  }
  return { terminalId, pid, busy, foregroundPid, foregroundName };
}

// True only for a well-formed event for the focused terminal.
export function isMetadataEventForActiveTerminal(active, payload) {
  const parsed = parseMetadataChangedPayload(payload);
  if (!parsed) return false;
  return active?.kind === 'terminal' && active.id === parsed.terminalId;
}

// One-shot `get_terminal_metadata` value, or null when unknown/failed
// (no pid to show). `busy`/`foreground*` pass through as nulls.
export function metadataFromOneShot(res) {
  if (!res?.success || !isPid(res.pid)) return null;
  return {
    pid: res.pid,
    busy: isNullableBool(res.busy) ? res.busy : null,
    foregroundPid: isNullablePid(res.foregroundPid) ? res.foregroundPid : null,
    foregroundName: isNullableString(res.foregroundName) ? res.foregroundName : null,
  };
}
