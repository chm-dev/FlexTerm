import React, { useEffect } from 'react';
import { FileCode2, Settings, SquareTerminal, Table2, X } from 'lucide-react';
import BrandGlyph from './BrandGlyph.jsx';

// The top bar is the launch panel for the workspace — not a command bar.
//
// It is a transient overlay shown by Ctrl+T, which also focuses it so the
// single-key chords (T/E/S/D/P/O) are live. Cards and shell chips keep the
// original click-to-add / drag-to-place contract with App. The command
// palette has its own shortcut and the panel deliberately does not duplicate
// it; the gear opens Settings, as the original top bar's gear did.
const COMPONENT_TYPES = [
  { type: 'terminal', name: 'Terminal', description: 'Shell session', icon: SquareTerminal, key: 'T' },
  { type: 'editor', name: 'Editor', description: 'Code & text', icon: FileCode2, key: 'E' },
  { type: 'spreadsheet', name: 'Spreadsheet', description: 'Tables & data', icon: Table2, key: 'S' },
];

const TopBar = ({
  shells = [],
  onComponentMouseDown,
  onAddComponent,
  onShellMouseDown,
  onAddShell,
  onOpenSettings,
  onClose,
  onDismiss,
  containerRef,
}) => {
  // Ctrl+T shows and focuses the panel (App owns visibility). Focusing the
  // root establishes the chord context that App's key handler reads.
  useEffect(() => {
    containerRef?.current?.focus();
  }, [containerRef]);

  // A press anywhere outside the panel dismisses the launcher. A drag that
  // starts on a card or shell chip begins inside the panel, so it is never
  // dismissed here; App clears the launcher when a drag lands.
  useEffect(() => {
    const onPointerDown = (event) => {
      if (!containerRef?.current?.contains(event.target)) onDismiss?.();
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [containerRef, onDismiss]);

  const activateWithKeyboard = (event, action) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    event.preventDefault();
    event.stopPropagation();
    action?.();
  };

  return (
    <div
      className="top-bar"
      ref={containerRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="false"
      aria-label="Launch panel"
      // Clicking dead space in the panel must not blur the root: the chord
      // context in App keys off focus staying inside the launcher.
      onMouseDown={(event) => {
        if (!event.target.closest?.('button, input, select, a')) event.preventDefault();
      }}
      onBlur={(event) => {
        const next = event.relatedTarget;
        if (!next || !event.currentTarget.contains(next)) onDismiss?.();
      }}
    >
      <div className="top-bar__panel">
        <div className="top-bar__head">
          <div className="top-bar__identity">
            <span className="brand-mark-wrap">
              <BrandGlyph size={24} />
              <span className="brand-live-dot" aria-hidden="true" />
            </span>
            <span className="top-bar__name">FlexTerm</span>
          </div>

          <button
            type="button"
            className="top-bar__close"
            onClick={onClose}
            title="Close (Esc)"
            aria-label="Close launch panel"
          >
            <X size={15} strokeWidth={1.9} aria-hidden="true" />
          </button>
        </div>

        <div className="top-bar__grid">
          {COMPONENT_TYPES.map((component) => {
            const Icon = component.icon;
            return (
              <button
                key={component.type}
                type="button"
                className={`top-bar__card top-bar__card--${component.type}`}
                onMouseDown={(event) => onComponentMouseDown?.(component.type, event)}
                onKeyDown={(event) => {
                  activateWithKeyboard(event, () => onAddComponent?.(component.type));
                }}
                title={`${component.description} — click to add, or drag to place`}
                aria-label={`Add ${component.name}: ${component.description}. Click to add, or drag to place.`}
              >
                <span className="top-bar__card-glyph" aria-hidden="true">
                  <Icon size={16} strokeWidth={1.8} />
                </span>
                <span className="top-bar__card-name">{component.name}</span>
                <kbd className="top-bar__card-key" aria-hidden="true">{component.key}</kbd>
              </button>
            );
          })}
        </div>

        <div className="top-bar__rail">
          <div className="top-bar__shells">
            <span className="top-bar__label">Shells</span>
            {shells.length === 0 && (
              <span className="top-bar__shell-empty">No shells detected</span>
            )}
            {shells.map((shell) => (
              <button
                key={shell.id}
                type="button"
                className="top-bar__shell-chip"
                onMouseDown={(event) => onShellMouseDown?.(shell, event)}
                onKeyDown={(event) => {
                  activateWithKeyboard(event, () => onAddShell?.(shell));
                }}
                title={`${shell.name} — click to open, or drag to split`}
              >
                <SquareTerminal size={13} strokeWidth={1.8} aria-hidden="true" />
                <span>{shell.name}</span>
              </button>
            ))}
          </div>

          <button
            type="button"
            className="top-bar__icon-button"
            onClick={onOpenSettings}
            title="Settings (Ctrl+,)"
            aria-label="Open settings"
          >
            <Settings size={15} strokeWidth={1.8} aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  );
};

export default TopBar;
