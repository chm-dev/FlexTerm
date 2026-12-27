// #55: push-based cwd tracking (platform/cwdTracking.js) — the pure
// half of StatusBar.jsx's `terminal-cwd-changed` subscription: payload
// validation, focused-terminal gating (a background or closed
// terminal's event must never overwrite the focused path), and the
// one-shot initial-value shape.

import { describe, it, expect } from 'vitest';
import {
  TERMINAL_CWD_CHANGED_EVENT,
  parseCwdChangedPayload,
  isCwdEventForActiveTerminal,
  cwdFromOneShot,
} from './cwdTracking';

describe('TERMINAL_CWD_CHANGED_EVENT', () => {
  it('names the backend event', () => {
    expect(TERMINAL_CWD_CHANGED_EVENT).toBe('terminal-cwd-changed');
  });
});

describe('parseCwdChangedPayload', () => {
  it('parses a well-formed event', () => {
    expect(parseCwdChangedPayload({ terminalId: 'terminal-1', cwd: '/home/chm' }))
      .toEqual({ terminalId: 'terminal-1', cwd: '/home/chm' });
  });

  it('accepts an empty cwd string (cwd is always a string, never null)', () => {
    expect(parseCwdChangedPayload({ terminalId: 'terminal-1', cwd: '' }))
      .toEqual({ terminalId: 'terminal-1', cwd: '' });
  });

  it('rejects a null / non-string cwd (the backend never emits null)', () => {
    expect(parseCwdChangedPayload({ terminalId: 'terminal-1', cwd: null })).toBeNull();
    expect(parseCwdChangedPayload({ terminalId: 'terminal-1', cwd: undefined })).toBeNull();
    expect(parseCwdChangedPayload({ terminalId: 'terminal-1', cwd: 42 })).toBeNull();
  });

  it('rejects a missing / empty / non-string terminalId', () => {
    expect(parseCwdChangedPayload({ cwd: '/tmp' })).toBeNull();
    expect(parseCwdChangedPayload({ terminalId: '', cwd: '/tmp' })).toBeNull();
    expect(parseCwdChangedPayload({ terminalId: 7, cwd: '/tmp' })).toBeNull();
  });

  it('rejects non-object payloads', () => {
    expect(parseCwdChangedPayload(null)).toBeNull();
    expect(parseCwdChangedPayload(undefined)).toBeNull();
    expect(parseCwdChangedPayload('terminal-1')).toBeNull();
    expect(parseCwdChangedPayload([])).toBeNull();
  });
});

describe('isCwdEventForActiveTerminal', () => {
  it('applies an event for the focused terminal', () => {
    expect(isCwdEventForActiveTerminal(
      { kind: 'terminal', id: 'terminal-1' },
      { terminalId: 'terminal-1', cwd: '/srv' },
    )).toBe(true);
  });

  it('ignores an event for a non-focused terminal', () => {
    expect(isCwdEventForActiveTerminal(
      { kind: 'terminal', id: 'terminal-1' },
      { terminalId: 'terminal-2', cwd: '/srv' },
    )).toBe(false);
  });

  it('ignores every event when the focus is an editor or nothing', () => {
    expect(isCwdEventForActiveTerminal(
      { kind: 'editor', id: 'editor-1' },
      { terminalId: 'terminal-1', cwd: '/srv' },
    )).toBe(false);
    expect(isCwdEventForActiveTerminal(null, { terminalId: 'terminal-1', cwd: '/srv' })).toBe(false);
    expect(isCwdEventForActiveTerminal(undefined, { terminalId: 'terminal-1', cwd: '/srv' })).toBe(false);
  });

  it('ignores malformed payloads even for the focused terminal', () => {
    expect(isCwdEventForActiveTerminal(
      { kind: 'terminal', id: 'terminal-1' },
      { terminalId: 'terminal-1', cwd: null },
    )).toBe(false);
    expect(isCwdEventForActiveTerminal({ kind: 'terminal', id: 'terminal-1' }, null)).toBe(false);
  });
});

describe('cwdFromOneShot', () => {
  it('returns the cwd on a successful read', () => {
    expect(cwdFromOneShot({ success: true, cwd: '/home/chm' })).toBe('/home/chm');
  });

  it('returns an empty string on a failed read or missing cwd', () => {
    expect(cwdFromOneShot({ success: false, error: 'gone' })).toBe('');
    expect(cwdFromOneShot({ success: true })).toBe('');
    expect(cwdFromOneShot(null)).toBe('');
    expect(cwdFromOneShot(undefined)).toBe('');
  });
});
