// #53: fresh-install defaults — 50/50 row layout, help-seeded editor
// tab, empty generic editor default. Pure module tests; App.jsx
// consumes these helpers only on the no-saved-layout fallback, so
// existing saved layouts are untouched by construction.

import { describe, it, expect } from 'vitest';
import { Model } from 'flexlayout-react';
import {
  FRESH_INSTALL_EDITOR_CONTENT,
  buildDefaultLayoutJson,
  freshInstallEditorStates,
} from './defaultLayout';
import { GENERIC_EDITOR_INITIAL_CONTENT } from './editorDefaults';
import { DEFAULT_SHORTCUTS, bindingToLabel } from './shortcuts';
import { editorStateForLayout } from './editorLayoutState';

describe('buildDefaultLayoutJson (#53)', () => {
  it('is a 50/50 horizontal row, Terminal left, Editor right', () => {
    const json = buildDefaultLayoutJson({ tabEnableClose: true });
    expect(json.layout.type).toBe('row');
    expect(json.layout.weight).toBe(100);
    expect(json.global).toEqual({ tabEnableClose: true });
    const [terminalSet, editorSet] = json.layout.children;
    expect(terminalSet.weight).toBe(50);
    expect(editorSet.weight).toBe(50);
    expect(terminalSet.children).toEqual([
      {
        type: 'tab',
        name: 'Terminal',
        component: 'terminal',
        id: 'terminal-1',
        config: { saveHistory: false },
      },
    ]);
    expect(editorSet.children).toEqual([
      { type: 'tab', name: 'Editor', component: 'editor', id: 'editor-1' },
    ]);
  });

  it('stamps terminal-1 saveHistory from the caller (global default)', () => {
    expect(buildDefaultLayoutJson({}, true).layout.children[0].children[0].config)
      .toEqual({ saveHistory: true });
    expect(buildDefaultLayoutJson({}, false).layout.children[0].children[0].config)
      .toEqual({ saveHistory: false });
  });

  it('returns a fresh object on every call', () => {
    const a = buildDefaultLayoutJson();
    const b = buildDefaultLayoutJson();
    expect(a).not.toBe(b);
    a.layout.children[0].weight = 99;
    expect(b.layout.children[0].weight).toBe(50);
  });

  it('builds a valid flexlayout Model with the expected tabs', () => {
    const model = Model.fromJson(buildDefaultLayoutJson());
    const tabs = [];
    model.visitNodes((node) => {
      if (node.getType() === 'tab') tabs.push([node.getId(), node.getComponent(), node.getName()]);
    });
    expect(tabs).toEqual([
      ['terminal-1', 'terminal', 'Terminal'],
      ['editor-1', 'editor', 'Editor'],
    ]);
  });
});

describe('fresh-install editor help (#53)', () => {
  it('seeds editor-1 with the help text as plaintext', () => {
    expect(freshInstallEditorStates()).toEqual({
      'editor-1': { content: FRESH_INSTALL_EDITOR_CONTENT, language: 'plaintext' },
    });
  });

  it('is a short plain-text help, not a JS snippet', () => {
    expect(FRESH_INSTALL_EDITOR_CONTENT).not.toContain('function hello');
    expect(FRESH_INSTALL_EDITOR_CONTENT).not.toContain('console.log');
    expect(FRESH_INSTALL_EDITOR_CONTENT).not.toContain('Hello, World');
    // One sentence about FlexTerm + shortcuts + tips, kept short.
    expect(FRESH_INSTALL_EDITOR_CONTENT).toContain('FlexTerm is a flexible terminal workspace');
    expect(FRESH_INSTALL_EDITOR_CONTENT.length).toBeLessThan(900);
    expect(FRESH_INSTALL_EDITOR_CONTENT.trim().split('\n').length).toBeLessThanOrEqual(20);
  });

  it('lists only real default shortcuts (labels from DEFAULT_SHORTCUTS)', () => {
    for (const id of ['toggleTopBar', 'splitTerminal', 'openCommandPalette', 'openSettings', 'closeTab', 'terminalSearch']) {
      expect(FRESH_INSTALL_EDITOR_CONTENT).toContain(bindingToLabel(DEFAULT_SHORTCUTS[id]));
    }
  });
});

describe('generic editor default (#53)', () => {
  it('new editor tabs open empty', () => {
    expect(GENERIC_EDITOR_INITIAL_CONTENT).toBe('');
  });

  it('help text is distinct from the generic default', () => {
    expect(FRESH_INSTALL_EDITOR_CONTENT).not.toBe(GENERIC_EDITOR_INITIAL_CONTENT);
    expect(FRESH_INSTALL_EDITOR_CONTENT.length).toBeGreaterThan(0);
  });

  it('help content round-trips through the layout persist/restore transforms', () => {
    // Once the help tab is persisted (buildLayoutJson via
    // editorConfigForLayout on the seeded state), a restore seeds it
    // back verbatim — editing it afterwards behaves normally.
    const states = freshInstallEditorStates();
    const saved = { editorContent: states['editor-1'].content, editorLanguage: 'plaintext' };
    expect(editorStateForLayout(saved)).toEqual(states['editor-1']);
  });
});
