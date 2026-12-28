// Placement for tabs opened *from a terminal* (CLI `flexterm <file>` /
// `ft`, Ctrl+click file links, context-menu "Open selection in editor"):
// never the currently focused tabset — the next tabset in layout order,
// cyclically. With a single tabset there is no "next", so the caller
// splits a new one instead (see `nextTabsetId` returning null).
//
// Pure decision logic over the flexlayout model (visitNodes order is a
// depth-first preorder walk, so the collected tabsets follow the layout
// left-to-right / top-to-bottom). App.jsx turns the decision into an
// `Actions.addNode`: CENTER into the next tabset, or RIGHT off the only
// tabset to create a new one. Ctrl+O / drag-drop / launch-panel opens
// deliberately keep the active-tabset behaviour and do not use this.

export function collectTabsetIds(model) {
  const ids = [];
  model?.visitNodes?.((node) => {
    if (node.getType?.() === 'tabset') ids.push(node.getId());
  });
  return ids;
}

/**
 * The tabset a terminal-originated open is relative to: the source
 * terminal's parent tabset when a source terminal id is known (Ctrl+click,
 * context menu), otherwise the model's active tabset (CLI, where the
 * launching process's cwd is known but not its tab). Null when neither
 * resolves.
 */
export function sourceTabsetId(model, sourceTerminalId) {
  if (sourceTerminalId) {
    const parent = model?.getNodeById?.(sourceTerminalId)?.getParent?.();
    if (parent?.getType?.() === 'tabset') return parent.getId();
  }
  return model?.getActiveTabset?.()?.getId?.() ?? null;
}

/**
 * The id of the tabset after the source tabset (cyclic: the last tabset's
 * next is the first). Returns null when there is at most one tabset —
 * the caller must create a new tabset instead of reusing the only one.
 * An unresolvable source falls back to the first tabset.
 */
export function nextTabsetId(model, sourceTerminalId) {
  const ids = collectTabsetIds(model);
  if (ids.length <= 1) return null;
  const current = sourceTabsetId(model, sourceTerminalId);
  const idx = current ? ids.indexOf(current) : -1;
  return ids[(idx + 1) % ids.length];
}
