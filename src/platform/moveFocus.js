// MOVE_NODE is the only drag-move action: `drop` mutates selection/active
// tabset without dispatching. Tab drag -> the tab itself; tabset drag ->
// the destination (active) tabset's selected tab, which `drop` leaves in place.
export function resolveMoveFocusTarget(model, action) {
  if (!model || !action) return null;
  const fromId = action.data?.fromNode;
  if (fromId) {
    const node = model.getNodeById?.(fromId);
    if (node?.getType?.() === 'tab') return fromId;
  }
  // Tabset drag: the dragged tabset is orphaned from the tree, so use the
  // active (destination) tabset's selection.
  const active = model.getActiveTabset?.();
  const selected = active?.getSelectedNode?.();
  if (selected?.getId) return selected.getId();
  return null;
}
