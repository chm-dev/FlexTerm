// #53: fresh-install defaults (pure, unit-tested).
//
// The no-saved-layout fallback in App.jsx builds its model from
// `buildDefaultLayoutJson` and seeds `editorStates` from
// `freshInstallEditorStates`. Existing saved layouts are never touched —
// this module is only consulted when there is no layout to load.
//
// Decisions (user, 2026-12-27, issue #53):
//   - Terminal and Editor side by side horizontally, 50% / 50% weights
//     (Terminal left, Editor right), same ids / tab names as before.
//   - The fresh-install editor tab is seeded with a short help/welcome
//     text (plaintext, not a JS snippet). The generic default for new
//     editor tabs is empty — see platform/editorDefaults.js.
//   - The seed terminal tab carries no `shellId` (backend picks the
//     platform default), but it does carry an explicit `saveHistory`
//     (#56) stamped from the global default at creation time.

// Short help/welcome text for the fresh-install editor tab only.
// Plain text; every shortcut below is a current default in
// platform/shortcuts.js (DEFAULT_SHORTCUTS) — defaultLayout.test.js
// asserts the labels stay in sync with that map.
export const FRESH_INSTALL_EDITOR_CONTENT = [
  'FlexTerm is a flexible terminal workspace: run terminals, editors, and',
  'spreadsheets side by side in a draggable layout.',
  '',
  'Shortcuts',
  '  Ctrl+T         Focus or hide the command bar',
  '  Ctrl+Shift+D   Split the terminal',
  '  Ctrl+Shift+P   Open the command palette',
  '  Ctrl+,         Open settings',
  '  Ctrl+W         Close the current tab',
  '  Ctrl+F         Search in the terminal',
  '',
  'Tips',
  '  Drag tabs or command-bar buttons to rearrange the layout.',
  '  Split a terminal and it starts in the previous terminal\'s folder.',
  '  Focus a terminal and click HST in the status bar to save its',
  '  scrollback between restarts.',
].join('\n');

// `editorStates` seed for the fresh-install editor tab. Plaintext so the
// help reads as documentation, not code. In-memory tabs never report
// dirty (EditorComponent gates dirty tracking on `filePath`), so the
// help tab opens clean and editing it afterwards behaves normally.
export const freshInstallEditorStates = () => ({
  'editor-1': { content: FRESH_INSTALL_EDITOR_CONTENT, language: 'plaintext' },
});

// Fresh JSON for the fresh-install fallback. Returns a new object on
// every call (callers mutate the JSON via Model.fromJson / saves).
// `globalOptions` is App.jsx's DEFAULT_GLOBAL_OPTIONS; `saveHistory`
// is the global `saveHistoryAuto` default stamped onto terminal-1
// (#56: explicit, so a later global change never flips this tab).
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
