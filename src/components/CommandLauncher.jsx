import React from 'react';
import BrandGlyph from './BrandGlyph.jsx';

// POV: the rich command capsule floats over the workspace on demand. At rest
// it collapses to this small centred pill, so the workspace runs full-bleed to
// the top edge and the tab bars below are never permanently covered. Clicking
// it (or Ctrl+T) opens the capsule with keyboard focus.
const CommandLauncher = ({ onOpen }) => (
  <div className="command-launcher-layer">
    <button
      type="button"
      className="command-launcher"
      onClick={onOpen}
      title="Open the command bar (Ctrl+T)"
      aria-label="Open the command bar"
      aria-haspopup="dialog"
    >
      <span className="command-launcher__brand" aria-hidden="true">
        <BrandGlyph size={20} />
      </span>
      <span className="command-launcher__label">Command</span>
      <span className="command-launcher__keys" aria-hidden="true">
        <kbd>Ctrl</kbd>
        <kbd>T</kbd>
      </span>
    </button>
  </div>
);

export default CommandLauncher;
