import React, { useEffect, useRef } from 'react';
import { useModalFocus } from '../hooks/useModalFocus';
import { dirtyCloseChoices } from '../platform/dirtyBuffer';

// Save / Discard / Cancel for a dirty editor close. The native `confirm`
// dialog is boolean only, so this prompt is renderer-side; `onChoice`
// resolves with 'save' | 'discard' | 'cancel' (Esc and overlay click
// count as Cancel — the fail-safe choice).
export default function DirtyCloseModal({ name, prompt, onChoice }) {
  const modalRef = useRef(null);
  const cancelRef = useRef(null);
  // Focus Cancel first: the destructive choices must not be one Enter away.
  useModalFocus(true, modalRef, { initialFocusRef: cancelRef });

  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === 'Escape') onChoice('cancel');
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onChoice]);

  const body =
    prompt === 'both'
      ? `"${name}" has unsaved changes, and the file was also changed on disk ` +
        `after this tab was opened. Saving overwrites the newer file on disk; ` +
        `discarding loses your unsaved changes.`
      : `"${name}" has unsaved changes. Discarding loses them permanently; ` +
        `the file on disk is not modified.`;
  const choices = dirtyCloseChoices(prompt);

  return (
    <div
      className="dirty-close-overlay"
      onClick={(e) => {
        if (e.target === e.currentTarget) onChoice('cancel');
      }}
    >
      <div
        className="dirty-close-modal"
        ref={modalRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="dirty-close-title"
        aria-describedby="dirty-close-body"
      >
        <h2 id="dirty-close-title">Unsaved changes</h2>
        <p id="dirty-close-body">{body}</p>
        <div className="dirty-close-actions">
          {choices.includes('save') && (
            <button type="button" onClick={() => onChoice('save')}>
              Save
            </button>
          )}
          <button type="button" onClick={() => onChoice('discard')}>
            Discard
          </button>
          <button type="button" ref={cancelRef} onClick={() => onChoice('cancel')}>
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
