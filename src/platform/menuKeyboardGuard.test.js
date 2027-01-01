// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { installMenuKeyGuard, getMenuItems, startFocusTracking } from './menuKeyboard';

const MENU_HTML = `
  <button id="outside">outside</button>
  <div id="menu" role="menu">
    <input id="filter" type="text" value="ab" />
    <button role="menuitem" id="i0">A</button>
    <button role="menuitem" id="i1" disabled>B</button>
    <button role="menuitem" id="i2">C</button>
  </div>
`;

const press = (target, key) => {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
  (target ?? document.activeElement).dispatchEvent(event);
  return event;
};

describe('installMenuKeyGuard', () => {
  let cleanup = null;
  let container = null;
  let onClose = null;

  const open = () => {
    document.body.innerHTML = MENU_HTML;
    container = document.getElementById('menu');
    onClose = vi.fn();
    cleanup = installMenuKeyGuard({ container, onClose });
  };

  beforeEach(open);

  afterEach(() => {
    cleanup?.();
    cleanup = null;
    document.body.innerHTML = '';
  });

  it('swallows horizontal arrows from the menu filter input', () => {
    const filter = document.getElementById('filter');
    filter.focus();
    expect(press(filter, 'ArrowRight').defaultPrevented).toBe(true);
    expect(press(filter, 'ArrowLeft').defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(filter);
  });

  it('swallows horizontal arrows when focus has escaped the menu', () => {
    const outside = document.getElementById('outside');
    outside.focus();
    expect(press(outside, 'ArrowRight').defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(outside);
  });

  it('routes vertical navigation to the menu even with focus outside it', () => {
    document.getElementById('outside').focus();
    press(null, 'ArrowDown');
    expect(document.activeElement).toBe(document.getElementById('i0'));
    press(null, 'ArrowDown');
    expect(document.activeElement).toBe(document.getElementById('i2'));
    // Continues from the remembered position and skips the disabled item.
    press(null, 'ArrowUp');
    expect(document.activeElement).toBe(document.getElementById('i0'));
    press(null, 'End');
    expect(document.activeElement).toBe(document.getElementById('i2'));
    press(null, 'Home');
    expect(document.activeElement).toBe(document.getElementById('i0'));
  });

  it('activates the navigated item with Enter, else the first enabled one', () => {
    const clicks = [];
    getMenuItems(container).forEach((item) => {
      item.addEventListener('click', () => clicks.push(item.id));
    });
    document.getElementById('filter').focus();
    press(null, 'Enter');
    expect(clicks).toEqual(['i0']);

    press(null, 'ArrowDown');
    press(null, 'Enter');
    expect(clicks).toEqual(['i0', 'i0']);
    expect(document.activeElement.id).toBe('i0');
  });

  it('closes on Escape and Tab without leaving the keys to the app', () => {
    document.getElementById('i0').focus();
    expect(press(null, 'Escape').defaultPrevented).toBe(true);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(press(null, 'Tab').defaultPrevented).toBe(true);
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('leaves keys it does not own to the rest of the app', () => {
    document.getElementById('filter').focus();
    expect(press(null, 'a').defaultPrevented).toBe(false);
    expect(press(null, 'Control').defaultPrevented).toBe(false);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('routes letters and Backspace to a filtering menu from anywhere', () => {
    cleanup();
    const onType = vi.fn();
    const onBackspace = vi.fn();
    cleanup = installMenuKeyGuard({ container, onClose, onType, onBackspace });

    const item = document.getElementById('i0');
    item.focus();
    expect(press(item, 'p').defaultPrevented).toBe(true);
    expect(onType).toHaveBeenCalledWith('p');
    expect(document.activeElement).toBe(item);

    // The menu's own field keeps native typing, or every char would double.
    const filter = document.getElementById('filter');
    filter.focus();
    expect(press(filter, 'p').defaultPrevented).toBe(false);
    expect(onType).toHaveBeenCalledTimes(1);

    expect(press(document.getElementById('outside'), 'Backspace').defaultPrevented).toBe(true);
    expect(onBackspace).toHaveBeenCalledTimes(1);

    // Space still activates the focused item; chords stay with the app.
    expect(press(item, ' ').defaultPrevented).toBe(false);
    const chord = new KeyboardEvent('keydown', {
      key: 'p', bubbles: true, cancelable: true, ctrlKey: true,
    });
    item.dispatchEvent(chord);
    expect(chord.defaultPrevented).toBe(false);
    expect(onType).toHaveBeenCalledTimes(1);
  });

  it('returns focus to the pre-menu element when activation unmounted it', () => {
    cleanup();
    const sender = document.getElementById('outside');
    sender.focus();
    document.getElementById('i0').addEventListener('click', () => container.remove());
    cleanup = installMenuKeyGuard({ container, onClose: vi.fn() });

    const item = document.getElementById('i0');
    item.focus();
    press(null, 'Enter');
    expect(document.activeElement).toBe(document.body);
    cleanup();
    cleanup = null;
    expect(document.activeElement).toBe(sender);
  });

  it('leaves focus alone when the action placed it somewhere itself', () => {
    cleanup();
    const keep = document.getElementById('filter');
    document.getElementById('i0').addEventListener('click', () => keep.focus());
    cleanup = installMenuKeyGuard({ container, onClose: vi.fn() });
    document.getElementById('i0').focus();
    press(null, 'Enter');
    cleanup();
    cleanup = null;
    expect(document.activeElement).toBe(keep);
  });

  it('restores the surface that the menu-opening blur took away', () => {
    cleanup();
    const stopTracking = startFocusTracking();
    const surface = document.getElementById('outside');
    surface.focus();
    surface.blur();
    cleanup = installMenuKeyGuard({ container, onClose: vi.fn() });
    const item = document.getElementById('i0');
    item.addEventListener('click', () => container.remove());
    item.focus();

    press(null, 'Enter');
    expect(document.activeElement).toBe(document.body);
    cleanup();
    cleanup = null;
    stopTracking();
    expect(document.activeElement).toBe(surface);
  });

  it('ignores keys once the menu it guards is gone', () => {
    cleanup?.();
    cleanup = installMenuKeyGuard({ container, onClose });
    container.remove();
    expect(press(document.body, 'ArrowDown').defaultPrevented).toBe(false);
    expect(press(document.body, 'Escape').defaultPrevented).toBe(false);
    expect(onClose).not.toHaveBeenCalled();
  });
});
