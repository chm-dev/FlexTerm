// All selections funnel through `SELECT_TAB` (`action.data.tabNode`);
// the listener fires even for an already-selected tab. `DELETE_TAB`
// dispatches no nested SELECT_TAB, so close-focus is not double-focused.
export function resolveTabFocusTarget(model, action) {
  if (!model || !action) return null;
  const tabId = action.data?.tabNode;
  if (!tabId) return null;
  const node = model.getNodeById?.(tabId);
  if (!node || node.getType?.() !== 'tab') return null;
  return tabId;
}

// True when the component's root already contains focus (no-op re-focus
// would burn the retry loop and warn).
export function isComponentFocused(component, activeEl) {
  if (!component || !activeEl) return false;
  const root = component.root;
  const rootEl = root ? (root.current !== undefined ? root.current : root) : null;
  if (!rootEl || typeof rootEl.contains !== 'function') return false;
  return rootEl.contains(activeEl);
}
