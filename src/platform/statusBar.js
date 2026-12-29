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
