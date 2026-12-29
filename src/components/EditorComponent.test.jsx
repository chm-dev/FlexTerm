// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act, cleanup, waitFor } from '@testing-library/react';

// Monaco is replaced by a textarea stand-in that forwards onChange and
// invokes onMount with a fake editor instance. The real loader / monaco
// package are never loaded, so no workers or CDN access are needed.
vi.mock('@monaco-editor/react', () => {
  const state = { lastProps: null, editor: null, editors: [] };
  function Editor(props) {
    state.lastProps = props;
    const editor = {
      focus: vi.fn(),
      layout: vi.fn(),
      revealLineInCenter: vi.fn(),
      setPosition: vi.fn(),
      createContextKey: vi.fn(() => ({ set: vi.fn() })),
    };
    state.editor = editor;
    state.editors.push(editor);
    React.useEffect(() => {
      props.onMount?.(editor, { editor: { defineTheme: vi.fn(), setTheme: vi.fn() } });
    }, []);
    return React.createElement('textarea', {
      'data-testid': 'monaco-editor',
      'data-readonly': String(Boolean(props.options?.readOnly)),
      'data-language': props.language,
      value: props.value ?? '',
      onChange: (e) => props.onChange?.(e.target.value),
    });
  }
  return { default: Editor, loader: { config: vi.fn() }, __state: state };
});

vi.mock('monaco-editor', () => ({
  editor: { defineTheme: vi.fn(), setTheme: vi.fn(), addEditorAction: vi.fn() },
}));

// Native confirm dialog: tests resolve/reject it per case.
vi.mock('@tauri-apps/plugin-dialog', () => ({ confirm: vi.fn() }));

// Side-effect modules that register real Monaco menu items.
vi.mock('../platform/monacoContextMenuTrimPatch.js', () => ({}));
vi.mock('../platform/editorContextMenuActions.js', () => ({}));
vi.mock('../scss/colors.module.scss', () => ({
  editor_bg: '#111111',
  editor_fg: '#eeeeee',
  editor_line_highlight: '#222222',
}));

let EditorComponent;
const deferred = () => {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

const installApi = (overrides = {}) => {
  const api = {
    readTextFile: vi.fn(async () => ({ success: true, content: 'disk content' })),
    writeTextFile: vi.fn(async () => ({ success: true })),
    watchFileMtime: vi.fn(async () => ({ success: true, mtimeMs: 1000 })),
    unwatchFileMtime: vi.fn(async () => ({ success: true })),
    onFileMtimeChanged: vi.fn(() => vi.fn()),
    revealFileInExplorer: vi.fn(async () => ({ success: true })),
    ...overrides,
  };
  window.electronAPI = api;
  return api;
};

const setup = (overrides = {}) => {
  const handlers = new Map();
  const props = {
    editorId: 'ed1',
    registerFocusable: vi.fn(),
    unregisterFocusable: vi.fn(),
    onContentChange: vi.fn(),
    onLanguageChange: vi.fn(),
    onOpenFile: vi.fn(),
    onSaveAs: vi.fn(),
    onExternalChange: vi.fn(),
    onDirtyChange: vi.fn(),
    registerSaveHandler: vi.fn((id, fn) => handlers.set(id, fn)),
    ...overrides,
  };
  return { props, handlers };
};

const openFabMenu = () => {
  fireEvent.click(screen.getByLabelText('File actions'));
};

const menuItemByText = (text) =>
  screen.getAllByRole('menuitem').find((el) => el.textContent.trim() === text);

const invokeSave = async (handlers) => {
  await act(async () => {
    await handlers.get('ed1')?.();
  });
};

const confirmDialog = async () => (await import('@tauri-apps/plugin-dialog')).confirm;

beforeAll(async () => {
  // EditorComponent's module scope creates a no-op worker blob URL and
  // installs MonacoEnvironment; jsdom lacks both, so stub them first and
  // import the component dynamically.
  URL.createObjectURL = vi.fn(() => 'blob:noop');
  globalThis.Worker = class Worker {};
  EditorComponent = (await import('./EditorComponent.jsx')).default;
});

beforeEach(() => {
  installApi();
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  delete window.electronAPI;
});

describe('EditorComponent initial-read gating', () => {
  it('registers no save handler and writes nothing while the initial read is pending', async () => {
    const read = deferred();
    const api = installApi({ readTextFile: vi.fn(() => read.promise) });
    const { props, handlers } = setup();

    render(<EditorComponent {...props} filePath="/tmp/notes.txt" initialContent={undefined} />);

    expect(screen.getByText(/Loading notes\.txt/)).toBeTruthy();
    expect(screen.queryByTestId('monaco-editor')).toBeNull();
    expect(handlers.get('ed1')).toBeNull();

    await invokeSave(handlers);
    expect(api.writeTextFile).not.toHaveBeenCalled();

    await act(async () => {
      read.resolve({ success: true, content: 'from disk' });
    });
    await waitFor(() => expect(screen.getByTestId('monaco-editor')).toBeTruthy());
    expect(screen.getByTestId('monaco-editor').value).toBe('from disk');
    expect(typeof handlers.get('ed1')).toBe('function');

    await invokeSave(handlers);
    expect(api.writeTextFile).toHaveBeenCalledWith('/tmp/notes.txt', 'from disk');
  });

  it.each([
    ['a failed envelope', async () => ({ success: false, error: 'denied' })],
    ['a rejected read', async () => { throw new Error('transport'); }],
  ])('failed read (%s): read-only editor, no save handler, Save button writes nothing', async (_name, readImpl) => {
    const api = installApi({ readTextFile: vi.fn(readImpl) });
    const { props, handlers } = setup();

    render(<EditorComponent {...props} filePath="/tmp/locked.txt" initialContent={undefined} />);

    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
    expect(screen.getByRole('alert').textContent).toMatch(/Read-only/);
    await waitFor(() => expect(screen.getByTestId('monaco-editor')).toBeTruthy());
    expect(screen.getByTestId('monaco-editor').getAttribute('data-readonly')).toBe('true');
    expect(handlers.get('ed1')).toBeNull();

    await invokeSave(handlers);
    openFabMenu();
    fireEvent.click(menuItemByText('Save'));
    expect(api.writeTextFile).not.toHaveBeenCalled();
  });
});

describe('EditorComponent Save As after failed read', () => {
  it('re-attempts the read at Save As time and copies the disk content when it now succeeds', async () => {
    const api = installApi({
      readTextFile: vi
        .fn()
        .mockResolvedValueOnce({ success: false, error: 'denied' })
        .mockResolvedValueOnce({ success: true, content: 'disk content' }),
    });
    const { props, handlers } = setup();
    const { rerender } = render(<EditorComponent {...props} filePath="/tmp/locked.txt" initialContent={undefined} />);

    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
    expect(screen.getByTestId('monaco-editor').getAttribute('data-readonly')).toBe('true');
    expect(handlers.get('ed1')).toBeNull();

    openFabMenu();
    fireEvent.click(menuItemByText('Save As'));
    await waitFor(() => expect(props.onSaveAs).toHaveBeenCalledWith('ed1', 'disk content'));
    expect(api.readTextFile).toHaveBeenCalledTimes(2);

    rerender(<EditorComponent {...props} filePath="/tmp/copy.txt" initialContent={undefined} />);

    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByTestId('monaco-editor').getAttribute('data-readonly')).toBe('false');
    expect(screen.getByTestId('monaco-editor').value).toBe('disk content');
    expect(typeof handlers.get('ed1')).toBe('function');

    await invokeSave(handlers);
    expect(api.writeTextFile).toHaveBeenCalledWith('/tmp/copy.txt', 'disk content');
  });

  it('does not call onSaveAs when the Save As re-attempt still fails', async () => {
    const api = installApi({ readTextFile: vi.fn(async () => ({ success: false, error: 'denied' })) });
    const { props } = setup();
    render(<EditorComponent {...props} filePath="/tmp/locked.txt" initialContent={undefined} />);

    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());

    openFabMenu();
    fireEvent.click(menuItemByText('Save As'));
    // Wait for the re-attempt to settle, then assert nothing was written.
    await waitFor(() => expect(api.readTextFile).toHaveBeenCalledTimes(2));
    expect(props.onSaveAs).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(screen.getByTestId('monaco-editor').getAttribute('data-readonly')).toBe('true');
  });
});

describe('EditorComponent Save As', () => {
  it('does not re-read after a fresh in-memory tab is bound, and baselines from the Save As snapshot', async () => {
    const api = installApi();
    const { props } = setup();
    const { rerender } = render(<EditorComponent {...props} initialContent="draft" />);

    fireEvent.change(screen.getByTestId('monaco-editor'), { target: { value: 'draft v2' } });
    openFabMenu();
    fireEvent.click(menuItemByText('Save As'));
    expect(props.onSaveAs).toHaveBeenCalledWith('ed1', 'draft v2');

    // Edits landing while the dialog/write is in flight must stay dirty
    // once the rebind baselines from the snapshot that was written.
    fireEvent.change(screen.getByTestId('monaco-editor'), { target: { value: 'draft v3' } });
    rerender(<EditorComponent {...props} filePath="/tmp/bound.txt" initialContent={undefined} />);

    expect(api.readTextFile).not.toHaveBeenCalled();
    expect(screen.getByTestId('monaco-editor').value).toBe('draft v3');
    expect(props.onDirtyChange).toHaveBeenLastCalledWith('ed1', true);
  });
});

describe('EditorComponent save baseline', () => {
  it('baselines from the snapshot being written, not the live buffer after the await', async () => {
    const write = deferred();
    const api = installApi({ writeTextFile: vi.fn(() => write.promise) });
    const { props, handlers } = setup();

    render(<EditorComponent {...props} filePath="/tmp/save.txt" initialContent="original" />);
    expect(typeof handlers.get('ed1')).toBe('function');

    // saveFile runs synchronously up to its first await, so the write is
    // already in flight when it returns the pending promise.
    const saving = handlers.get('ed1')();
    expect(api.writeTextFile).toHaveBeenCalledWith('/tmp/save.txt', 'original');

    fireEvent.change(screen.getByTestId('monaco-editor'), { target: { value: 'edited during save' } });
    await act(async () => {
      write.resolve({ success: true });
      await saving;
    });

    expect(api.writeTextFile).toHaveBeenCalledTimes(1);
    expect(props.onDirtyChange).toHaveBeenLastCalledWith('ed1', true);
  });

  it('clears dirty after a save with no interim edit', async () => {
    const { props, handlers } = setup();
    render(<EditorComponent {...props} filePath="/tmp/clean.txt" initialContent="a" />);

    fireEvent.change(screen.getByTestId('monaco-editor'), { target: { value: 'b' } });
    expect(props.onDirtyChange).toHaveBeenLastCalledWith('ed1', true);

    await invokeSave(handlers);
    expect(props.onDirtyChange).toHaveBeenLastCalledWith('ed1', false);
  });
});

describe('EditorComponent save with an external change', () => {
  const flagExternalChange = async (props, handlers, path = '/tmp/ext.txt') => {
    let mtimeHandler;
    const api = installApi({
      onFileMtimeChanged: vi.fn((fn) => {
        mtimeHandler = fn;
        return vi.fn();
      }),
    });
    render(<EditorComponent {...props} filePath={path} initialContent="original" />);
    // Baseline lands (mtimeMs 1000) and reports unflagged first.
    await waitFor(() => expect(props.onExternalChange).toHaveBeenLastCalledWith('ed1', false));
    act(() => mtimeHandler({ path, mtimeMs: 2000 }));
    expect(props.onExternalChange).toHaveBeenLastCalledWith('ed1', true);
    return api;
  };

  it('writes nothing when the overwrite confirm is cancelled, and writes when confirmed', async () => {
    const { props, handlers } = setup();
    const api = await flagExternalChange(props, handlers);
    const confirm = await confirmDialog();

    confirm.mockResolvedValueOnce(false);
    await invokeSave(handlers);
    expect(confirm).toHaveBeenCalledWith(
      expect.stringContaining('/tmp/ext.txt'),
      expect.objectContaining({ okLabel: 'Overwrite', cancelLabel: 'Cancel' }),
    );
    expect(api.writeTextFile).not.toHaveBeenCalled();

    // Flag stays set after a cancel, so the next save asks again.
    confirm.mockResolvedValueOnce(true);
    await invokeSave(handlers);
    expect(api.writeTextFile).toHaveBeenCalledWith('/tmp/ext.txt', 'original');
  });

  it('fails safe (no write) when the confirm dialog itself fails', async () => {
    const { props, handlers } = setup();
    const api = await flagExternalChange(props, handlers);
    (await confirmDialog()).mockRejectedValueOnce(new Error('dialog unavailable'));

    await invokeSave(handlers);
    expect(api.writeTextFile).not.toHaveBeenCalled();
  });

  it('saves without confirming when no external change was flagged', async () => {
    const { props, handlers } = setup();
    const api = installApi();
    render(<EditorComponent {...props} filePath="/tmp/plain.txt" initialContent="original" />);
    await waitFor(() => expect(typeof handlers.get('ed1')).toBe('function'));

    await invokeSave(handlers);
    expect(await confirmDialog()).not.toHaveBeenCalled();
    expect(api.writeTextFile).toHaveBeenCalledWith('/tmp/plain.txt', 'original');
  });
});

describe('EditorComponent save-handler result', () => {
  // The dirty-close Save choice closes only when the handler reports
  // success, so the return value is part of the contract.
  const invokeSaveResult = async (handlers) =>
    await act(async () => handlers.get('ed1')?.());

  it('resolves true when the write succeeds', async () => {
    const { props, handlers } = setup();
    installApi();
    render(<EditorComponent {...props} filePath="/tmp/ok.txt" initialContent="original" />);
    await waitFor(() => expect(typeof handlers.get('ed1')).toBe('function'));

    await expect(invokeSaveResult(handlers)).resolves.toBe(true);
  });

  it('resolves false when the write fails', async () => {
    const { props, handlers } = setup();
    installApi({ writeTextFile: vi.fn(async () => ({ success: false, error: 'denied' })) });
    render(<EditorComponent {...props} filePath="/tmp/fail.txt" initialContent="original" />);
    await waitFor(() => expect(typeof handlers.get('ed1')).toBe('function'));

    await expect(invokeSaveResult(handlers)).resolves.toBe(false);
  });
});

describe('EditorComponent file-actions menu keyboard navigation', () => {
  const renderFileBacked = (overrides = {}) => {
    const { props } = setup(overrides);
    render(<EditorComponent {...props} filePath="/tmp/menu.txt" initialContent="x" />);
    return props;
  };

  it('focuses the first item on open and keeps aria-expanded in sync', () => {
    renderFileBacked();
    const toggle = screen.getByLabelText('File actions');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    openFabMenu();
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(menuItemByText('Open'));
  });

  it('moves with ArrowDown/ArrowUp (wrapping) and Home/End, skipping nothing enabled', () => {
    renderFileBacked();
    openFabMenu();
    const key = (el, k) => fireEvent.keyDown(el, { key: k });
    key(document.activeElement, 'ArrowDown');
    expect(document.activeElement).toBe(menuItemByText('Save'));
    key(document.activeElement, 'ArrowDown');
    expect(document.activeElement).toBe(menuItemByText('Save As'));
    key(document.activeElement, 'ArrowUp');
    expect(document.activeElement).toBe(menuItemByText('Save'));
    key(document.activeElement, 'End');
    expect(document.activeElement).toBe(menuItemByText('Minimap'));
    key(document.activeElement, 'ArrowDown');
    expect(document.activeElement).toBe(menuItemByText('Open'));
    key(document.activeElement, 'ArrowUp');
    expect(document.activeElement).toBe(menuItemByText('Minimap'));
    key(document.activeElement, 'Home');
    expect(document.activeElement).toBe(menuItemByText('Open'));
  });

  it('Escape closes and returns focus to the FAB toggle', () => {
    renderFileBacked();
    openFabMenu();
    fireEvent.keyDown(document.activeElement, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(screen.getByLabelText('File actions').getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(screen.getByLabelText('File actions'));
  });

  it('Tab closes and returns focus to the FAB toggle instead of trapping', () => {
    renderFileBacked();
    openFabMenu();
    fireEvent.keyDown(document.activeElement, { key: 'Tab' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(screen.getByLabelText('File actions'));
  });

  it('activates the keyboard-focused item like a click', () => {
    const props = renderFileBacked();
    openFabMenu();
    fireEvent.keyDown(document.activeElement, { key: 'ArrowDown' });
    fireEvent.keyDown(document.activeElement, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(menuItemByText('Save As'));
    fireEvent.click(document.activeElement);
    expect(props.onSaveAs).toHaveBeenCalledWith('ed1', 'x');
    expect(screen.queryByRole('menu')).toBeNull();
  });
});

describe('EditorComponent resize cleanup', () => {
  it('cancels a pending debounced layout on unmount', async () => {
    vi.useFakeTimers();
    try {
      const { __state } = await import('@monaco-editor/react');
      __state.editors.length = 0;
      const { props } = setup();
      const { unmount } = render(
        <EditorComponent {...props} filePath="/tmp/resize.txt" initialContent="x" />,
      );
      // onMount fires only for the first editor instance the mock created.
      const mountedEditor = __state.editors[0];

      act(() => {
        vi.advanceTimersByTime(100);
      });
      expect(mountedEditor.layout).toHaveBeenCalledTimes(1);

      act(() => {
        window.dispatchEvent(new Event('resize'));
      });
      act(() => {
        vi.advanceTimersByTime(50);
      });
      unmount();
      act(() => {
        vi.advanceTimersByTime(500);
      });
      expect(mountedEditor.layout).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
