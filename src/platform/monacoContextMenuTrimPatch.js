// Monaco has no per-item context-menu control, so wrap
// `MenuRegistry.getMenuItems` (called on every menu build). Deep import
// resolves to the same singleton the editor reads. Guards degrade to
// untrimmed rather than breaking the editor if Monaco changes shape.
import { MenuRegistry } from 'monaco-editor/platform/actions/common/actions.js';
import { isTrimmedContextMenuItem } from './monacoContextMenuTrim.js';

if (typeof MenuRegistry.getMenuItems === 'function') {
  const originalGetMenuItems = MenuRegistry.getMenuItems;
  // Preserve `this` for the original's `this._menuItems` lookup.
  MenuRegistry.getMenuItems = function (id) {
    const items = originalGetMenuItems.call(this, id);
    if (!Array.isArray(items)) {
      return items;
    }
    return items.filter((item) => !isTrimmedContextMenuItem(id, item));
  };
}
