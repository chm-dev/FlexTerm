// MAXIMIZE_TOGGLE dispatches no selection, so focus the toggled tabset's
// selected tab (untouched by the toggle) for both maximize and restore.
export function resolveMaximizeFocusTarget(model, action) {
  if (!model || !action) return null;
  const tabsetId = action.data?.node;
  if (!tabsetId) return null;
  const tabset = model.getNodeById?.(tabsetId);
  if (!tabset || tabset.getType?.() !== 'tabset') return null;
  const selected = tabset.getSelectedNode?.();
  if (selected?.getId) return selected.getId();
  return null;
}
