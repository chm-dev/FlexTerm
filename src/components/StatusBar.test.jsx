// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import StatusBar from './StatusBar.jsx';

// Fake flexlayout node: only the accessors StatusBar reads.
const fakeNode = (component, id, config = {}) => ({
  getComponent: () => component,
  getId: () => id,
  getConfig: () => config,
});

const fakeModel = (node) => ({
  getActiveTabset: () => ({ getSelectedNode: () => node }),
});

const installApi = (overrides = {}) => {
  window.electronAPI = {
    getTerminalCwd: vi.fn(async () => ({ success: true, cwd: '/home/chm/proj' })),
    getTerminalMetadata: vi.fn(async () => ({
      success: true, pid: 1234, busy: true, foregroundPid: 5678, foregroundName: 'cargo',
    })),
    onTerminalCwdChanged: vi.fn(() => vi.fn()),
    onTerminalMetadataChanged: vi.fn(() => vi.fn()),
    writeClipboardText: vi.fn(async () => ({ success: true })),
    openPathInExplorer: vi.fn(async () => ({ success: true })),
    ...overrides,
  };
};

const renderBar = (node, props = {}) => render(
  <StatusBar
    model={fakeModel(node)}
    isEditorDirty={() => false}
    onToggleSaveHistory={vi.fn()}
    {...props}
  />,
);

describe('StatusBar terminal metadata', () => {
  beforeEach(() => { installApi(); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); delete window.electronAPI; });

  it('orders history, PID, path, subprocess with dot dividers', async () => {
    renderBar(fakeNode('terminal', 'terminal-1', { saveHistory: false }));
    await waitFor(() => expect(screen.getByTitle('PID 1234').textContent).toBe('1234'));

    const bar = document.querySelector('.status-bar');
    const texts = [...bar.children].map((el) => el.textContent);
    // History module, then PID digits, then the path, then the state.
    expect(texts.findIndex((t) => t.includes('1234'))).toBeLessThan(texts.findIndex((t) => t === '/home/chm/proj'));
    expect(texts.findIndex((t) => t === '/home/chm/proj')).toBeLessThan(texts.findIndex((t) => t === 'cargo'));
    // Three dot dividers on the left: history→PID, PID→path, path→state.
    expect(document.querySelectorAll('.status-bar__meta-dot').length).toBe(4); // + right-side meta dot
    expect(screen.getByText('cargo').className).toContain('status-bar__subprocess--busy');
    expect(screen.getByLabelText('Copy PID 1234')).toBeTruthy();
  });

  it('copies the PID digits on copy-button click', async () => {
    renderBar(fakeNode('terminal', 'terminal-1'));
    await waitFor(() => expect(screen.getByTitle('PID 1234')).toBeTruthy());
    fireEvent.click(screen.getByLabelText('Copy PID 1234'));
    await waitFor(() => expect(window.electronAPI.writeClipboardText).toHaveBeenCalledWith('1234'));
  });

  it('shows idle without the busy class', async () => {
    installApi({
      getTerminalMetadata: vi.fn(async () => ({
        success: true, pid: 1234, busy: false, foregroundPid: 1234, foregroundName: null,
      })),
    });
    renderBar(fakeNode('terminal', 'terminal-1'));
    await waitFor(() => expect(screen.getByText('idle')).toBeTruthy());
    expect(screen.getByText('idle').className).not.toContain('--busy');
  });

  it('shows PID only when busy is unknown (Windows)', async () => {
    installApi({
      getTerminalMetadata: vi.fn(async () => ({
        success: true, pid: 1234, busy: null, foregroundPid: null, foregroundName: null,
      })),
    });
    renderBar(fakeNode('terminal', 'terminal-1'));
    await waitFor(() => expect(screen.getByTitle('PID 1234')).toBeTruthy());
    expect(document.querySelector('.status-bar__subprocess')).toBeNull();
  });

  it('leaves no trailing dot when the path is still unknown (PID-only)', async () => {
    installApi({
      getTerminalCwd: vi.fn(async () => ({ success: true, cwd: '' })),
      getTerminalMetadata: vi.fn(async () => ({
        success: true, pid: 1234, busy: null, foregroundPid: null, foregroundName: null,
      })),
    });
    renderBar(fakeNode('terminal', 'terminal-1'));
    await waitFor(() => expect(screen.getByTitle('PID 1234')).toBeTruthy());
    expect(document.querySelector('.status-bar__open')).toBeNull();
    // Only the history→PID divider (plus the right-side meta dot).
    expect(document.querySelectorAll('.status-bar__meta-dot').length).toBe(2);
  });

  it('leaves no dot after the history module when there is no path or metadata', async () => {
    installApi({
      getTerminalCwd: vi.fn(async () => ({ success: true, cwd: '' })),
      getTerminalMetadata: vi.fn(async () => ({ success: false, error: 'Terminal not found' })),
    });
    renderBar(fakeNode('terminal', 'terminal-1'));
    await waitFor(() => expect(screen.getByLabelText(/Scrollback history/)).toBeTruthy());
    expect(document.querySelector('.status-bar__pid')).toBeNull();
    // Only the right-side meta dot remains.
    expect(document.querySelectorAll('.status-bar__meta-dot').length).toBe(1);
  });

  it('resets the copy feedback when the focused PID changes', async () => {
    const { rerender } = render(
      <StatusBar
        model={fakeModel(fakeNode('terminal', 'terminal-1'))}
        isEditorDirty={() => false}
        onToggleSaveHistory={vi.fn()}
      />,
    );
    await waitFor(() => expect(screen.getByTitle('PID 1234')).toBeTruthy());
    fireEvent.click(screen.getByLabelText('Copy PID 1234'));
    await waitFor(() => expect(document.querySelector('.lucide-check')).toBeTruthy());

    installApi({
      getTerminalMetadata: vi.fn(async () => ({
        success: true, pid: 9999, busy: null, foregroundPid: null, foregroundName: null,
      })),
    });
    rerender(
      <StatusBar
        model={fakeModel(fakeNode('terminal', 'terminal-2'))}
        isEditorDirty={() => false}
        onToggleSaveHistory={vi.fn()}
      />,
    );
    await waitFor(() => expect(screen.getByTitle('PID 9999')).toBeTruthy());
    expect(document.querySelector('.lucide-check')).toBeNull();
    expect(document.querySelector('.lucide-copy')).toBeTruthy();
  });

  it('shows no metadata for editor focus', async () => {
    renderBar(fakeNode('editor', 'editor-1', { filePath: '/home/chm/notes.txt' }));
    await waitFor(() => expect(screen.getByText('/home/chm/notes.txt')).toBeTruthy());
    expect(document.querySelector('.status-bar__pid')).toBeNull();
    expect(document.querySelector('.status-bar__subprocess')).toBeNull();
    expect(window.electronAPI.getTerminalMetadata).not.toHaveBeenCalled();
  });
});
