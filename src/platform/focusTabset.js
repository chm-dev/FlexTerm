// Programmatic `.focus()` fires no mouse action, so flexlayout's active
// tabset goes stale after a focus cycle. Return the parent tabset to
// activate, or null if already active / not a tabset child.
export function resolveFocusTabsetSync(model, componentId) {
  if (!model || !componentId) return null;
  const parent = model.getNodeById?.(componentId)?.getParent?.();
  if (!parent || parent.getType?.() !== 'tabset') return null;
  if (model.getActiveTabset?.()?.getId?.() === parent.getId?.()) return null;
  return parent;
}
