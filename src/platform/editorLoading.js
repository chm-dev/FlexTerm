// Gate <Editor> mount on the initial file read: @monaco-editor/react
// applies a post-mount `value` change as an undoable edit, so mounting
// empty then filling it would put "empty → file" on the undo stack.

// File-backed tab without pre-read content must wait for its read.
// Evaluated once: a Save As rebind must not unmount a live editor.
export const needsInitialFileRead = ({ filePath, initialContent }) =>
  Boolean(filePath) && initialContent === undefined;

// Mount unless a file-backed tab is still waiting on its initial read
// (settled success or failure). `initialReadDone` starts true when no
// read is needed, keeping Save As rebinds mounted.
export const shouldMountEditor = ({ filePath, initialContent, initialReadDone }) => {
  if (!filePath) return true;
  if (initialContent !== undefined) return true;
  return initialReadDone;
};

// File-backed tabs register only after a read establishes a real
// baseline — earlier, Ctrl+S would write the empty buffer over the file.
export const shouldRegisterSaveHandler = ({ filePath, initialReadDone, baselineContent }) => {
  if (!filePath) return true;
  return initialReadDone && baselineContent !== null && baselineContent !== undefined;
};
