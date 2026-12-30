// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import TopBar from './TopBar.jsx';

const renderTopBar = (props = {}) => render(
  <TopBar
    shells={[{ id: 'bash', name: 'bash' }]}
    onComponentMouseDown={vi.fn()}
    onAddComponent={vi.fn()}
    onShellMouseDown={vi.fn()}
    onAddShell={vi.fn()}
    onOpenSettings={vi.fn()}
    onDismiss={vi.fn()}
    containerRef={{ current: null }}
    {...props}
  />,
);

describe('TopBar header', () => {
  afterEach(() => cleanup());

  it('has no close button in the header', () => {
    renderTopBar();
    expect(screen.queryByLabelText('Close launch panel')).toBeNull();
    expect(document.querySelector('.top-bar__close')).toBeNull();
  });

  it('puts the settings button in the header, not the rail', () => {
    renderTopBar();
    const settings = screen.getByLabelText('Open settings');
    expect(settings.title).toBe('Settings (Ctrl+,)');
    expect(settings.closest('.top-bar__head')).not.toBeNull();
    expect(settings.closest('.top-bar__rail')).toBeNull();
  });

  it('still opens settings on click', () => {
    const onOpenSettings = vi.fn();
    renderTopBar({ onOpenSettings });
    fireEvent.click(screen.getByLabelText('Open settings'));
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
  });
});
