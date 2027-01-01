// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { useRef } from 'react';
import { renderHook, cleanup } from '@testing-library/react';
import { useMenuKeyboard } from './useMenuKeyboard';

const MENU_HTML = `
  <button id="outside">outside</button>
  <div id="menu" role="menu">
    <button role="menuitem" id="i0">A</button>
    <button role="menuitem" id="i1">B</button>
  </div>
`;

const press = (key) => {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
  document.activeElement.dispatchEvent(event);
  return event;
};

const renderMenu = (initialOpen = true) => {
  document.body.innerHTML = MENU_HTML;
  const container = document.getElementById('menu');
  const onClose = vi.fn();
  const onNavigate = vi.fn();
  const { rerender } = renderHook(
    ({ open, focusOnOpen }) => {
      const containerRef = useRef(container);
      useMenuKeyboard({ open, containerRef, onClose, onNavigate, focusOnOpen });
    },
    { initialProps: { open: initialOpen, focusOnOpen: true } },
  );
  return { rerender, onClose, onNavigate };
};

describe('useMenuKeyboard', () => {
  afterEach(cleanup);

  it('focuses the first item when the menu opens', () => {
    renderMenu();
    expect(document.activeElement).toBe(document.getElementById('i0'));
  });

  it('keeps the guarded position across re-renders while open', () => {
    const { rerender } = renderMenu();
    press('ArrowDown');
    expect(document.activeElement).toBe(document.getElementById('i1'));
    // An async menu update re-renders it; focus must not snap back to the top.
    rerender({ open: true, focusOnOpen: true });
    expect(document.activeElement).toBe(document.getElementById('i1'));
    press('ArrowDown');
    expect(document.activeElement).toBe(document.getElementById('i0'));
  });

  it('stops owning the keys once the menu closes', () => {
    const { rerender, onClose } = renderMenu();
    rerender({ open: false, focusOnOpen: true });
    expect(press('ArrowDown').defaultPrevented).toBe(false);
    expect(press('Escape').defaultPrevented).toBe(false);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('leaves opening focus to the caller when focusOnOpen is false', () => {
    document.body.innerHTML = MENU_HTML;
    const sentinel = document.getElementById('outside');
    sentinel.focus();
    const container = document.getElementById('menu');
    renderHook(({ open }) => {
      const containerRef = useRef(container);
      useMenuKeyboard({ open, containerRef, focusOnOpen: false });
    }, { initialProps: { open: true } });
    expect(document.activeElement).toBe(sentinel);
    press('ArrowDown');
    expect(document.activeElement).toBe(document.getElementById('i0'));
  });
});
