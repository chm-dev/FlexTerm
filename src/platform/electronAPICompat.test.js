// `terminal-data` dispatch keyed by terminal id, via mocked
// Tauri Channel/invoke boundaries (node env, no WebView).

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

// `listen` records handlers per event and resolves to an unlisten
// that removes the handler, for late-unmount cleanup.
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

describe('clipboard commands', () => {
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

describe('terminal-data dispatch is keyed by terminal id', () => {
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

describe('push subscriptions', () => {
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

  it('getTerminalMetadata invokes the backend metadata command', async () => {
    const api = await loadApi();
    await api.getTerminalMetadata('terminal-1');
    expect(invoke).toHaveBeenCalledWith('get_terminal_metadata', { terminalId: 'terminal-1' });
  });

  it('onTerminalMetadataChanged delivers the unwrapped payload and unsubscribes', async () => {
    const api = await loadApi();
    const cb = vi.fn();
    const unlisten = await api.onTerminalMetadataChanged(cb);
    expect(listen).toHaveBeenCalledWith('terminal-metadata-changed', expect.any(Function));

    const payload = { terminalId: 'terminal-1', pid: 1234, busy: true, foregroundPid: 5678, foregroundName: 'cargo' };
    emitEvent('terminal-metadata-changed', payload);
    expect(cb).toHaveBeenCalledWith(payload);

    unlisten();
    emitEvent('terminal-metadata-changed', { ...payload, busy: false });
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

describe('PTY data seq prefix + ack credit', () => {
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

describe('push subscriptions (continued)', () => {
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

describe('never-reject contract + PT-6 sinceSeq', () => {
  it('createTerminal forwards sinceMs, cwd and sinceSeq (5th argument)', async () => {
    const api = await loadApi();
    const result = await api.createTerminal('t1', 'bash', 1700000000000, '/srv', 42);
    expect(result).toEqual({ success: true });
    expect(invoke).toHaveBeenCalledWith(
      'create_terminal',
      expect.objectContaining({
        terminalId: 't1',
        shellId: 'bash',
        sinceMs: 1700000000000,
        cwd: '/srv',
        sinceSeq: 42,
      }),
    );
  });

  it('createTerminal defaults sinceSeq to null so the backend falls back to sinceMs', async () => {
    const api = await loadApi();
    await api.createTerminal('t1', 'bash', 123, '/srv');
    expect(invoke).toHaveBeenCalledWith(
      'create_terminal',
      expect.objectContaining({ sinceMs: 123, sinceSeq: null }),
    );
  });

  it('passes existed:true through on a successful reattach', async () => {
    const api = await loadApi();
    invoke.mockResolvedValueOnce({ success: true, existed: true });
    const result = await api.createTerminal('t1', 'bash');
    expect(result).toEqual({ success: true, existed: true });
  });

  it('normalises an invoke rejection to {success:false, error} instead of throwing', async () => {
    const api = await loadApi();
    invoke.mockRejectedValueOnce(new Error('transport down'));
    await expect(api.getSettings()).resolves.toEqual({ success: false, error: 'transport down' });
    invoke.mockRejectedValueOnce('string failure');
    await expect(api.writeClipboardText('x')).resolves.toEqual({
      success: false,
      error: 'string failure',
    });
  });

  it('normalises a malformed (non-envelope) response to a failure', async () => {
    const api = await loadApi();
    invoke.mockResolvedValueOnce({ shells: [] }); // no success flag
    await expect(api.getAvailableShells()).resolves.toEqual({
      success: false,
      error: 'Malformed response from get_available_shells',
    });
  });

  it('createTerminal on invoke rejection resolves a failure and keeps channels usable', async () => {
    const api = await loadApi();
    invoke.mockRejectedValueOnce(new Error('spawn boom'));
    const result = await api.createTerminal('t1', 'bash', 0, null, 0);
    expect(result).toEqual({ success: false, error: 'spawn boom' });
  });

  it('createTerminal rejects a missing terminalId without invoking', async () => {
    const api = await loadApi();
    await expect(api.createTerminal('', 'bash')).resolves.toEqual({
      success: false,
      error: 'createTerminal requires a terminalId',
    });
    expect(invoke).not.toHaveBeenCalled();
  });

  it('a malformed data payload does not throw into the dispatcher', async () => {
    const api = await loadApi();
    const seen = [];
    api.onTerminalData('t1', (...args) => seen.push(args));
    await api.createTerminal('t1', 'bash');
    expect(() => dataChannel(0).onmessage(12345)).not.toThrow();
    expect(() => dataChannel(0).onmessage('!!!not-base64!!!')).not.toThrow();
    expect(seen).toHaveLength(2);
  });
});
