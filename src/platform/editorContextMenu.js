// Monaco context-menu state (no monaco import, so unit-testable).
// Registry is keyed by editor instance: `addEditorAction` registers one
// global command per id, but Save/Save As must act on the opened editor.
// "this tab is bound to a file" — precondition for "Open File location".
export const FILE_BACKED_CONTEXT_KEY = 'flexclaudeFileBacked';

// `flexclaude.` prefix: no collision with Monaco built-ins.
export const EDITOR_CONTEXT_COMMANDS = {
  open: 'flexclaude.editor.open',
  save: 'flexclaude.editor.save',
  saveAs: 'flexclaude.editor.saveAs',
  revealFile: 'flexclaude.editor.revealFile',
  toggleMinimap: 'flexclaude.editor.toggleMinimap',
};

// Monaco sorts groups lexically: '0_file' precedes all built-ins;
// 'z_commands' order 0 puts Minimap before Command Palette (order 1).
export const FILE_ACTIONS_GROUP = '0_file';
export const MINIMAP_GROUP = 'z_commands';

const editorContexts = new Map();

let globalActions = {};

// Re-registered when the bound file changes, so callbacks stay fresh.
export function registerEditorContext(editor, entry) {
  editorContexts.set(editor, entry);
}

export function unregisterEditorContext(editor) {
  editorContexts.delete(editor);
}

export function getEditorContext(editor) {
  return editorContexts.get(editor);
}

// Merged, not replaced, so the two halves can be set independently.
export function setEditorContextMenuGlobalActions(actions) {
  globalActions = { ...globalActions, ...actions };
}

export function getEditorContextMenuGlobalActions() {
  return globalActions;
}
