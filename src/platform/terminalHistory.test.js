// #56: opt-in scrollback history — per-terminal `saveHistory` flag in
// the tab config, global `saveHistoryAuto` seeding only new terminals,
// legacy tabs defaulting OFF, and the status-bar HST visibility rules.

import { describe, it, expect } from 'vitest';
import {
  contextMenuHistoryLabel,
  effectiveSaveHistory,
  historyModuleAriaLabel,
  historyModuleLabel,
  historyModuleTitle,
  historyModuleVisible,
  historySeparatorVisible,
  normalizeTerminalHistoryConfig,
  saveHistoryForNewTerminal,
  shouldLoadHistory,
  shouldSaveHistory,
  terminalConfigWithSaveHistory,
} from './terminalHistory';

describe('saveHistoryForNewTerminal (global default at creation)', () => {
  it('is ON when the global setting is Enabled', () => {
    expect(saveHistoryForNewTerminal({ saveHistoryAuto: true })).toBe(true);
  });

  it('is OFF when the global setting is Disabled', () => {
    expect(saveHistoryForNewTerminal({ saveHistoryAuto: false })).toBe(false);
  });

  it('defaults to OFF for missing settings (fresh install)', () => {
    expect(saveHistoryForNewTerminal(undefined)).toBe(false);
    expect(saveHistoryForNewTerminal(null)).toBe(false);
    expect(saveHistoryForNewTerminal({})).toBe(false);
  });
});

describe('effectiveSaveHistory (existing/restored tabs)', () => {
  it('honours an explicit boolean, either way', () => {
    expect(effectiveSaveHistory({ saveHistory: true })).toBe(true);
    expect(effectiveSaveHistory({ saveHistory: false })).toBe(false);
  });

  it('defaults legacy tabs without the field to OFF', () => {
    expect(effectiveSaveHistory({})).toBe(false);
    expect(effectiveSaveHistory({ shellId: 'bash' })).toBe(false);
    expect(effectiveSaveHistory(undefined)).toBe(false);
    expect(effectiveSaveHistory(null)).toBe(false);
  });

  it('treats non-boolean values as OFF', () => {
    expect(effectiveSaveHistory({ saveHistory: 'yes' })).toBe(false);
    expect(effectiveSaveHistory({ saveHistory: 1 })).toBe(false);
  });
});

describe('normalizeTerminalHistoryConfig (restore)', () => {
  it('makes a legacy missing flag explicit OFF, preserving other keys', () => {
    expect(normalizeTerminalHistoryConfig({ shellId: 'bash', cwd: '/tmp' }))
      .toEqual({ shellId: 'bash', cwd: '/tmp', saveHistory: false });
    expect(normalizeTerminalHistoryConfig(undefined)).toEqual({ saveHistory: false });
  });

  it('preserves an explicit boolean', () => {
    expect(normalizeTerminalHistoryConfig({ saveHistory: true })).toEqual({ saveHistory: true });
    expect(normalizeTerminalHistoryConfig({ saveHistory: false })).toEqual({ saveHistory: false });
  });
});

describe('terminalConfigWithSaveHistory (creation / toggle)', () => {
  it('sets the flag and preserves shellId/cwd', () => {
    expect(terminalConfigWithSaveHistory({ shellId: 'zsh', cwd: '/x' }, true))
      .toEqual({ shellId: 'zsh', cwd: '/x', saveHistory: true });
    expect(terminalConfigWithSaveHistory(undefined, false)).toEqual({ saveHistory: false });
  });
});

describe('history load/save gating', () => {
  it('ON loads and saves; OFF does neither', () => {
    expect(shouldLoadHistory(true)).toBe(true);
    expect(shouldSaveHistory(true)).toBe(true);
    expect(shouldLoadHistory(false)).toBe(false);
    expect(shouldSaveHistory(false)).toBe(false);
  });
});

describe('contextMenuHistoryLabel (action semantics)', () => {
  it('names the action the click performs: Enable when OFF, Disable when ON', () => {
    expect(contextMenuHistoryLabel(false)).toBe('Enable scrollback saving');
    expect(contextMenuHistoryLabel(true)).toBe('Disable scrollback saving');
  });
});

describe('status-bar HST module', () => {
  it('shows only for a focused terminal (focused-component-only)', () => {
    expect(historyModuleVisible('terminal')).toBe(true);
    expect(historyModuleVisible('editor')).toBe(false);
    expect(historyModuleVisible('spreadsheet')).toBe(false);
    expect(historyModuleVisible(null)).toBe(false);
    expect(historyModuleVisible(undefined)).toBe(false);
  });

  it('separator appears exactly when the HST module does', () => {
    for (const component of ['terminal', 'editor', 'spreadsheet', null, undefined]) {
      expect(historySeparatorVisible(component)).toBe(historyModuleVisible(component));
    }
  });

  it('uses the exact HST: ON / HST: OFF text', () => {
    expect(historyModuleLabel(true)).toBe('HST: ON');
    expect(historyModuleLabel(false)).toBe('HST: OFF');
    expect(historyModuleTitle(true)).toContain('on');
    expect(historyModuleTitle(false)).toContain('off');
    expect(historyModuleAriaLabel(true)).toContain('history on');
    expect(historyModuleAriaLabel(false)).toContain('history off');
  });
});
