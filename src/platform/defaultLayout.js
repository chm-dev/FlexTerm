// Fresh-install defaults only; existing saved layouts are never touched.
// Shortcut labels here must stay in sync with DEFAULT_SHORTCUTS (tested).
export const FRESH_INSTALL_EDITOR_CONTENT = [
  'FlexTerm is a flexible terminal workspace: run terminals, editors, and',
  'spreadsheets side by side in a draggable layout.',
  '',
  'Shortcuts',
  '  Ctrl+T         Show or hide the launch panel',
  '  Ctrl+Shift+D   Split the terminal',
  '  Ctrl+Shift+P   Open the command palette',
  '  Ctrl+,         Open settings',
  '  Ctrl+W         Close the current tab',
  '  Ctrl+F         Search in the terminal',
  '',
  'Tips',
  '  Drag tabs or launch-panel cards to rearrange the layout.',
  '  Split a terminal and it starts in the previous terminal\'s folder.',
  '  Focus a terminal and click HST in the status bar to save its',
  '  scrollback between restarts.',
].join('\n');

// Plaintext so the help reads as documentation; in-memory tabs never
// report dirty, so the help tab opens clean.
export const freshInstallEditorStates = () => ({
  'editor-1': { content: FRESH_INSTALL_EDITOR_CONTENT, language: 'plaintext' },
});

// 'stored' / 'no-stored' / 'error'. On 'error' keep no model: falling
// back would let a later save overwrite the stored layout.
export const classifyLoadLayoutResult = (result) => {
  if (!result || typeof result !== 'object' || !result.success) return 'error';
  return result.layoutJson ? 'stored' : 'no-stored';
};

// Fresh object on every call (callers mutate it). `saveHistory` is
// stamped explicitly so a later global change never flips this tab.
export const buildDefaultLayoutJson = (globalOptions = {}, saveHistory = false) => ({
  global: { ...globalOptions },
  borders: [],
  layout: {
    type: 'row',
    weight: 100,
    children: [
      {
        type: 'tabset',
        weight: 50,
        children: [
          {
            type: 'tab',
            name: 'Terminal',
            component: 'terminal',
            id: 'terminal-1',
            config: { saveHistory: Boolean(saveHistory) },
          },
        ],
      },
      {
        type: 'tabset',
        weight: 50,
        children: [
          {
            type: 'tab',
            name: 'Editor',
            component: 'editor',
            id: 'editor-1',
          },
        ],
      },
    ],
  },
});
