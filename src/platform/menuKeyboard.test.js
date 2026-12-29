import { describe, it, expect } from 'vitest';
import { nextMenuItemIndex } from './menuKeyboard';

describe('nextMenuItemIndex', () => {
  it('moves down and up between enabled items', () => {
    expect(nextMenuItemIndex([false, false, false], 0, 'ArrowDown')).toBe(1);
    expect(nextMenuItemIndex([false, false, false], 1, 'ArrowUp')).toBe(0);
  });

  it('wraps at both ends', () => {
    expect(nextMenuItemIndex([false, false, false], 2, 'ArrowDown')).toBe(0);
    expect(nextMenuItemIndex([false, false, false], 0, 'ArrowUp')).toBe(2);
  });

  it('starts from the first/last enabled item when nothing is focused', () => {
    expect(nextMenuItemIndex([false, false], -1, 'ArrowDown')).toBe(0);
    expect(nextMenuItemIndex([false, false], -1, 'ArrowUp')).toBe(1);
  });

  it('skips disabled items in both directions and on wrap', () => {
    expect(nextMenuItemIndex([false, true, false], 0, 'ArrowDown')).toBe(2);
    expect(nextMenuItemIndex([false, true, false], 2, 'ArrowUp')).toBe(0);
    expect(nextMenuItemIndex([true, false, true, false], 3, 'ArrowDown')).toBe(1);
    expect(nextMenuItemIndex([true, false, true, false], 1, 'ArrowUp')).toBe(3);
  });

  it('Home and End jump to first and last enabled items', () => {
    expect(nextMenuItemIndex([true, false, false, true], 2, 'Home')).toBe(1);
    expect(nextMenuItemIndex([true, false, false, true], 1, 'End')).toBe(2);
  });

  it('returns -1 when every item is disabled or the list is empty', () => {
    expect(nextMenuItemIndex([true, true], 0, 'ArrowDown')).toBe(-1);
    expect(nextMenuItemIndex([], 0, 'ArrowDown')).toBe(-1);
    expect(nextMenuItemIndex([true], -1, 'Home')).toBe(-1);
  });

  it('returns null for keys it does not handle', () => {
    expect(nextMenuItemIndex([false], 0, 'Enter')).toBeNull();
    expect(nextMenuItemIndex([false], 0, ' ')).toBeNull();
    expect(nextMenuItemIndex([false], 0, 'Escape')).toBeNull();
    expect(nextMenuItemIndex([false], 0, 'a')).toBeNull();
  });
});
