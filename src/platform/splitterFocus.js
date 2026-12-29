// Splitter drags take DOM focus with them: FlexLayout's drag glass pane
// is programmatically focused on drag start and removed on drag end,
// which drops focus to the body. These helpers decide whether a
// press/release pair was a real splitter drag whose pre-drag focus must
// be handed back.

export const SPLITTER_SELECTOR = '.flexlayout__splitter, .flexlayout__splitter_extra';

// FlexLayout treats a press/release within 5 px as a click, not a drag.
export const SPLITTER_DRAG_THRESHOLD_PX = 5;

export function isSplitterPress(target) {
  return Boolean(target && typeof target.closest === 'function' && target.closest(SPLITTER_SELECTOR));
}

export function splitterDragMoved(start, end) {
  if (!start || !end) return false;
  return (
    Math.abs(end.x - start.x) > SPLITTER_DRAG_THRESHOLD_PX ||
    Math.abs(end.y - start.y) > SPLITTER_DRAG_THRESHOLD_PX
  );
}

export function shouldRestoreSplitterFocus({ moved, hadFocus, focusLost }) {
  return Boolean(moved && hadFocus && focusLost);
}
