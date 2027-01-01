// Tauri WebViews can hang in the browser clipboard API. Read through the
// existing native IPC command and use Monaco's own paste handler for the edit.
export const EDITOR_PASTE_COMMAND = 'editor.action.clipboardPasteAction';

export async function pasteEditorFromClipboard(
  editor,
  readClipboard = () => globalThis.window?.electronAPI?.readClipboardText?.(),
) {
  if (!editor || typeof editor.trigger !== 'function') return false;
  let result;
  try {
    result = await readClipboard?.();
  } catch (error) {
    console.warn('Editor: native clipboard read failed:', error);
    return false;
  }
  if (!result?.success || typeof result.text !== 'string' || result.text.length === 0) {
    return false;
  }
  editor.trigger('keyboard', 'paste', { text: result.text });
  return true;
}

export function registerEditorPasteAction(monaco) {
  if (typeof globalThis.window === 'undefined' ||
      typeof globalThis.window.electronAPI?.readClipboardText !== 'function') {
    return undefined;
  }
  // Replace only Monaco's built-in Paste command handler. Omitting menu and
  // keybinding options keeps the existing context-menu item and shortcut.
  return monaco.editor.addEditorAction({
    id: EDITOR_PASTE_COMMAND,
    label: 'Paste',
    run: (editor) => pasteEditorFromClipboard(editor),
  });
}
