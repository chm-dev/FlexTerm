// #1 (OPTIMIZATIONS.md): `terminal-data` dispatch is keyed by terminal id.
// Pure wiring test — mock the Tauri `Channel`/`invoke` boundary, capture the
// per-terminal Channel instances `createTerminal` installs, and drive their
// `onmessage` directly (node env, no WebView). `createTerminal`'s returned
// invoke promise is irrelevant to dispatch, so it resolves immediately.

import { describe, it, expect, vi, beforeEach } from 'vitest';

const channels = [];
const invoke = vi.fn(() => Promise.resolve({ success: true }));

vi.mock('@tauri-apps/api/core', () => {
  class FakeChannel {
    constructor() {
      this.onmessage = null;
      channels.push(this);
    }
  }
  return { Channel: FakeChannel, invoke };
});

// #55: `listen` records handlers per event name and resolves to an
// unlisten that removes the handler — the shape the components rely on
// for late-unmount cleanup.
const eventHandlers = new Map(); // event name -> Set<cb>
const listen = vi.fn((eventName, cb) => {
  let cbs = eventHandlers.get(eventName);
  if (!cbs) eventHandlers.set(eventName, (cbs = new Set()));
  cbs.add(cb);
  return Promise.resolve(() => cbs.delete(cb));
});
const emitEvent = (eventName, payload) => {
  for (const cb of [...(eventHandlers.get(eventName) ?? [])]) cb({ payload });
};

vi.mock('@tauri-apps/api/event', () => ({ listen }));

async function loadApi() {
  vi.resetModules();
  channels.length = 0;
  eventHandlers.clear();
  invoke.mockClear();
  listen.mockClear();
  global.window = {};
  await import('./electronAPICompat.js');
  return global.window.electronAPI;
}

// createTerminal installs data first, then exit. Return the data Channel
// for the n-th createTerminal call (0-based).
const dataChannel = (n) => channels[n * 2];

beforeEach(() => {
  vi.clearAllMocks();
});

describe('clipboard commands (#29)', () => {
  it('writeClipboardText invokes write_clipboard_text with the text', async () => {
    const api = await loadApi();
    await api.writeClipboardText('hello\r\nworld');
    expect(invoke).toHaveBeenCalledWith('write_clipboard_text', { text: 'hello\r\nworld' });
  });

  it('readClipboardText invokes read_clipboard_text with no args', async () => {
    const api = await loadApi();
    await api.readClipboardText();
    expect(invoke).toHaveBeenCalledWith('read_clipboard_text');
  });
});

describe('terminal-data dispatch is keyed by terminal id (#1)', () => {
  it('delivers a chunk only to the owning terminal\'s listeners', async () => {
    const api = await loadApi();
    const seenA = [];
    const seenB = [];
    api.onTerminalData('terminal-1', (id, data, seq) => seenA.push([id, data, seq]));
    api.onTerminalData('terminal-2', (id, data, seq) => seenB.push([id, data, seq]));

    await api.createTerminal('terminal-1', 'cmd');
    await api.createTerminal('terminal-2', 'cmd');

    dataChannel(0).onmessage('1:aGk=');
    expect(seenA).toEqual([['terminal-1', new Uint8Array([104, 105]), 1]]);
    expect(seenB).toEqual([]);

    dataChannel(1).onmessage('1:aGk=');
    expect(seenA).toHaveLength(1);
    expect(seenB).toEqual([['terminal-2', new Uint8Array([104, 105]), 1]]);
  });

  it('returns the callback from onTerminalData for removal', async () => {
    const api = await loadApi();
    const cb = vi.fn();
    expect(api.onTerminalData('terminal-1', cb)).toBe(cb);
  });

  it('removeListener drops only that terminal\'s listener, keyed by id', async () => {
    const api = await loadApi();
    const cbA = vi.fn();
    const cbB = vi.fn();
    api.onTerminalData('terminal-1', cbA);
    api.onTerminalData('terminal-2', cbB);

    api.removeListener('terminal-data', cbA, 'terminal-1');

    await api.createTerminal('terminal-1', 'cmd');
    await api.createTerminal('terminal-2', 'cmd');
    dataChannel(0).onmessage('1:aGk=');
    dataChannel(1).onmessage('1:aGk=');
    expect(cbA).not.toHaveBeenCalled();
    expect(cbB).toHaveBeenCalledTimes(1);
  });

  it('removeListener without an id scans every bucket', async () => {
    const api = await loadApi();
    const cb = vi.fn();
    api.onTerminalData('terminal-1', cb);
    api.onTerminalData('terminal-2', cb);
    api.removeListener('terminal-data', cb);

    await api.createTerminal('terminal-1', 'cmd');
    dataChannel(0).onmessage('1:aGk=');
    expect(cb).not.toHaveBeenCalled();
  });

  it('removeAllListeners clears every terminal-data bucket', async () => {
    const api = await loadApi();
    const cb = vi.fn();
    api.onTerminalData('terminal-1', cb);
    api.removeAllListeners('terminal-data');

    await api.createTerminal('terminal-1', 'cmd');
    dataChannel(0).onmessage('1:aGk=');
    expect(cb).not.toHaveBeenCalled();
  });

  it('dispatch to an unregistered terminal id is a no-op', async () => {
    const api = await loadApi();
    await api.createTerminal('terminal-1', 'cmd');
    expect(() => dataChannel(0).onmessage('1:aGk=')).not.toThrow();
  });

  it('terminal-exit still broadcasts to all exit listeners', async () => {
    const api = await loadApi();
    const cb1 = vi.fn();
    const cb2 = vi.fn();
    api.onTerminalExit(cb1);
    api.onTerminalExit(cb2);

    await api.createTerminal('terminal-1', 'cmd');
    channels[1].onmessage({ exitCode: 3 });

    expect(cb1).toHaveBeenCalledWith('terminal-1', 3);
    expect(cb2).toHaveBeenCalledWith('terminal-1', 3);
  });
});

describe('push subscriptions (#55)', () => {
  it('watchFileMtime / unwatchFileMtime invoke the backend watch commands', async () => {
    const api = await loadApi();
    await api.watchFileMtime('/tmp/a.txt');
    await api.unwatchFileMtime('/tmp/a.txt');
    expect(invoke).toHaveBeenCalledWith('watch_file_mtime', { path: '/tmp/a.txt' });
    expect(invoke).toHaveBeenCalledWith('unwatch_file_mtime', { path: '/tmp/a.txt' });
  });

  it('onTerminalCwdChanged delivers the unwrapped payload and unsubscribes', async () => {
    const api = await loadApi();
    const cb = vi.fn();
    const unlisten = await api.onTerminalCwdChanged(cb);
    expect(listen).toHaveBeenCalledWith('terminal-cwd-changed', expect.any(Function));

    emitEvent('terminal-cwd-changed', { terminalId: 'terminal-1', cwd: '/srv' });
    expect(cb).toHaveBeenCalledWith({ terminalId: 'terminal-1', cwd: '/srv' });

    unlisten();
    emitEvent('terminal-cwd-changed', { terminalId: 'terminal-1', cwd: '/other' });
    expect(cb).toHaveBeenCalledTimes(1);
  });

  it('onFileMtimeChanged delivers the unwrapped payload and unsubscribes', async () => {
    const api = await loadApi();
    const cb = vi.fn();
    const unlisten = await api.onFileMtimeChanged(cb);
    expect(listen).toHaveBeenCalledWith('file-mtime-changed', expect.any(Function));

    emitEvent('file-mtime-changed', { path: '/tmp/a.txt', mtimeMs: 1700000000001 });
    expect(cb).toHaveBeenCalledWith({ path: '/tmp/a.txt', mtimeMs: 1700000000001 });

    unlisten();
    emitEvent('file-mtime-changed', { path: '/tmp/a.txt', mtimeMs: 1700000000002 });
    expect(cb).toHaveBeenCalledTimes(1);
  });
});

describe('PTY data seq prefix + ack credit (#58)', () => {
  it('splits the seq from base64 and passes it to listeners', async () => {
    const api = await loadApi();
    const seen = [];
    api.onTerminalData('terminal-1', (id, data, seq) => seen.push([id, data, seq]));
    await api.createTerminal('terminal-1', 'cmd');
    dataChannel(0).onmessage('42:aGk=');
    expect(seen).toEqual([['terminal-1', new Uint8Array([104, 105]), 42]]);
  });

  it('decodes a bare base64 payload with a null seq (no ack key)', async () => {
    const api = await loadApi();
    const seen = [];
    api.onTerminalData('terminal-1', (id, data, seq) => seen.push([id, data, seq]));
    await api.createTerminal('terminal-1', 'cmd');
    dataChannel(0).onmessage('aGk=');
    expect(seen).toEqual([['terminal-1', new Uint8Array([104, 105]), null]]);
  });

  it('ackTerminalData invokes pty_data_ack with the terminal id and seq', async () => {
    const api = await loadApi();
    api.ackTerminalData('terminal-1', 42);
    expect(invoke).toHaveBeenCalledWith('pty_data_ack', { terminalId: 'terminal-1', seq: 42 });
  });

  it('ackTerminalData with a null seq is a no-op', async () => {
    const api = await loadApi();
    api.ackTerminalData('terminal-1', null);
    expect(invoke).not.toHaveBeenCalled();
  });
});

describe('push subscriptions (#55) (continued)', () => {
  it('the two push channels are independent', async () => {
    const api = await loadApi();
    const cwdCb = vi.fn();
    const mtimeCb = vi.fn();
    await api.onTerminalCwdChanged(cwdCb);
    await api.onFileMtimeChanged(mtimeCb);

    emitEvent('file-mtime-changed', { path: '/tmp/a.txt', mtimeMs: 1 });
    expect(cwdCb).not.toHaveBeenCalled();
    expect(mtimeCb).toHaveBeenCalledTimes(1);
  });
});
