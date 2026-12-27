// #53: the generic default content for a new editor tab.
//
// Before #53 this was a JavaScript "hello" welcome snippet in
// EditorComponent.jsx. New editor tabs now open empty; the help/welcome
// text lives only in the fresh-install default tab
// (platform/defaultLayout.js `FRESH_INSTALL_EDITOR_CONTENT`).
// EditorComponent falls back to this constant when a tab has no
// `initialContent` and no `filePath`.
export const GENERIC_EDITOR_INITIAL_CONTENT = '';
