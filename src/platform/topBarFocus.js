// Last-component focus memory for Ctrl+T close: the bar root is not a
// registered component, so focusing it never overwrites the memory.
import { isComponentFocused } from './tabFocus.js';

// Component id containing the focused element, or null.
export function findFocusedComponentId(components, activeEl) {
  if (!components || !activeEl) return null;
  for (const [id, component] of components) {
    if (isComponentFocused(component, activeEl)) return id;
  }
  return null;
}
