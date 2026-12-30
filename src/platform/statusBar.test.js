// Dirty dot only for a focused editor with unsaved changes — a
// terminal focus with a stale dirty flag must be false.

import { describe, it, expect } from 'vitest';
import { Model, Actions } from 'flexlayout-react';
import { statusBarDirtyFor, isFocusOnlyModelChange, statusBarMetadataView } from './statusBar';

describe('isFocusOnlyModelChange (focusRevision signal)', () => {
  it('is true only for SET_ACTIVE_TABSET', () => {
    expect(isFocusOnlyModelChange({ type: Actions.SET_ACTIVE_TABSET }, Actions.SET_ACTIVE_TABSET)).toBe(true);
  });

  it('is false for structural / selection actions (those save + bump layoutRevision)', () => {
    for (const type of [Actions.SELECT_TAB, Actions.ADD_NODE, Actions.DELETE_TAB, Actions.MOVE_NODE, Actions.MAXIMIZE_TOGGLE]) {
      expect(isFocusOnlyModelChange({ type }, Actions.SET_ACTIVE_TABSET)).toBe(false);
    }
  });

  it('is false for missing / malformed actions', () => {
    expect(isFocusOnlyModelChange(null, Actions.SET_ACTIVE_TABSET)).toBe(false);
    expect(isFocusOnlyModelChange(undefined, Actions.SET_ACTIVE_TABSET)).toBe(false);
    expect(isFocusOnlyModelChange({}, Actions.SET_ACTIVE_TABSET)).toBe(false);
    expect(isFocusOnlyModelChange({ type: 'SET_ACTIVE_TABSET' }, 'OTHER')).toBe(false);
  });
});

describe('statusBarDirtyFor', () => {
  it('shows the dot only for a dirty editor', () => {
    expect(statusBarDirtyFor('editor', true)).toBe(true);
  });

  it('hides the dot for a clean editor', () => {
    expect(statusBarDirtyFor('editor', false)).toBe(false);
  });

  it('hides the dot for a terminal even when a stale dirty flag is passed', () => {
    // The regression: once an editor was dirty, the dot stayed on after focus
    // moved to a terminal. A terminal focus must never show it, whatever the
    // (stale) dirty flag says.
    expect(statusBarDirtyFor('terminal', true)).toBe(false);
    expect(statusBarDirtyFor('terminal', false)).toBe(false);
  });

  it('hides the dot for spreadsheet and any other component', () => {
    expect(statusBarDirtyFor('spreadsheet', true)).toBe(false);
    expect(statusBarDirtyFor('unknown', true)).toBe(false);
  });

  it('hides the dot when there is no focused component', () => {
    expect(statusBarDirtyFor(null, true)).toBe(false);
    expect(statusBarDirtyFor(undefined, true)).toBe(false);
  });

  it('coerces the dirty flag to a boolean', () => {
    expect(statusBarDirtyFor('editor', undefined)).toBe(false);
    expect(statusBarDirtyFor('editor', null)).toBe(false);
    expect(statusBarDirtyFor('editor', 1)).toBe(true);
    expect(statusBarDirtyFor('editor', 0)).toBe(false);
  });
});

describe('status-bar focus semantics against the real flexlayout Model', () => {
  // Two tabsets: terminals + a spreadsheet on the left, an editor on the
  // right — the same shape the status bar sees at runtime.
  const buildModel = () =>
    Model.fromJson({
      global: {},
      borders: [],
      layout: {
        type: 'row',
        weight: 100,
        children: [
          {
            type: 'tabset',
            weight: 50,
            children: [
              { type: 'tab', name: 'term', component: 'terminal', id: 'terminal-1' },
              { type: 'tab', name: 'sheet', component: 'spreadsheet', id: 'spreadsheet-1' },
            ],
          },
          {
            type: 'tabset',
            weight: 50,
            children: [{ type: 'tab', name: 'edit', component: 'editor', id: 'editor-1' }],
          },
        ],
      },
    });

  // The exact read StatusBar.jsx performs: the selected tab of the active
  // tabset is the focused component. `getActiveTabset()` is undefined on a
  // freshly built model (flexlayout sets `_activeTabSet` on SELECT_TAB /
  // SET_ACTIVE_TABSET only) — StatusBar's optional chaining turns that into
  // "no focus", i.e. no dot.
  const focusedComponent = (model) =>
    model.getActiveTabset()?.getSelectedNode()?.getComponent();

  it('has no focused component on a fresh model (no dot)', () => {
    const model = buildModel();
    expect(model.getActiveTabset()).toBeUndefined();
    expect(focusedComponent(model)).toBeUndefined();
    expect(statusBarDirtyFor(focusedComponent(model), true)).toBe(false);
  });

  it('reports the selected tab\'s component as the focused component', () => {
    const model = buildModel();
    model.doAction(Actions.selectTab('terminal-1'));
    expect(focusedComponent(model)).toBe('terminal');
    model.doAction(Actions.selectTab('editor-1'));
    expect(focusedComponent(model)).toBe('editor');
    // A dirty editor focus shows the dot.
    expect(statusBarDirtyFor(focusedComponent(model), true)).toBe(true);
  });

  it('clears the dot when focus moves editor → terminal', () => {
    const model = buildModel();
    model.doAction(Actions.selectTab('editor-1'));
    expect(statusBarDirtyFor(focusedComponent(model), true)).toBe(true);
    model.doAction(Actions.selectTab('terminal-1'));
    expect(focusedComponent(model)).toBe('terminal');
    // The stale dirty flag from the editor must not keep the dot on.
    expect(statusBarDirtyFor(focusedComponent(model), true)).toBe(false);
  });

  it('clears the dot when the dirty editor tab is closed', () => {
    const model = buildModel();
    model.doAction(Actions.selectTab('editor-1'));
    expect(statusBarDirtyFor(focusedComponent(model), true)).toBe(true);
    model.doAction(Actions.deleteTab('editor-1'));
    // The editor tabset is gone with its last tab; the stale `_activeTabSet`
    // no longer resolves to a live node, so there is no focused component.
    expect(focusedComponent(model)).not.toBe('editor');
    expect(statusBarDirtyFor(focusedComponent(model), true)).toBe(false);
  });

  it('hides the dot for a spreadsheet focus', () => {
    const model = buildModel();
    model.doAction(Actions.selectTab('spreadsheet-1'));
    expect(focusedComponent(model)).toBe('spreadsheet');
    expect(statusBarDirtyFor(focusedComponent(model), true)).toBe(false);
  });
});
describe('statusBarMetadataView', () => {
  it('shows the pid and foreground name when busy', () => {
    expect(statusBarMetadataView({ pid: 1234, busy: true, foregroundPid: 5678, foregroundName: 'cargo' }))
      .toEqual({ pid: 1234, state: 'cargo', busy: true });
  });

  it('shows idle when the foreground group is the shell', () => {
    expect(statusBarMetadataView({ pid: 1234, busy: false, foregroundPid: 1234, foregroundName: null }))
      .toEqual({ pid: 1234, state: 'idle', busy: false });
  });

  it('shows bare `busy` when the foreground name is unreadable', () => {
    expect(statusBarMetadataView({ pid: 1234, busy: true, foregroundPid: 5678, foregroundName: null }))
      .toEqual({ pid: 1234, state: 'busy', busy: true });
    expect(statusBarMetadataView({ pid: 1234, busy: true, foregroundPid: 5678, foregroundName: '' }))
      .toEqual({ pid: 1234, state: 'busy', busy: true });
  });

  it('is PID-only when busy is unknown (Windows)', () => {
    expect(statusBarMetadataView({ pid: 1234, busy: null, foregroundPid: null, foregroundName: null }))
      .toEqual({ pid: 1234, state: null, busy: null });
  });

  it('returns null without a usable pid', () => {
    expect(statusBarMetadataView(null)).toBeNull();
    expect(statusBarMetadataView({ pid: 0 })).toBeNull();
    expect(statusBarMetadataView({ pid: '1234' })).toBeNull();
    expect(statusBarMetadataView({})).toBeNull();
  });
});
