// File-backed tabs persist language only, never content: seeding content
// back would skip the mount read and clobber the live buffer. In-memory
// tabs persist both content and language.

import { languageForFileName } from './editorLanguage';

// Chosen language, else extension-derived, else plaintext.
export const effectiveFileLanguage = (filePath, editorState) =>
  editorState?.language || languageForFileName(filePath) || 'plaintext';

// Persist side: file-backed keeps `filePath` + effective language and
// strips any stale `editorContent`; in-memory persists content + language.
// Returns `undefined` with no state entry, leaving the config untouched.
export const editorConfigForLayout = (config, editorState) => {
  const base = { ...(config || {}) };
  if (base.filePath) {
    base.editorLanguage = effectiveFileLanguage(base.filePath, editorState);
    delete base.editorContent;
    return base;
  }
  if (editorState) {
    base.editorContent = editorState.content;
    base.editorLanguage = editorState.language;
    return base;
  }
  return undefined;
};

// Restore side: file-backed seeds language only (the mount read owns the
// buffer); in-memory seeds `{content, language}`.
export const editorStateForLayout = (config) => {
  if (!config) return undefined;
  if (config.filePath) {
    return {
      language: config.editorLanguage || languageForFileName(config.filePath) || 'plaintext',
    };
  }
  if (config.editorContent !== undefined || config.editorLanguage !== undefined) {
    return {
      content: config.editorContent || '',
      language: config.editorLanguage || 'javascript',
    };
  }
  return undefined;
};
