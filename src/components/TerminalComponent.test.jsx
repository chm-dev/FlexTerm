// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { render, fireEvent, act, cleanup } from '@testing-library/react';
import { openCurrentPathLabel } from '../platform/explorerPath';

// --- xterm stand-ins -------------------------------------------------------
// Terminal records open/write/dispose calls; FitAddon applies the dims the
// test sets on globalThis.__fitDims. No canvas, no PTY, no IPC.
vi.mock('@xterm/xterm', () => {
  class Terminal {
    constructor(options) {
      this.options = options;
      this.cols = 0;
      this.rows = 0;
      this.writes = [];
      this.openCalls = 0;
      this.disposed = false;
      this.loadedAddons = [];
      this._normalLines = [];
      this.buffer = {
        active: { getLine: () => null },
        normal: { length: 0, getLine: () => null },
      };
      Terminal.instances.push(this);
    }
    loadAddon(addon) {
      addon.__terminal = this;
      this.loadedAddons.push(addon);
    }
    open() {
      this.openCalls += 1;
    }
    write(data, cb) {
      this.writes.push(data);
      // Record plain lines for captureScrollbackLines, stripping ANSI
      // cursor moves (restore filler) so they do not become lines.
      for (const part of String(data).split(/\r\n|\n/)) {
        this._normalLines.push(part.replace(/\x1b\[[0-9;]*[A-Za-z]/g, ''));
      }
      const lines = this._normalLines;
      this.buffer.normal = {
        length: lines.length,
        getLine: (y) => (lines[y] === undefined
          ? null
          : { translateToString: () => lines[y], isWrapped: false }),
      };
      cb?.();
    }
    onData() {
      return { dispose: vi.fn() };
    }
    onWriteParsed() {
      return { dispose: vi.fn() };
    }
    registerLinkProvider() {
      return { dispose: vi.fn() };
    }
    focus() {}
    refresh() {}
    clear() {}
    getSelection() {
      return '';
    }
    hasSelection() {
      return false;
    }
    paste() {}
    dispose() {
      this.disposed = true;
    }
  }
  Terminal.instances = [];
  return { Terminal };
});

vi.mock('@xterm/addon-fit', () => ({
  FitAddon: class FitAddon {
    fit() {
      const dims = globalThis.__fitDims || { cols: 80, rows: 24 };
      if (this.__terminal) {
        this.__terminal.cols = dims.cols;
        this.__terminal.rows = dims.rows;
      }
    }
  },
}));

vi.mock('@xterm/addon-webgl', () => ({
  WebglAddon: class WebglAddon {
    onContextLoss() {}
    dispose() {}
  },
}));

vi.mock('@xterm/addon-search', () => ({
  SearchAddon: class SearchAddon {
    onDidChangeResults() {
      return { dispose: vi.fn() };
    }
    clearDecorations() {}
    findNext() {}
    findPrevious() {}
  },
}));

vi.mock('@xterm/addon-web-links', () => ({
  WebLinksAddon: class WebLinksAddon {},
}));

vi.mock('@tauri-apps/plugin-opener', () => ({ openUrl: vi.fn(async () => {}) }));
vi.mock('@xterm/xterm/css/xterm.css', () => ({}));

let TerminalComponent;
let MockTerminal;

// jsdom reports 0×0 for every element; the component retries opening until
// the host is sized. The host size is a test-controlled mutable.
const hostSize = { width: 800, height: 600 };
let resizeObserverCallbacks = [];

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
    loadTerminalHistory: vi.fn(async () => ({ success: true, exists: false })),
    createTerminal: vi.fn(async () => ({ success: true })),
    closeTerminal: vi.fn(async () => ({ success: true })),
    deleteTerminalHistory: vi.fn(async () => ({ success: true })),
    saveTerminalHistory: vi.fn(async () => ({ success: true })),
    onTerminalData: vi.fn((_id, cb) => cb),
    onTerminalExit: vi.fn((cb) => cb),
    removeListener: vi.fn(),
    writeTerminal: vi.fn(async () => ({ success: true })),
    ackTerminalData: vi.fn(),
    resizeTerminal: vi.fn(async () => ({ success: true })),
    getTerminalCwd: vi.fn(async () => ({ success: true, cwd: null })),
    ...overrides,
  };
  window.electronAPI = api;
  return api;
};

const renderTerminal = (terminalId, overrides = {}) => {
  const onResize = vi.fn();
  const utils = render(
    <TerminalComponent
      terminalId={terminalId}
      shellId="bash"
      onResize={onResize}
      onProcessExit={vi.fn()}
      onSplitTerminal={vi.fn()}
      onCloseTerminal={vi.fn()}
      onToggleSaveHistory={vi.fn()}
      onOpenFilePath={vi.fn()}
      registerFocusable={vi.fn()}
      unregisterFocusable={vi.fn()}
      {...overrides}
    />,
  );
  return { ...utils, onResize };
};

const flush = async () => {
  await act(async () => {});
};

const advance = (ms) => {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
};

const fireResizeObserver = () => {
  for (const cb of resizeObserverCallbacks) {
    cb([{ contentRect: { width: hostSize.width, height: hostSize.height } }]);
  }
};

beforeAll(async () => {
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
    configurable: true,
    get() {
      return hostSize.width;
    },
  });
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    get() {
      return hostSize.height;
    },
  });
  ({ Terminal: MockTerminal } = await import('@xterm/xterm'));
  TerminalComponent = (await import('./TerminalComponent.jsx')).default;
});

beforeEach(() => {
  vi.useFakeTimers();
  hostSize.width = 800;
  hostSize.height = 600;
  globalThis.__fitDims = { cols: 80, rows: 24 };
  resizeObserverCallbacks = [];
  MockTerminal.instances.length = 0;
  globalThis.ResizeObserver = class ResizeObserver {
    constructor(cb) {
      resizeObserverCallbacks.push(cb);
    }
    observe() {}
    disconnect() {}
  };
  // No localStorage.clear(): this jsdom/Node combo exposes no
  // localStorage global, and the component guards every access itself.
  installApi();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  delete window.electronAPI;
  delete globalThis.__fitDims;
});

describe('TerminalComponent resize ownership (PT-2, PT-8)', () => {
  it('does not record pre-spawn dims, sends one onResize after spawn, dedupes unchanged dims', async () => {
    const create = deferred();
    const api = installApi({ createTerminal: vi.fn(() => create.promise) });
    const { onResize } = renderTerminal('t-resize');

    await flush();
    expect(api.createTerminal).toHaveBeenCalledTimes(1);

    // The debounced first fit runs while not ready: it must neither call
    // onResize nor record the dims, or the post-spawn resize would be
    // swallowed as "unchanged".
    advance(100);
    fireResizeObserver();
    advance(100);
    expect(onResize).not.toHaveBeenCalled();

    await act(async () => {
      create.resolve({ success: true });
    });
    await flush();
    advance(100);
    expect(onResize).toHaveBeenCalledTimes(1);
    expect(onResize).toHaveBeenCalledWith(80, 24);
    // The component never sends resize IPC itself; App owns it via onResize.
    expect(api.resizeTerminal).not.toHaveBeenCalled();

    fireResizeObserver();
    advance(100);
    expect(onResize).toHaveBeenCalledTimes(1);

    globalThis.__fitDims = { cols: 100, rows: 30 };
    fireResizeObserver();
    advance(100);
    expect(onResize).toHaveBeenCalledTimes(2);
    expect(onResize).toHaveBeenLastCalledWith(100, 30);
  });

  it('cancels a pending debounced resize on unmount', async () => {
    const { unmount, onResize } = renderTerminal('t-resize-cancel');
    await flush();
    advance(200);
    expect(onResize).toHaveBeenCalledTimes(1);

    fireResizeObserver();
    unmount();
    advance(500);
    expect(onResize).toHaveBeenCalledTimes(1);
  });
});

describe('TerminalComponent unmount with pending work (PT-3)', () => {
  it('does not spawn when unmounted while the history read is pending', async () => {
    const history = deferred();
    const api = installApi({ loadTerminalHistory: vi.fn(() => history.promise) });
    // History load is opt-in; without it historyPromise resolves at once.
    const { unmount } = renderTerminal('t-history-pending', { initialSaveHistory: true });

    await flush();
    unmount();
    expect(api.closeTerminal).toHaveBeenCalledTimes(1);

    await act(async () => {
      history.resolve({ success: true, exists: false });
    });
    await flush();
    advance(1000);
    expect(api.createTerminal).not.toHaveBeenCalled();
  });

  it('closes a spawn that lands after unmount instead of leaving an ownerless PTY', async () => {
    const create = deferred();
    const api = installApi({ createTerminal: vi.fn(() => create.promise) });
    const { unmount, onResize } = renderTerminal('t-spawn-pending');

    await flush();
    expect(api.createTerminal).toHaveBeenCalledTimes(1);
    unmount();
    expect(api.closeTerminal).toHaveBeenCalledTimes(1);

    await act(async () => {
      create.resolve({ success: true });
    });
    await flush();
    advance(200);

    expect(api.closeTerminal).toHaveBeenCalledTimes(2);
    expect(onResize).not.toHaveBeenCalled();
  });

  it('cancels the open-retry loop when unmounted while the host is still zero-sized', async () => {
    hostSize.width = 0;
    hostSize.height = 0;
    const { unmount } = renderTerminal('t-zero-size');

    await flush();
    expect(MockTerminal.instances[0].openCalls).toBe(0);
    unmount();
    advance(1000);
    expect(MockTerminal.instances[0].openCalls).toBe(0);
  });

  it('drops the scrollback file after the grace period, and a remount inside it cancels the removal', async () => {
    const api = installApi();
    // History must be ON for the remount's load to cancel the removal.
    const first = renderTerminal('t-scrollback-grace', { initialSaveHistory: true });
    await flush();
    first.unmount();
    advance(1499);
    expect(api.deleteTerminalHistory).not.toHaveBeenCalled();

    // Remounting before the grace expires is an HMR-style reload: the
    // restore's history load cancels the pending removal.
    renderTerminal('t-scrollback-grace', { initialSaveHistory: true });
    await flush();
    advance(1500);
    expect(api.deleteTerminalHistory).not.toHaveBeenCalled();
  });
});

describe('TerminalComponent context-menu keyboard navigation', () => {
  const openContextMenu = (container) => {
    fireEvent.contextMenu(container.querySelector('.terminal-container'), { clientX: 10, clientY: 10 });
  };
  const menuItem = (container, text) =>
    [...container.querySelectorAll('[role="menuitem"]')].find((el) => el.textContent.trim() === text);

  it('focuses the first enabled item on open and skips disabled items while navigating', async () => {
    const { container } = renderTerminal('t-menu-nav');
    openContextMenu(container);
    // Default mock: no selection and no openable cwd, so Explorer/Copy/Open
    // selection are disabled. First enabled is Split.
    expect(document.activeElement).toBe(menuItem(container, 'Split'));
    fireEvent.keyDown(document.activeElement, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(menuItem(container, 'Search in terminal'));
    fireEvent.keyDown(document.activeElement, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(menuItem(container, 'Clear terminal'));
    fireEvent.keyDown(document.activeElement, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(menuItem(container, 'Search in terminal'));
    fireEvent.keyDown(document.activeElement, { key: 'Home' });
    expect(document.activeElement).toBe(menuItem(container, 'Split'));
    expect(fireEvent.keyDown(document.activeElement, { key: 'ArrowRight' })).toBe(false);
    expect(fireEvent.keyDown(document.activeElement, { key: 'ArrowLeft' })).toBe(false);
    expect(document.activeElement).toBe(menuItem(container, 'Split'));
    fireEvent.keyDown(document.activeElement, { key: 'End' });
    expect(document.activeElement).toBe(menuItem(container, 'Close tab'));
    fireEvent.keyDown(document.activeElement, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(menuItem(container, 'Split'));
    fireEvent.keyDown(document.activeElement, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(menuItem(container, 'Close tab'));
    await flush();
  });

  it('does not steal arrow-key focus when the explorer gate resolves', async () => {
    // The gate's cwd must pass this host platform's openability rule
    // (win32 accepts drive/UNC only), and the label is platform-specific.
    const cwd = process.platform === 'win32' ? 'C:\\dev\\AI' : '/tmp';
    installApi({ getTerminalCwd: vi.fn(async () => ({ success: true, cwd })) });
    const { container } = renderTerminal('t-menu-async');
    openContextMenu(container);
    fireEvent.keyDown(document.activeElement, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(menuItem(container, 'Search in terminal'));
    await flush();
    expect(document.activeElement).toBe(menuItem(container, 'Search in terminal'));
    expect(menuItem(container, openCurrentPathLabel())?.disabled).toBe(false);
  });

  it('activating an item keeps focus on the terminal side, not on the body', async () => {
    const sentinel = document.createElement('button');
    sentinel.textContent = 'sentinel';
    document.body.appendChild(sentinel);
    sentinel.focus();
    try {
      const { container } = renderTerminal('t-menu-activate');
      openContextMenu(container);
      fireEvent.click(menuItem(container, 'Clear terminal'));
      expect(container.querySelector('.terminal-context-menu')).toBeNull();
      expect(document.activeElement).toBe(sentinel);
    } finally {
      sentinel.remove();
    }
    await flush();
  });

  it('Escape closes and restores focus to the previously focused element', async () => {
    const sentinel = document.createElement('button');
    sentinel.textContent = 'sentinel';
    document.body.appendChild(sentinel);
    sentinel.focus();
    try {
      const { container } = renderTerminal('t-menu-escape');
      openContextMenu(container);
      expect(document.activeElement).toBe(menuItem(container, 'Split'));
      fireEvent.keyDown(document.activeElement, { key: 'Escape' });
      expect(container.querySelector('.terminal-context-menu')).toBeNull();
      expect(document.activeElement).toBe(sentinel);
    } finally {
      sentinel.remove();
    }
    await flush();
  });

  it('Tab closes and restores focus to the previously focused element', async () => {
    const sentinel = document.createElement('button');
    sentinel.textContent = 'sentinel';
    document.body.appendChild(sentinel);
    sentinel.focus();
    try {
      const { container } = renderTerminal('t-menu-tab');
      openContextMenu(container);
      fireEvent.keyDown(document.activeElement, { key: 'Tab' });
      expect(container.querySelector('.terminal-context-menu')).toBeNull();
      expect(document.activeElement).toBe(sentinel);
    } finally {
      sentinel.remove();
    }
    await flush();
  });

  it('still closes on click-outside', async () => {
    const { container } = renderTerminal('t-menu-outside');
    openContextMenu(container);
    expect(container.querySelector('.terminal-context-menu')).toBeTruthy();
    fireEvent.mouseDown(document.body);
    expect(container.querySelector('.terminal-context-menu')).toBeNull();
    await flush();
  });
});

describe('TerminalComponent spawn failure', () => {
  it('shows the retry overlay on failure and re-spawns on Retry', async () => {
    const api = installApi({
      createTerminal: vi
        .fn()
        .mockResolvedValueOnce({ success: false, error: 'shell missing' })
        .mockResolvedValueOnce({ success: true }),
    });
    const { container } = renderTerminal('t-spawn-failure');

    // waitFor cannot poll under fake timers, so flush microtasks directly.
    await flush();
    expect(api.createTerminal).toHaveBeenCalledTimes(1);
    expect(container.querySelector('[role="alert"]')).toBeTruthy();
    expect(container.textContent).toMatch(/shell missing/);

    fireEvent.click(container.querySelector('.terminal-spawn-error-retry'));
    await flush();

    expect(api.createTerminal).toHaveBeenCalledTimes(2);
    expect(container.querySelector('[role="alert"]')).toBeNull();
  });
});

describe('TerminalComponent scrollback watermark seeding', () => {
  const storedHistory = () => ({
    success: true,
    exists: true,
    payload: { t: 111, v: 3, s: 42, lines: ['line-1', 'line-2'] },
  });

  it('first flush after an idle restore persists the loaded seq, not 0', async () => {
    const api = installApi({ loadTerminalHistory: vi.fn(async () => storedHistory()) });
    renderTerminal('t-restore-seq', { initialSaveHistory: true });

    await flush(); // history load + spawn handshake
    expect(api.createTerminal.mock.calls[0]).toEqual(['t-restore-seq', 'bash', 111, undefined, 42]);

    advance(300); // restore settle
    await flush(); // writeRestored
    expect(MockTerminal.instances[0].writes.join('')).toContain('line-1');

    advance(5000); // first flush tick, no new PTY output
    await flush();
    expect(api.saveTerminalHistory).toHaveBeenCalledTimes(1);
    const [id, payload] = api.saveTerminalHistory.mock.calls[0];
    expect(id).toBe('t-restore-seq');
    expect(payload.s).toBe(42);
    expect(payload.lines).toEqual(['line-1', 'line-2']);
  });

  it('does not flush (or delete) while the history load is still pending', async () => {
    const history = deferred();
    const api = installApi({ loadTerminalHistory: vi.fn(() => history.promise) });
    renderTerminal('t-restore-pending', { initialSaveHistory: true });

    await flush();
    advance(5000); // flush tick lands mid-load: buffer holds no restore yet
    expect(api.saveTerminalHistory).not.toHaveBeenCalled();
    expect(api.deleteTerminalHistory).not.toHaveBeenCalled();

    await act(async () => {
      history.resolve(storedHistory());
    });
    await flush();
    expect(MockTerminal.instances[0].writes.join('')).toContain('line-1');

    advance(5000); // dirty stayed set through the gated tick
    await flush();
    expect(api.saveTerminalHistory).toHaveBeenCalledTimes(1);
    expect(api.saveTerminalHistory.mock.calls[0][1].s).toBe(42);
  });
});
