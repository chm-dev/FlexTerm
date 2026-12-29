// Terminal-originated opens go to the *next* tabset in layout order
// (cyclic), never the focused one. Single tabset -> null (caller splits).

export function collectTabsetIds(model) {
  const ids = [];
  model?.visitNodes?.((node) => {
    if (node.getType?.() === 'tabset') ids.push(node.getId());
  });
  return ids;
}

// Source tabset: the source terminal's parent, else the active tabset.
export function sourceTabsetId(model, sourceTerminalId) {
  if (sourceTerminalId) {
    const parent = model?.getNodeById?.(sourceTerminalId)?.getParent?.();
    if (parent?.getType?.() === 'tabset') return parent.getId();
  }
  return model?.getActiveTabset?.()?.getId?.() ?? null;
}

// Next tabset after the source (last wraps to first); null if <=1 tabset.
export function nextTabsetId(model, sourceTerminalId) {
  const ids = collectTabsetIds(model);
  if (ids.length <= 1) return null;
  const current = sourceTabsetId(model, sourceTerminalId);
  const idx = current ? ids.indexOf(current) : -1;
  return ids[(idx + 1) % ids.length];
}
