// Both close paths funnel through `onModelChange`, but the deleted node is
// gone by then, so capture parent/selection/siblings *before* DELETE_TAB.
// Non-selected closes never move focus; a last-tab close falls back to a
// remaining tabset (nearest sibling first, then visit order).

// Capture `{tabsetId, wasSelected, siblings, index}` before deletion.
export function captureCloseFocusContext(model, tabId) {
  if (!model || !tabId) return null;
  const node = model.getNodeById?.(tabId);
  if (!node) return null;
  const parent = node.getParent?.();
  if (!parent || parent.getType?.() !== 'tabset') return null;
  const selected = parent.getSelectedNode?.();
  // Siblings/index are needed for the last-tab fallback; the tree is gone
  // by decision time.
  const row = parent.getParent?.();
  const siblings = (row?.getChildren?.() ?? [])
    .map((child) => child.getId?.())
    .filter(Boolean);
  const index = siblings.indexOf(parent.getId?.());
  return {
    tabsetId: parent.getId?.(),
    wasSelected: !!selected && selected.getId?.() === tabId,
    siblings,
    index,
  };
}

// Post-delete focus target, or null to leave focus alone.
export function resolveCloseFocusTarget(model, ctx) {
  if (!model || !ctx) return null;
  if (!ctx.wasSelected) return null;
  const tabset = model.getNodeById?.(ctx.tabsetId);
  const revealed = tabset?.getSelectedNode?.();
  if (revealed) return revealed.getId?.() ?? null;
  return resolveFallbackFocusTarget(model, ctx);
}

// Fallback: nearest surviving sibling tabset, then first tabset in visit
// order. Null when nothing remains.
function resolveFallbackFocusTarget(model, ctx) {
  const siblings = ctx.siblings ?? [];
  const index = ctx.index ?? -1;
  const order = [];
  if (index > 0) order.push(index - 1);
  if (index >= 0 && index + 1 < siblings.length) order.push(index + 1);
  for (let i = 0; i < siblings.length; i++) {
    if (i === index) continue;
    // Neighbours already queued — unless `index === -1` (id not captured).
    if (index >= 0 && (i === index - 1 || i === index + 1)) continue;
    order.push(i);
  }
  for (const i of order) {
    const sibling = model.getNodeById?.(siblings[i]);
    if (sibling?.getType?.() !== 'tabset') continue;
    const selected = sibling.getSelectedNode?.();
    if (selected) return selected.getId?.() ?? null;
  }
  let fallbackId = null;
  if (typeof model.visitNodes === 'function') {
    model.visitNodes((node) => {
      if (fallbackId) return;
      if (node.getType?.() === 'tabset') {
        const selected = node.getSelectedNode?.();
        if (selected) fallbackId = selected.getId?.() ?? null;
      }
    });
  }
  return fallbackId;
}
