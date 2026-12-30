// Dirty dot reflects the focused component only: an editor with unsaved
// changes. Every other focus is false, regardless of a stale `isDirty`.
export function statusBarDirtyFor(component, isDirty) {
  return component === 'editor' ? Boolean(isDirty) : false;
}

// Focus-only change (active tabset moved): must not save/bump
// `layoutRevision` (not in `toJson()`), but StatusBar still needs a
// refresh, via a separate `focusRevision`.
export function isFocusOnlyModelChange(action, setActiveTabsetType) {
  return action?.type === setActiveTabsetType;
}

// Focused terminal's metadata view: `{ pid, state, busy }` or null
// when there is no pid to show. `state` is the foreground child name
// (or `busy` when the name is unreadable) when busy, `idle` when the
// foreground group is the shell, and null on Windows / probe failure
// (PID-only). The bar bolds `state` whenever `busy` is true.
export function statusBarMetadataView(meta) {
  if (!meta || !Number.isInteger(meta.pid) || meta.pid <= 0) return null;
  const busy = typeof meta.busy === 'boolean' ? meta.busy : null;
  const state = busy === true
    ? (typeof meta.foregroundName === 'string' && meta.foregroundName ? meta.foregroundName : 'busy')
    : busy === false
      ? 'idle'
      : null;
  return { pid: meta.pid, state, busy };
}
