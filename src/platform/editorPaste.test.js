import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  EDITOR_PASTE_COMMAND,
  pasteEditorFromClipboard,
  registerEditorPasteAction,
} from './editorPaste.js';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('editor native clipboard paste', () => {
  it('feeds native text through Monaco paste handler', async () => {
    const editor = { trigger: vi.fn() };
    const readClipboard = vi.fn(async () => ({ success: true, text: 'one\r\ntwo' }));

    await expect(pasteEditorFromClipboard(editor, readClipboard)).resolves.toBe(true);

    expect(readClipboard).toHaveBeenCalledTimes(1);
    expect(editor.trigger).toHaveBeenCalledWith('keyboard', 'paste', { text: 'one\r\ntwo' });
  });

  it.each([
    ['a failed envelope', async () => ({ success: false, error: 'empty' })],
    ['a rejected read', async () => { throw new Error('unavailable'); }],
    ['empty text', async () => ({ success: true, text: '' })],
  ])('does not edit when the clipboard read yields %s', async (_name, readClipboard) => {
    const editor = { trigger: vi.fn() };
    vi.spyOn(console, 'warn').mockImplementation(() => {});

    await expect(pasteEditorFromClipboard(editor, readClipboard)).resolves.toBe(false);
    expect(editor.trigger).not.toHaveBeenCalled();
  });

  it('reuses the built-in Paste command without adding a menu item or keybinding', async () => {
    const readClipboardText = vi.fn(async () => ({ success: true, text: 'from menu' }));
    vi.stubGlobal('window', { electronAPI: { readClipboardText } });
    const disposable = { dispose: vi.fn() };
    const addEditorAction = vi.fn(() => disposable);
    const monaco = { editor: { addEditorAction } };

    expect(registerEditorPasteAction(monaco)).toBe(disposable);
    const descriptor = addEditorAction.mock.calls[0][0];
    expect(descriptor.id).toBe(EDITOR_PASTE_COMMAND);
    expect(descriptor.contextMenuGroupId).toBeUndefined();
    expect(descriptor.keybindings).toBeUndefined();

    const editor = { trigger: vi.fn() };
    await descriptor.run(editor);
    expect(editor.trigger).toHaveBeenCalledWith('keyboard', 'paste', { text: 'from menu' });
  });

  it('leaves browser clipboard handling alone when native IPC is unavailable', () => {
    vi.stubGlobal('window', {});
    const addEditorAction = vi.fn();

    expect(registerEditorPasteAction({ editor: { addEditorAction } })).toBeUndefined();
    expect(addEditorAction).not.toHaveBeenCalled();
  });
});
