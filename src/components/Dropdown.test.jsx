// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import Dropdown from './Dropdown.jsx';

const options = [
  { value: 'alpha', label: 'Alpha' },
  { value: 'beta', label: 'Beta' },
  { value: 'gamma', label: 'Gamma' },
];

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Dropdown', () => {
  it('navigates with arrows and chooses the focused option with Enter', () => {
    const onSelect = vi.fn();
    render(
      <Dropdown
        open
        filterable
        options={options}
        onSelect={onSelect}
        closeOnSelect={false}
      />,
    );
    const filter = screen.getByRole('textbox', { name: 'Filter options' });
    expect(document.activeElement).toBe(filter);

    fireEvent.keyDown(filter, { key: 'ArrowDown' });
    const alpha = screen.getByRole('menuitem', { name: 'Alpha' });
    expect(document.activeElement).toBe(alpha);
    fireEvent.keyDown(alpha, { key: 'ArrowDown' });
    const beta = screen.getByRole('menuitem', { name: 'Beta' });
    expect(document.activeElement).toBe(beta);
    fireEvent.keyDown(beta, { key: 'Enter' });

    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect.mock.calls[0][0]).toBe('beta');
  });

  it('keeps one DOM-focused option and swallows horizontal arrows', () => {
    render(
      <Dropdown
        open
        filterable
        options={options}
        closeOnSelect={false}
      />,
    );
    const filter = screen.getByRole('textbox', { name: 'Filter options' });

    fireEvent.keyDown(filter, { key: 'ArrowDown' });
    const alpha = screen.getByRole('menuitem', { name: 'Alpha' });
    expect(document.activeElement).toBe(alpha);
    expect(alpha.classList.contains('is-active')).toBe(true);
    expect(alpha.dataset.active).toBe('true');

    fireEvent.keyDown(alpha, { key: 'ArrowDown' });
    const beta = screen.getByRole('menuitem', { name: 'Beta' });
    expect(document.activeElement).toBe(beta);
    expect(beta.classList.contains('is-active')).toBe(true);
    expect(alpha.classList.contains('is-active')).toBe(false);
    expect(document.querySelectorAll('.dropdown__option.is-active')).toHaveLength(1);

    // Native horizontal traversal would move focus out of the menu.
    expect(fireEvent.keyDown(beta, { key: 'ArrowRight' })).toBe(false);
    expect(fireEvent.keyDown(beta, { key: 'ArrowLeft' })).toBe(false);
    expect(document.activeElement).toBe(beta);
  });

  it('chooses the first case-insensitive match with Enter from the filter', () => {
    const onSelect = vi.fn();
    render(
      <Dropdown
        open
        filterable
        options={options}
        onSelect={onSelect}
        closeOnSelect={false}
      />,
    );
    const filter = screen.getByRole('textbox', { name: 'Filter options' });
    fireEvent.change(filter, { target: { value: 'BETA' } });
    expect(screen.getByRole('menuitem', { name: 'Beta' })).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: 'Alpha' })).toBeNull();

    // Horizontal arrows stay dead while the menu is open, even from the
    // filter: the caret loses to "no native traversal can escape the menu".
    expect(fireEvent.keyDown(filter, { key: 'ArrowRight' })).toBe(false);
    expect(fireEvent.keyDown(filter, { key: 'ArrowLeft' })).toBe(false);
    expect(document.activeElement).toBe(filter);
    fireEvent.keyDown(filter, { key: 'Enter' });
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect.mock.calls[0][0]).toBe('beta');
  });

  it('takes letters and Backspace from anywhere into the filter', () => {
    render(
      <Dropdown
        open
        filterable
        options={options}
        closeOnSelect={false}
      />,
    );
    const filter = screen.getByRole('textbox', { name: 'Filter options' });
    fireEvent.keyDown(filter, { key: 'ArrowDown' });
    const alpha = screen.getByRole('menuitem', { name: 'Alpha' });
    expect(document.activeElement).toBe(alpha);

    // A letter typed while an option has focus becomes the search string.
    expect(fireEvent.keyDown(alpha, { key: 'b' })).toBe(false);
    expect(filter.value).toBe('b');
    expect(document.activeElement).toBe(filter);
    expect(filter.selectionStart).toBe(1);
    expect(screen.getAllByRole('menuitem').map((el) => el.textContent.trim())).toEqual(['Beta']);

    // Backspace typed outside the menu edits the same string, never the app.
    const outside = document.createElement('button');
    document.body.appendChild(outside);
    try {
      outside.focus();
      expect(fireEvent.keyDown(outside, { key: 'Backspace' })).toBe(false);
      expect(filter.value).toBe('');
      expect(document.activeElement).toBe(filter);
      expect(screen.getAllByRole('menuitem')).toHaveLength(3);
    } finally {
      outside.remove();
    }
  });

  it('reuses unfiltered string options and closes with focus restoration', () => {
    const toggle = document.createElement('button');
    document.body.appendChild(toggle);
    toggle.focus();
    const onSelect = vi.fn();
    const onClose = vi.fn();
    try {
      render(
        <Dropdown
          open
          options={['one', 'two']}
          onSelect={onSelect}
          onClose={onClose}
          returnFocusRef={{ current: toggle }}
        />,
      );
      const first = screen.getByRole('menuitem', { name: 'one' });
      expect(document.activeElement).toBe(first);
      fireEvent.keyDown(first, { key: 'ArrowDown' });
      const second = screen.getByRole('menuitem', { name: 'two' });
      fireEvent.keyDown(second, { key: 'Enter' });

      expect(onSelect.mock.calls[0][0]).toBe('two');
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(document.activeElement).toBe(toggle);
    } finally {
      toggle.remove();
    }
  });

  it('closes on Escape and shows an understandable empty state', () => {
    const toggle = document.createElement('button');
    document.body.appendChild(toggle);
    const onClose = vi.fn();
    try {
      render(
        <Dropdown
          open
          filterable
          options={options}
          onClose={onClose}
          returnFocusRef={{ current: toggle }}
        />,
      );
      const filter = screen.getByRole('textbox', { name: 'Filter options' });
      fireEvent.change(filter, { target: { value: 'missing' } });
      expect(screen.getByText('No matching options')).toBeTruthy();
      fireEvent.keyDown(filter, { key: 'Enter' });
      expect(screen.getByText('No matching options')).toBeTruthy();
      fireEvent.keyDown(filter, { key: 'Escape' });
      expect(onClose).toHaveBeenCalledTimes(1);
      expect(document.activeElement).toBe(toggle);
    } finally {
      toggle.remove();
    }
  });
});
