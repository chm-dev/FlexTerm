// Bug 12 (BACKLOG, 2026-12-24): the status-bar dirty dot (●) stayed on
// forever once any editor had unsaved changes, no matter which component held
// focus. Root cause: the 500 ms refresh in StatusBar.jsx computed `isDirty`
// only in its editor branch — the terminal branch set kind/path/activeRef but
// never cleared `isDirty`, so a dirty editor's dot persisted after focus moved
// to a terminal (and the "other component" branch was the only one resetting
// it).
//
// The rule the status bar must enforce: the dot reflects the FOCUSED component
// only — an editor tab with unsaved changes shows it; a terminal, a
// spreadsheet, or no focus at all never does. This module is the pure decision
// half (node-only vitest, no DOM); StatusBar.jsx computes the dirty flag for
// EVERY branch through it, so no branch can leave a stale dot behind.

/**
 * Whether the status bar should show the dirty dot (●) for the currently
 * focused component.
 *
 * @param {string|null|undefined} component the focused node's component kind
 *   (`node.getComponent()` — 'editor' | 'terminal' | 'spreadsheet' | …;
 *   null/undefined when there is no selected node).
 * @param {*|boolean} isDirty whether that editor tab has unsaved changes
 *   (App.jsx `isEditorDirty(id)`; only meaningful for 'editor').
 * @returns {boolean} true only when the focused component is an editor with
 *   unsaved changes. Every other focus — terminal, spreadsheet, none — is
 *   false, regardless of `isDirty` (bug 12: a stale dirty flag from a
 *   previously focused editor must never keep the dot on).
 */
export function statusBarDirtyFor(component, isDirty) {
  return component === 'editor' ? Boolean(isDirty) : false;
}

/**
 * Whether a FlexLayout model change is focus-only — the active tabset
 * moved (alt+arrow cycle, or a mousedown inside a component), with no
 * structural or serialisable change. `handleModelChange` must NOT save
 * the layout or bump `layoutRevision` for these (the active tabset is
 * not part of `Model.toJson()`), but the status bar still needs to
 * refresh immediately: since #55 removed its poll, `layoutRevision`
 * alone leaves kind/path/dirty-dot (and the cwd subscription's
 * `activeRef` gate) stale until the next structural change. App.jsx
 * therefore bumps a separate `focusRevision` for these actions and
 * passes it to StatusBar.
 *
 * @param {*} action the FlexLayout action passed to `onModelChange`.
 * @param {string} setActiveTabsetType `Actions.SET_ACTIVE_TABSET`.
 * @returns {boolean} true only for the active-tabset change.
 */
export function isFocusOnlyModelChange(action, setActiveTabsetType) {
  return action?.type === setActiveTabsetType;
}