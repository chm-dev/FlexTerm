// Dirty = exact buffer-vs-baseline comparison (not an "edited once" latch),
// so undoing back to the original clears it. A null baseline never flags.

// True when the buffer differs from the load/save baseline.
export const isBufferDirty = (baselineContent, currentContent) => {
  if (baselineContent === null || baselineContent === undefined) {
    return false;
  }
  return currentContent !== baselineContent;
};

// Seed the baseline only for file-backed tabs with pre-read content.
// In-memory tabs auto-persist, so seeding would flag every later edit.
export const initialDirtyBaseline = (filePath, initialContent) =>
  filePath && initialContent !== undefined ? initialContent : null;

// Close prompt for the two independent flags: 'none' | 'dirty' |
// 'external' (file changed on disk) | 'both' (unsaved leads the message).
export const resolveEditorClosePrompt = (dirty, extModified) => {
  if (dirty && extModified) return 'both';
  if (dirty) return 'dirty';
  if (extModified) return 'external';
  return 'none';
};

// Dirty ids only, so cleared tabs are never prompted for.
export const dirtyEditorIds = (dirtyById) =>
  Object.keys(dirtyById || {}).filter((id) => dirtyById[id]);

// Choices for the dirty-close prompt. 'external' (stale view, no unsaved
// changes) offers no Save: writing would clobber the newer file on disk.
export const dirtyCloseChoices = (prompt) =>
  prompt === 'dirty' || prompt === 'both' ? ['save', 'discard', 'cancel'] : ['discard', 'cancel'];

// Resolve a prompt choice to a close decision. Save closes only on a
// successful write; every other path fails safe (keep the tab open).
export const dirtyCloseAction = (prompt, choice, saveSucceeded) => {
  if (choice === 'discard') return 'close';
  if (choice === 'save' && saveSucceeded && (prompt === 'dirty' || prompt === 'both')) return 'close';
  return 'keep';
};
