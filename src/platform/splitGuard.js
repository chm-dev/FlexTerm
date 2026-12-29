// Splitting a maximized tabset would hide the new sibling. Read the live
// model on every call — no cached state to go stale after restore.
// `getMaximizedTabset()` returns `undefined` when nothing is maximized.

export function isTabsetMaximized(model, tabsetId) {
  if (!model || !tabsetId) return false;
  const maximized = model.getMaximizedTabset?.();
  if (!maximized) return false;
  return maximized.getId?.() === tabsetId;
}

// Split from `tabId` is blocked when its parent tabset is maximized.
export function isSplitBlocked(model, tabId) {
  if (!model || !tabId) return false;
  const node = model.getNodeById?.(tabId);
  const tabset = node?.getParent?.();
  return isTabsetMaximized(model, tabset?.getId?.());
}
