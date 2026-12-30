// Metadata payload validation, focused-terminal gating, one-shot value.

import { describe, it, expect } from 'vitest';
import {
  TERMINAL_METADATA_CHANGED_EVENT,
  parseMetadataChangedPayload,
  isMetadataEventForActiveTerminal,
  metadataFromOneShot,
} from './metadataTracking';

const busyPayload = {
  terminalId: 'terminal-1', pid: 1234, busy: true, foregroundPid: 5678, foregroundName: 'cargo',
};

describe('TERMINAL_METADATA_CHANGED_EVENT', () => {
  it('names the backend event', () => {
    expect(TERMINAL_METADATA_CHANGED_EVENT).toBe('terminal-metadata-changed');
  });
});

describe('parseMetadataChangedPayload', () => {
  it('parses a well-formed busy event', () => {
    expect(parseMetadataChangedPayload(busyPayload)).toEqual(busyPayload);
  });

  it('parses a PID-only event (Windows: busy/name null)', () => {
    const pidOnly = { terminalId: 'terminal-1', pid: 1234, busy: null, foregroundPid: null, foregroundName: null };
    expect(parseMetadataChangedPayload(pidOnly)).toEqual(pidOnly);
  });

  it('accepts busy with a null name (unreadable foreground)', () => {
    expect(parseMetadataChangedPayload({ ...busyPayload, foregroundName: null }))
      .toEqual({ ...busyPayload, foregroundName: null });
  });

  it('rejects missing or non-positive pids', () => {
    expect(parseMetadataChangedPayload({ ...busyPayload, pid: 0 })).toBeNull();
    expect(parseMetadataChangedPayload({ ...busyPayload, pid: -1 })).toBeNull();
    expect(parseMetadataChangedPayload({ ...busyPayload, pid: 1.5 })).toBeNull();
    expect(parseMetadataChangedPayload({ ...busyPayload, pid: '1234' })).toBeNull();
    const { pid: _pid, ...noPid } = busyPayload;
    expect(parseMetadataChangedPayload(noPid)).toBeNull();
  });

  it('rejects wrong-typed nullable fields', () => {
    expect(parseMetadataChangedPayload({ ...busyPayload, busy: 'yes' })).toBeNull();
    expect(parseMetadataChangedPayload({ ...busyPayload, foregroundPid: 0 })).toBeNull();
    expect(parseMetadataChangedPayload({ ...busyPayload, foregroundName: 42 })).toBeNull();
  });

  it('rejects a missing / empty / non-string terminalId and non-objects', () => {
    expect(parseMetadataChangedPayload({ ...busyPayload, terminalId: '' })).toBeNull();
    expect(parseMetadataChangedPayload({ ...busyPayload, terminalId: 7 })).toBeNull();
    expect(parseMetadataChangedPayload(null)).toBeNull();
    expect(parseMetadataChangedPayload('terminal-1')).toBeNull();
    expect(parseMetadataChangedPayload([])).toBeNull();
  });
});

describe('isMetadataEventForActiveTerminal', () => {
  it('applies an event for the focused terminal', () => {
    expect(isMetadataEventForActiveTerminal({ kind: 'terminal', id: 'terminal-1' }, busyPayload)).toBe(true);
  });

  it('ignores events for other terminals and non-terminal focus', () => {
    expect(isMetadataEventForActiveTerminal({ kind: 'terminal', id: 'terminal-2' }, busyPayload)).toBe(false);
    expect(isMetadataEventForActiveTerminal({ kind: 'editor', id: 'terminal-1' }, busyPayload)).toBe(false);
    expect(isMetadataEventForActiveTerminal(null, busyPayload)).toBe(false);
  });

  it('ignores malformed payloads even for the focused terminal', () => {
    expect(isMetadataEventForActiveTerminal(
      { kind: 'terminal', id: 'terminal-1' }, { ...busyPayload, pid: 0 },
    )).toBe(false);
  });
});

describe('metadataFromOneShot', () => {
  it('returns the metadata on a successful read', () => {
    expect(metadataFromOneShot({ success: true, ...busyPayload }))
      .toEqual({ pid: 1234, busy: true, foregroundPid: 5678, foregroundName: 'cargo' });
  });

  it('returns null when the pid is unknown or the read failed', () => {
    expect(metadataFromOneShot({ success: true, pid: null, busy: null, foregroundPid: null, foregroundName: null })).toBeNull();
    expect(metadataFromOneShot({ success: false, error: 'gone' })).toBeNull();
    expect(metadataFromOneShot(null)).toBeNull();
    expect(metadataFromOneShot(undefined)).toBeNull();
  });

  it('normalises wrong-typed nullable fields to null', () => {
    expect(metadataFromOneShot({ success: true, pid: 42, busy: 'yes', foregroundPid: 'x', foregroundName: 9 }))
      .toEqual({ pid: 42, busy: null, foregroundPid: null, foregroundName: null });
  });
});
