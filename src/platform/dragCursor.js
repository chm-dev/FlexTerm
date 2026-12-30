// FlexLayout's drag glass pane covers the pointer on mousedown and its
// `_onMouseMove` resets the glass cursor to `move` once the 5px drag
// threshold is crossed, so a `grab`/`grabbing` stylesheet alone never
// shows `grabbing`. Translate only that `move` default: splitter drags
// set a `ns-/ew-resize` glass override, which `_updateGlassCursor`
// prefers over the default, so they keep their resize cursor.
export function installDragGrabCursor(dragDrop) {
  if (!dragDrop || typeof dragDrop._setDefaultGlassCursor !== 'function' || dragDrop.__grabCursorInstalled) {
    return false;
  }
  const original = dragDrop._setDefaultGlassCursor;
  dragDrop._setDefaultGlassCursor = (cursor) => original.call(dragDrop, cursor === 'move' ? 'grabbing' : cursor);
  dragDrop.__grabCursorInstalled = true;
  return true;
}
