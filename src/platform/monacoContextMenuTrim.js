// Trim Monaco's context-menu navigation group (Go to …, Peek). Commands
// and keybindings stay; only menu entries go. The TS service registers
// providers for .ts/.js, so precondition filtering no longer hides it.

// Compare MenuId by `.id` string to stay monaco-import-free.
export const EDITOR_CONTEXT_MENU_ID = 'EditorContext';
export const EDITOR_CONTEXT_PEEK_MENU_ID = 'EditorContextPeek';

// First-group command ids; the Peek entry has no command, matched by group.
export const TRIMMED_COMMAND_IDS = new Set([
  'editor.action.revealDefinition', // Go to Definition
  'editor.action.revealDeclaration', // Go to Declaration
  'editor.action.goToTypeDefinition', // Go to Type Definition
  'editor.action.goToImplementation', // Go to Implementations
  'editor.action.goToReferences', // Go to References
]);

// Peek submenu ids (belt-and-braces; dropping the entry suffices).
export const TRIMMED_PEEK_COMMAND_IDS = new Set([
  'editor.action.peekDefinition',
  'editor.action.peekDeclaration',
  'editor.action.peekTypeDefinition',
  'editor.action.peekImplementation',
  'editor.action.referenceSearch.trigger', // Peek References
]);

// True to drop the item.
export function isTrimmedContextMenuItem(menuId, item) {
  if (!item) return false;
  const menuKey = menuId && menuId.id;
  if (menuKey === EDITOR_CONTEXT_MENU_ID) {
    // By group catches the Peek entry (no command) and future items.
    if (item.group === 'navigation') return true;
    // Safety net if a future Monaco moves them out of 'navigation'.
    if (item.command && TRIMMED_COMMAND_IDS.has(item.command.id)) return true;
    return false;
  }
  if (menuKey === EDITOR_CONTEXT_PEEK_MENU_ID) {
    if (item.command && TRIMMED_PEEK_COMMAND_IDS.has(item.command.id)) return true;
    return false;
  }
  return false;
}
