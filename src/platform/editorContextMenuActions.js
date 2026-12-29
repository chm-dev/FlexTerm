// Side-effect import (EditorComponent, before any editor is created):
// `addEditorAction` registers a command + EditorContext menu item.
// MenuRegistry deep import is only for the HMR double-registration guard.
import * as monaco from 'monaco-editor';
import { MenuRegistry, MenuId } from 'monaco-editor/platform/actions/common/actions.js';
import {
  FILE_BACKED_CONTEXT_KEY,
  EDITOR_CONTEXT_COMMANDS,
  FILE_ACTIONS_GROUP,
  MINIMAP_GROUP,
  getEditorContext,
  getEditorContextMenuGlobalActions,
} from './editorContextMenu.js';

// Skip if already registered (dev HMR re-evaluation).
const alreadyRegistered = MenuRegistry.getMenuItems(MenuId.EditorContext)
  .some((item) => item.command && item.command.id === EDITOR_CONTEXT_COMMANDS.open);

if (!alreadyRegistered) {
  // Bare context key = `ContextKeyExpr.has(...)` on the focused editor.
  monaco.editor.addEditorAction({
    id: EDITOR_CONTEXT_COMMANDS.revealFile,
    label: 'Open File location',
    precondition: FILE_BACKED_CONTEXT_KEY,
    contextMenuGroupId: FILE_ACTIONS_GROUP,
    contextMenuOrder: 1,
    run: (editor) => {
      getEditorContext(editor)?.reveal?.();
    },
  });

  // "Open" — global (App.jsx).
  monaco.editor.addEditorAction({
    id: EDITOR_CONTEXT_COMMANDS.open,
    label: 'Open',
    contextMenuGroupId: FILE_ACTIONS_GROUP,
    contextMenuOrder: 2,
    run: () => {
      getEditorContextMenuGlobalActions().openFile?.();
    },
  });

  // "Save" — per tab; in-memory falls into Save As (as in fab/Ctrl+S).
  monaco.editor.addEditorAction({
    id: EDITOR_CONTEXT_COMMANDS.save,
    label: 'Save',
    contextMenuGroupId: FILE_ACTIONS_GROUP,
    contextMenuOrder: 3,
    run: (editor) => {
      getEditorContext(editor)?.save?.();
    },
  });

  // "Save As" — per tab (native save dialog + rebind, App.jsx).
  monaco.editor.addEditorAction({
    id: EDITOR_CONTEXT_COMMANDS.saveAs,
    label: 'Save As',
    contextMenuGroupId: FILE_ACTIONS_GROUP,
    contextMenuOrder: 4,
    run: (editor) => {
      getEditorContext(editor)?.saveAs?.();
    },
  });

  // "Minimap" — global toggle, before Command Palette (same group, order 0).
  monaco.editor.addEditorAction({
    id: EDITOR_CONTEXT_COMMANDS.toggleMinimap,
    label: 'Minimap',
    contextMenuGroupId: MINIMAP_GROUP,
    contextMenuOrder: 0,
    run: () => {
      getEditorContextMenuGlobalActions().toggleMinimap?.();
    },
  });
}
