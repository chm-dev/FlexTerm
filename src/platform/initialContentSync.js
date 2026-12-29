// File-backed content lives in the file, not in `editorStates`: syncing
// parent content into a live buffer (or fabricating `content: ''` on a
// language change) would wipe the buffer and dirty baseline.

// File-backed tabs never sync (mount/pre-read own the buffer); in-memory
// tabs sync when `initialContent` is defined and differs.
export const shouldSyncInitialContent = ({ filePath, initialContent, currentContent }) => {
  if (filePath) return false;
  if (initialContent === undefined) return false;
  return initialContent !== currentContent;
};

// Preserve existing `content`; create language-only entries, never
// fabricate `content: ''`.
export const mergeLanguageState = (existingState, language) => ({
  ...(existingState || {}),
  language,
});
