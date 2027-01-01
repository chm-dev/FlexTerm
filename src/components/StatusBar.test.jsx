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

const editorController = (overrides = {}) => ({
  language: 'javascript',
  filePath: '/tmp/menu.txt',
  minimapEnabled: true,
  open: vi.fn(),
  save: vi.fn(),
  saveAs: vi.fn(),
  reveal: vi.fn(),
  toggleMinimap: vi.fn(),
  changeLanguage: vi.fn(),
  focus: vi.fn(),
  ...overrides,
});

const renderEditorBar = (node, controller, props = {}) => renderBar(node, {
  editorStatusBar: new Map([[node.getId(), controller]]),
  ...props,
});

const openEditorMenu = () => {
  fireEvent.click(screen.getByRole('button', { name: 'File actions' }));
};

const languageToggle = () => screen.getByRole('button', { name: 'Language' });
const openLanguageMenu = () => {
  fireEvent.click(languageToggle());
};

const editorMenuItem = (name) => screen.getByRole('menuitem', { name });

describe('StatusBar terminal metadata', () => {
  beforeEach(() => { installApi(); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); delete window.electronAPI; });

  it('orders history, path, PID, subprocess with dot dividers', async () => {
    renderBar(fakeNode('terminal', 'terminal-1', { saveHistory: false }));
    await waitFor(() => expect(screen.getByTitle('PID 1234').textContent).toBe('1234'));

    const bar = document.querySelector('.status-bar');
    const texts = [...bar.children].map((el) => el.textContent);
    // History module, then the path, then PID digits, then the state.
    expect(texts.findIndex((t) => t === '/home/chm/proj')).toBeLessThan(texts.findIndex((t) => t.includes('1234')));
    expect(texts.findIndex((t) => t.includes('1234'))).toBeLessThan(texts.findIndex((t) => t === 'cargo'));
    // Three dot dividers on the left: history→path, path→PID, PID→state.
    expect(document.querySelectorAll('.status-bar__meta-dot').length).toBe(4); // + right-side meta dot
    expect(screen.getByText('cargo').className).toContain('status-bar__subprocess--busy');
    expect(screen.getByTitle('PID 1234')).toBeTruthy();
    expect(screen.queryByLabelText('Copy PID 1234')).toBeNull();
    expect(document.querySelector('.status-bar__pid-copy')).toBeNull();
    expect(document.querySelector('.lucide-copy')).toBeNull();
  });

  it('copies PID digits from the right-click menu without copy feedback', async () => {
    renderBar(fakeNode('terminal', 'terminal-1'));
    await waitFor(() => expect(screen.getByTitle('PID 1234')).toBeTruthy());
    expect(fireEvent.contextMenu(screen.getByTitle('PID 1234'), { clientX: 20, clientY: 20 })).toBe(false);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Copy to clipboard' }));
    await waitFor(() => expect(window.electronAPI.writeClipboardText).toHaveBeenCalledWith('1234'));
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.querySelector('.lucide-check')).toBeNull();
    expect(screen.getByTitle('PID 1234')).toBeTruthy();
  });

  it('copies the raw terminal cwd rather than its display form', async () => {
    const rawPath = 'C:/Users/chm/project';
    installApi({
      getTerminalCwd: vi.fn(async () => ({ success: true, cwd: rawPath })),
    });
    renderBar(fakeNode('terminal', 'terminal-1'));
    await waitFor(() => expect(document.querySelector('.status-bar__pwd').textContent).toBe('C:\\Users\\chm\\project'));
    fireEvent.contextMenu(document.querySelector('.status-bar__pwd'), { clientX: 20, clientY: 20 });
    fireEvent.click(screen.getByRole('menuitem', { name: 'Copy to clipboard' }));
    await waitFor(() => expect(window.electronAPI.writeClipboardText).toHaveBeenCalledWith(rawPath));
  });

  it('copies the raw active editor file path', async () => {
    const rawPath = 'C:/Users/chm/notes.txt';
    renderBar(fakeNode('editor', 'editor-1', { filePath: rawPath }));
    await waitFor(() => expect(document.querySelector('.status-bar__pwd').textContent).toBe('C:\\Users\\chm\\notes.txt'));
    fireEvent.contextMenu(document.querySelector('.status-bar__pwd'), { clientX: 20, clientY: 20 });
    fireEvent.click(screen.getByRole('menuitem', { name: 'Copy to clipboard' }));
    await waitFor(() => expect(window.electronAPI.writeClipboardText).toHaveBeenCalledWith(rawPath));
    expect(window.electronAPI.getTerminalMetadata).not.toHaveBeenCalled();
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

  it('updates PID metadata when the focused terminal changes', async () => {
    const { rerender } = render(
      <StatusBar
        model={fakeModel(fakeNode('terminal', 'terminal-1'))}
        isEditorDirty={() => false}
        onToggleSaveHistory={vi.fn()}
      />,
    );
    await waitFor(() => expect(screen.getByTitle('PID 1234')).toBeTruthy());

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
    expect(document.querySelector('.status-bar__pid-copy')).toBeNull();
    expect(document.querySelector('.lucide-copy')).toBeNull();
  });

  it('shows no metadata for editor focus', async () => {
    renderBar(fakeNode('editor', 'editor-1', { filePath: '/home/chm/notes.txt' }));
    await waitFor(() => expect(screen.getByText('/home/chm/notes.txt')).toBeTruthy());
    expect(document.querySelector('.status-bar__pid')).toBeNull();
    expect(document.querySelector('.status-bar__subprocess')).toBeNull();
    expect(window.electronAPI.getTerminalMetadata).not.toHaveBeenCalled();
  });

  it('focuses the menu item and Escape closes it with focus restored', async () => {
    const sentinel = document.createElement('button');
    sentinel.textContent = 'sentinel';
    document.body.appendChild(sentinel);
    sentinel.focus();
    try {
      renderBar(fakeNode('terminal', 'terminal-1'));
      await waitFor(() => expect(screen.getByTitle('PID 1234')).toBeTruthy());
      fireEvent.contextMenu(screen.getByTitle('PID 1234'), { clientX: 20, clientY: 20 });
      const item = screen.getByRole('menuitem', { name: 'Copy to clipboard' });
      expect(document.activeElement).toBe(item);
      fireEvent.keyDown(item, { key: 'ArrowDown' });
      expect(document.activeElement).toBe(item);
      fireEvent.keyDown(item, { key: 'Escape' });
      expect(screen.queryByRole('menu')).toBeNull();
      expect(document.activeElement).toBe(sentinel);
    } finally {
      sentinel.remove();
    }
  });

  it('keeps horizontal arrows dead while the copy menu is open', async () => {
    const sentinel = document.createElement('button');
    sentinel.textContent = 'sentinel';
    document.body.appendChild(sentinel);
    sentinel.focus();
    try {
      renderBar(fakeNode('terminal', 'terminal-1'));
      await waitFor(() => expect(screen.getByTitle('PID 1234')).toBeTruthy());
      fireEvent.contextMenu(screen.getByTitle('PID 1234'), { clientX: 20, clientY: 20 });
      const item = screen.getByRole('menuitem', { name: 'Copy to clipboard' });
      expect(document.activeElement).toBe(item);
      expect(fireEvent.keyDown(item, { key: 'ArrowRight' })).toBe(false);
      expect(fireEvent.keyDown(item, { key: 'ArrowLeft' })).toBe(false);
      expect(document.activeElement).toBe(item);
      // Focus that has drifted out of the menu still cannot walk sideways.
      sentinel.focus();
      expect(fireEvent.keyDown(sentinel, { key: 'ArrowRight' })).toBe(false);
      expect(document.activeElement).toBe(sentinel);
      fireEvent.keyDown(sentinel, { key: 'ArrowDown' });
      expect(document.activeElement).toBe(item);
    } finally {
      sentinel.remove();
    }
  });

  it('closes on Tab and on an outside click', async () => {
    renderBar(fakeNode('terminal', 'terminal-1'));
    await waitFor(() => expect(screen.getByTitle('PID 1234')).toBeTruthy());
    fireEvent.contextMenu(screen.getByTitle('PID 1234'), { clientX: 20, clientY: 20 });
    fireEvent.keyDown(screen.getByRole('menuitem', { name: 'Copy to clipboard' }), { key: 'Tab' });
    expect(screen.queryByRole('menu')).toBeNull();

    fireEvent.contextMenu(screen.getByTitle('PID 1234'), { clientX: 20, clientY: 20 });
    expect(screen.getByRole('menu')).toBeTruthy();
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('does not open the copy menu for unrelated status-bar targets', async () => {
    renderBar(fakeNode('terminal', 'terminal-1'));
    await waitFor(() => expect(screen.getByLabelText(/Scrollback history/)).toBeTruthy());
    fireEvent.contextMenu(screen.getByLabelText(/Scrollback history/), { clientX: 20, clientY: 20 });
    expect(screen.queryByRole('menu')).toBeNull();
  });
});

describe('StatusBar editor controls', () => {
  beforeEach(() => { installApi(); });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); delete window.electronAPI; });

  it('hosts the language selector and file-actions toggle for editor focus', async () => {
    const controller = editorController({ language: 'rust', filePath: '/tmp/menu.rs' });
    renderEditorBar(fakeNode('editor', 'editor-1', { filePath: '/tmp/menu.rs' }), controller);

    await waitFor(() => expect(screen.getByRole('button', { name: 'File actions' })).toBeTruthy());
    expect(languageToggle().textContent).toContain('Rust');
    expect(languageToggle().getAttribute('aria-haspopup')).toBe('menu');
    expect(document.querySelector('select')).toBeNull();
    expect(document.querySelector('.status-bar__language-globe')).toBeTruthy();
    expect(document.querySelector('.status-bar__editor-controls')).toBeTruthy();
  });

  it('opens an upward, bounded context menu with language styling hooks', () => {
    const controller = editorController({ language: 'rust' });
    renderEditorBar(fakeNode('editor', 'editor-1'), controller);
    const toggle = languageToggle();
    vi.spyOn(toggle, 'getBoundingClientRect').mockReturnValue({
      left: 120, top: 700, right: 220, bottom: 722, width: 100, height: 22,
    });

    openLanguageMenu();
    const menu = screen.getByRole('menu', { name: 'Language' });
    expect(menu.dataset.placement).toBe('top');
    expect(menu.classList.contains('terminal-context-menu')).toBe(true);
    expect(menu.classList.contains('status-bar__language-menu')).toBe(true);
    expect(menu.style.top).toBe('333px');
    expect(menu.style.maxHeight).toBe('360px');
    expect(parseFloat(menu.style.top)).toBeLessThan(700);
    const items = [...menu.querySelectorAll('[role="menuitem"]')];
    expect(items.length).toBeGreaterThan(10);
    expect(items.every((item) => item.classList.contains('terminal-context-menu-item'))).toBe(true);
    expect(menu.querySelector('[data-language="rust"]').getAttribute('aria-current')).toBe('true');
  });

  it('filters by display name and id, shows no matches, and restores the full list', () => {
    const controller = editorController({ language: 'rust' });
    renderEditorBar(fakeNode('editor', 'editor-1'), controller);
    openLanguageMenu();
    const filter = screen.getByRole('textbox', { name: 'Filter languages' });
    expect(document.activeElement).toBe(filter);

    fireEvent.change(filter, { target: { value: 'TYPE' } });
    expect(screen.getByRole('menuitem', { name: 'TypeScript' })).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: 'JavaScript' })).toBeNull();

    fireEvent.change(filter, { target: { value: 'PLAIN TEXT' } });
    expect(screen.getByRole('menuitem', { name: 'Plain text' })).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: 'JavaScript' })).toBeNull();

    fireEvent.change(filter, { target: { value: 'rust' } });
    expect(screen.getByRole('menuitem', { name: 'Rust' }).getAttribute('aria-current')).toBe('true');

    fireEvent.change(filter, { target: { value: 'no-such-language' } });
    expect(screen.getByText('No matching languages')).toBeTruthy();
    expect(screen.queryAllByRole('menuitem')).toHaveLength(0);

    fireEvent.change(filter, { target: { value: '' } });
    expect(screen.getAllByRole('menuitem').length).toBeGreaterThan(10);
  });

  it('changes language from a filtered result and restores focus', () => {
    const editorHost = document.createElement('div');
    editorHost.tabIndex = -1;
    document.body.appendChild(editorHost);
    const controller = editorController({ focus: () => editorHost.focus() });
    renderEditorBar(fakeNode('editor', 'editor-1'), controller);
    openLanguageMenu();
    const filter = screen.getByRole('textbox', { name: 'Filter languages' });

    fireEvent.change(filter, { target: { value: 'rust' } });
    fireEvent.click(screen.getByRole('menuitem', { name: 'Rust' }));

    expect(controller.changeLanguage).toHaveBeenCalledWith('rust');
    expect(screen.queryByRole('menu', { name: 'Language' })).toBeNull();
    // Activation returns focus to the editor the action acted on, not to the
    // status-bar toggle and not to the body.
    expect(document.activeElement).toBe(editorHost);
    editorHost.remove();
  });

  it('chooses a language with Enter after arrow navigation', () => {
    const editorHost = document.createElement('div');
    editorHost.tabIndex = -1;
    document.body.appendChild(editorHost);
    const controller = editorController({ focus: () => editorHost.focus() });
    renderEditorBar(fakeNode('editor', 'editor-1'), controller);
    openLanguageMenu();
    const filter = screen.getByRole('textbox', { name: 'Filter languages' });

    fireEvent.keyDown(filter, { key: 'ArrowDown' });
    fireEvent.keyDown(document.activeElement, { key: 'ArrowDown' });
    // One indicator only: the global :focus-visible ring on the DOM-focused item.
    expect(document.activeElement).toBe(editorMenuItem('TypeScript'));
    fireEvent.keyDown(document.activeElement, { key: 'Enter' });

    expect(controller.changeLanguage).toHaveBeenCalledWith('typescript');
    expect(screen.queryByRole('menu', { name: 'Language' })).toBeNull();
    expect(document.activeElement).toBe(editorHost);
    editorHost.remove();
  });

  it('adds item dividers without a trailing dot and exposes the accent icon hook', () => {
    const controller = editorController();
    renderEditorBar(fakeNode('editor', 'editor-1'), controller);
    const bar = document.querySelector('.status-bar');

    expect(document.querySelectorAll('.status-bar__item-dot')).toHaveLength(2);
    expect(document.querySelector('.status-bar__language-globe')).toBeTruthy();
    expect(bar.lastElementChild.classList.contains('status-bar__meta')).toBe(true);
  });

  it('hides editor controls for terminal and spreadsheet focus', () => {
    const controller = editorController();
    const registry = new Map([['editor-1', controller]]);

    for (const component of ['terminal', 'spreadsheet']) {
      const { unmount } = renderBar(fakeNode(component, `${component}-1`), {
        editorStatusBar: registry,
      });
      expect(screen.queryByRole('button', { name: 'File actions' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Language' })).toBeNull();
      unmount();
    }
  });

  it('runs file actions, reveals only file-backed tabs, and dismisses after activation', () => {
    const controller = editorController();
    renderEditorBar(fakeNode('editor', 'editor-1'), controller);

    const activate = (name) => {
      openEditorMenu();
      fireEvent.click(editorMenuItem(name));
      expect(screen.queryByRole('menu', { name: 'File actions' })).toBeNull();
    };
    activate('Open');
    activate('Save');
    activate('Save As');
    activate('Open File location');
    activate('Minimap');

    expect(controller.open).toHaveBeenCalledTimes(1);
    expect(controller.save).toHaveBeenCalledTimes(1);
    expect(controller.saveAs).toHaveBeenCalledTimes(1);
    expect(controller.reveal).toHaveBeenCalledTimes(1);
    expect(controller.toggleMinimap).toHaveBeenCalledTimes(1);
    // Every file action hands focus back to its editor.
    expect(controller.focus).toHaveBeenCalledTimes(5);
  });

  it('omits Open File location for an in-memory editor', () => {
    const controller = editorController({ filePath: '' });
    renderEditorBar(fakeNode('editor', 'editor-1'), controller);

    openEditorMenu();
    expect(screen.queryByRole('menuitem', { name: 'Open File location' })).toBeNull();
    expect(editorMenuItem('Open')).toBeTruthy();
    expect(editorMenuItem('Save')).toBeTruthy();
    expect(editorMenuItem('Save As')).toBeTruthy();
    expect(editorMenuItem('Minimap')).toBeTruthy();
  });

  it('changes language through the active controller, closes, and renders updated state', async () => {
    const controller = editorController();
    const registry = new Map([['editor-1', controller]]);
    const node = fakeNode('editor', 'editor-1');
    const bar = (version) => (
      <StatusBar
        model={fakeModel(node)}
        isEditorDirty={() => false}
        onToggleSaveHistory={vi.fn()}
        editorStatusBar={registry}
        editorStatusBarVersion={version}
      />
    );
    const { rerender } = render(bar(0));

    openLanguageMenu();
    fireEvent.click(editorMenuItem('Rust'));
    expect(controller.changeLanguage).toHaveBeenCalledWith('rust');
    expect(screen.queryByRole('menu', { name: 'Language' })).toBeNull();
    // Activation returns focus to the editor, not to the toggle or the body.
    expect(controller.focus).toHaveBeenCalledTimes(1);

    controller.language = 'typescript';
    rerender(bar(1));
    await waitFor(() => expect(languageToggle().textContent).toContain('TypeScript'));
  });

  it('supports language-menu keyboard, outside, and context-menu dismissal', () => {
    const controller = editorController();
    renderEditorBar(fakeNode('editor', 'editor-1'), controller);
    const toggle = languageToggle();

    fireEvent.click(toggle);
    const filter = screen.getByRole('textbox', { name: 'Filter languages' });
    const first = editorMenuItem('JavaScript');
    expect(document.activeElement).toBe(filter);
    fireEvent.keyDown(filter, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(first);
    fireEvent.keyDown(first, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(editorMenuItem('TypeScript'));
    fireEvent.keyDown(document.activeElement, { key: 'Escape' });
    expect(screen.queryByRole('menu', { name: 'Language' })).toBeNull();
    expect(document.activeElement).toBe(toggle);

    fireEvent.click(toggle);
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Filter languages' }), { key: 'Escape' });
    expect(screen.queryByRole('menu', { name: 'Language' })).toBeNull();
    expect(document.activeElement).toBe(toggle);

    fireEvent.click(toggle);
    fireEvent.keyDown(document.activeElement, { key: 'Tab' });
    expect(screen.queryByRole('menu', { name: 'Language' })).toBeNull();
    expect(document.activeElement).toBe(toggle);

    fireEvent.click(toggle);
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole('menu', { name: 'Language' })).toBeNull();

    fireEvent.click(toggle);
    fireEvent.contextMenu(document.body);
    expect(screen.queryByRole('menu', { name: 'Language' })).toBeNull();
  });

  it('supports arrow navigation, Escape, Tab, and outside-click dismissal with focus restored', () => {
    const controller = editorController();
    renderEditorBar(fakeNode('editor', 'editor-1'), controller);
    const toggle = screen.getByRole('button', { name: 'File actions' });

    openEditorMenu();
    expect(document.activeElement).toBe(editorMenuItem('Open'));
    fireEvent.keyDown(document.activeElement, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(editorMenuItem('Save'));
    fireEvent.keyDown(document.activeElement, { key: 'End' });
    expect(document.activeElement).toBe(editorMenuItem('Minimap'));
    fireEvent.keyDown(document.activeElement, { key: 'Home' });
    expect(document.activeElement).toBe(editorMenuItem('Open'));
    expect(fireEvent.keyDown(document.activeElement, { key: 'ArrowRight' })).toBe(false);
    expect(fireEvent.keyDown(document.activeElement, { key: 'ArrowLeft' })).toBe(false);
    expect(document.activeElement).toBe(editorMenuItem('Open'));
    fireEvent.keyDown(document.activeElement, { key: 'Escape' });
    expect(screen.queryByRole('menu', { name: 'File actions' })).toBeNull();
    expect(document.activeElement).toBe(toggle);

    openEditorMenu();
    fireEvent.keyDown(document.activeElement, { key: 'Tab' });
    expect(screen.queryByRole('menu', { name: 'File actions' })).toBeNull();
    expect(document.activeElement).toBe(toggle);

    openEditorMenu();
    fireEvent.mouseDown(toggle);
    fireEvent.click(toggle);
    expect(screen.queryByRole('menu', { name: 'File actions' })).toBeNull();
    expect(document.activeElement).toBe(toggle);

    openEditorMenu();
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole('menu', { name: 'File actions' })).toBeNull();
  });

  it('switches controllers on focus changes and rejects stale menu actions', async () => {
    const first = editorController({ language: 'javascript' });
    const second = editorController({ language: 'rust', filePath: '/tmp/second.rs' });
    const registry = new Map([['editor-1', first], ['editor-2', second]]);
    const bar = (node, version = 0) => (
      <StatusBar
        model={fakeModel(node)}
        isEditorDirty={() => false}
        onToggleSaveHistory={vi.fn()}
        editorStatusBar={registry}
        editorStatusBarVersion={version}
      />
    );
    const { rerender } = render(bar(fakeNode('editor', 'editor-1')));
    await waitFor(() => expect(languageToggle().textContent).toContain('JavaScript'));

    openEditorMenu();
    const staleSave = editorMenuItem('Save');
    fireEvent.click(languageToggle());
    const staleLanguage = editorMenuItem('Rust');
    rerender(bar(fakeNode('editor', 'editor-2'), 1));
    await waitFor(() => expect(languageToggle().textContent).toContain('Rust'));
    expect(screen.queryByRole('menu', { name: 'File actions' })).toBeNull();
    expect(screen.queryByRole('menu', { name: 'Language' })).toBeNull();
    fireEvent.click(staleSave);
    fireEvent.click(staleLanguage);
    expect(first.save).not.toHaveBeenCalled();
    expect(second.save).not.toHaveBeenCalled();
    expect(first.changeLanguage).not.toHaveBeenCalled();
    expect(second.changeLanguage).not.toHaveBeenCalled();

    openEditorMenu();
    fireEvent.click(editorMenuItem('Save'));
    expect(second.save).toHaveBeenCalledTimes(1);
    expect(first.save).not.toHaveBeenCalled();

    openEditorMenu();
    const staleReplacementSave = editorMenuItem('Save');
    const replacement = editorController({ language: 'python' });
    registry.set('editor-2', replacement);
    rerender(bar(fakeNode('editor', 'editor-2'), 2));
    await waitFor(() => expect(languageToggle().textContent).toContain('Python'));
    expect(screen.queryByRole('menu', { name: 'File actions' })).toBeNull();
    fireEvent.click(staleReplacementSave);
    expect(replacement.save).not.toHaveBeenCalled();
    expect(second.save).toHaveBeenCalledTimes(1);

    rerender(bar(fakeNode('terminal', 'terminal-1'), 3));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'File actions' })).toBeNull());
    expect(screen.queryByRole('button', { name: 'Language' })).toBeNull();
  });
});
