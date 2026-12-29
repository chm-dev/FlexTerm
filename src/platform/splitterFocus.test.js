import { describe, it, expect } from 'vitest';
import {
  SPLITTER_DRAG_THRESHOLD_PX,
  isSplitterPress,
  splitterDragMoved,
  shouldRestoreSplitterFocus,
} from './splitterFocus';

// Minimal `closest` stand-in: matches only the splitter selectors.
const targetWith = (selector) => ({
  closest: (sel) => (sel.includes(selector) ? {} : null),
});

describe('isSplitterPress', () => {
  it('matches the splitter handle and its extended hit div', () => {
    expect(isSplitterPress(targetWith('flexlayout__splitter'))).toBe(true);
    expect(isSplitterPress(targetWith('flexlayout__splitter_extra'))).toBe(true);
  });

  it('does not match other elements, null, or targets without closest', () => {
    expect(isSplitterPress(targetWith('xterm'))).toBe(false);
    expect(isSplitterPress(null)).toBe(false);
    expect(isSplitterPress({})).toBe(false);
  });
});

describe('splitterDragMoved', () => {
  it('is false at or below the click threshold on both axes', () => {
    const start = { x: 100, y: 200 };
    expect(splitterDragMoved(start, { x: 100 + SPLITTER_DRAG_THRESHOLD_PX, y: 200 })).toBe(false);
    expect(splitterDragMoved(start, { x: 100, y: 200 - SPLITTER_DRAG_THRESHOLD_PX })).toBe(false);
    expect(splitterDragMoved(start, { x: 100, y: 200 })).toBe(false);
  });

  it('is true once either axis exceeds the threshold', () => {
    const start = { x: 100, y: 200 };
    expect(splitterDragMoved(start, { x: 100 + SPLITTER_DRAG_THRESHOLD_PX + 1, y: 200 })).toBe(true);
    expect(splitterDragMoved(start, { x: 100, y: 200 + SPLITTER_DRAG_THRESHOLD_PX + 1 })).toBe(true);
  });

  it('is false without a start or end position', () => {
    expect(splitterDragMoved(null, { x: 1, y: 1 })).toBe(false);
    expect(splitterDragMoved({ x: 1, y: 1 }, null)).toBe(false);
  });
});

describe('shouldRestoreSplitterFocus', () => {
  it('restores only a real drag that had focus and lost it', () => {
    expect(shouldRestoreSplitterFocus({ moved: true, hadFocus: true, focusLost: true })).toBe(true);
    expect(shouldRestoreSplitterFocus({ moved: false, hadFocus: true, focusLost: true })).toBe(false);
    expect(shouldRestoreSplitterFocus({ moved: true, hadFocus: false, focusLost: true })).toBe(false);
    expect(shouldRestoreSplitterFocus({ moved: true, hadFocus: true, focusLost: false })).toBe(false);
  });
});
