import { useEffect, useMemo, useRef, useState } from 'react';
import { useSettings } from '../hooks/useSettings';
import { useModalFocus } from '../hooks/useModalFocus';
import { bindingToLabel, TOPBAR_CHORDS } from '../platform/shortcuts';
import {
  Command,
  CornerDownLeft,
  FileCode2,
  FolderOpen,
  LogOut,
  PanelTop,
  Search,
  Settings,
  SplitSquareHorizontal,
  SquareTerminal,
  Table2,
  X,
} from 'lucide-react';

const GROUP_ORDER = ['Tabs', 'Actions', 'Workspace'];

// Per-command presentation metadata (generic fallback for unknown ids).
const COMMAND_META = {
  'new-terminal': {
    group: 'Actions',
    icon: SquareTerminal,
    description: 'Open a new shell in the active pane.',
    chordAction: 'newTerminal',
  },
  'new-editor': {
    group: 'Actions',
    icon: FileCode2,
    description: 'Create an empty editor tab.',
    chordAction: 'newEditor',
  },
  'new-spreadsheet': {
    group: 'Actions',
    icon: Table2,
    description: 'Add a blank spreadsheet tab.',
    chordAction: 'newSpreadsheet',
  },
  'split-terminal': {
    group: 'Actions',
    icon: SplitSquareHorizontal,
    description: 'Split the active pane and inherit its working directory.',
    chordAction: 'splitTerminal',
  },
  'close-tab': {
    group: 'Actions',
    icon: X,
    description: 'Close the focused tab.',
    shortcutId: 'closeTab',
  },
  'open-file': {
    group: 'Actions',
    icon: FolderOpen,
    description: 'Open a file in a new editor tab.',
    shortcut: ['Ctrl', 'O'],
  },
  'open-settings': {
    group: 'Workspace',
    icon: Settings,
    description: 'Preferences for terminal, shells, layouts and keys.',
    shortcutId: 'openSettings',
  },
  'toggle-top-bar': {
    group: 'Workspace',
    icon: PanelTop,
    description: 'Show or hide the launch panel for adding panels and shells.',
    shortcutId: 'toggleTopBar',
  },
  quit: {
    group: 'Workspace',
    icon: LogOut,
    description: 'Close the window and end this session.',
    shortcut: [],
  },
};

// Chords are fixed; rebindable actions read live `settings.shortcuts`.
const metaFor = (command, shortcuts = {}) => {
  const base = COMMAND_META[command.id];
  if (base) {
    const keys = base.chordAction
      ? [Object.entries(TOPBAR_CHORDS).find(([, action]) => action === base.chordAction)?.[0].toUpperCase() ?? '']
      : base.shortcutId
        ? bindingToLabel(shortcuts[base.shortcutId] ?? '').split('+').filter(Boolean)
        : (base.shortcut ?? []);
    return { ...base, keys, chord: Boolean(base.chordAction) };
  }
  // Shell name is the label after the middle dot.
  if (command.id.startsWith('new-terminal-')) {
    const shellName = command.label.split('·').slice(1).join('·').trim() || 'shell';
    return {
      group: 'Actions',
      icon: SquareTerminal,
      description: `Open a new ${shellName} terminal in the active pane.`,
      keys: [],
      chord: false,
    };
  }
  if (command.id.startsWith('jump-')) {
    return {
      group: 'Tabs',
      icon: PanelTop,
      description: 'Focus this tab in the workspace.',
      keys: [],
      chord: false,
    };
  }
  return {
    group: 'Actions',
    icon: Command,
    description: 'Run this action.',
    keys: [],
    chord: false,
  };
};

// Two-pane palette: keyboard-filtered list + preview of the selection.
const CommandPalette = ({ open, onClose, commands }) => {
  const { settings } = useSettings();
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef(null);
  const listRef = useRef(null);
  const paletteRef = useRef(null);
  useModalFocus(open, paletteRef, { initialFocusRef: inputRef });

  // `ordered` drives keyboard indices; rendering uses the same order.
  const { ordered, groups } = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = q
      ? commands.filter((command) => command.label.toLowerCase().includes(q))
      : commands;
    const ordered = [];
    const groups = GROUP_ORDER.map((group) => {
      const items = filtered.filter((command) => metaFor(command, settings.shortcuts).group === group);
      items.forEach((command) => ordered.push(command));
      return { group, items };
    }).filter((group) => group.items.length > 0);
    return { ordered, groups };
  }, [commands, query, settings.shortcuts]);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setActiveIndex(0);
  }, [open]);

  useEffect(() => {
    setActiveIndex((index) => Math.min(index, Math.max(ordered.length - 1, 0)));
  }, [ordered.length]);

  useEffect(() => {
    listRef.current
      ?.querySelector(`[data-index="${activeIndex}"]`)
      ?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, ordered.length]);

  if (!open) return null;

  const run = (command) => {
    onClose();
    command.run();
  };

  const handleKeyDown = (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onClose();
    } else if (event.key === 'ArrowDown' || (event.key === 'Tab' && !event.shiftKey)) {
      event.preventDefault();
      event.stopPropagation();
      setActiveIndex((index) =>
        ordered.length === 0 ? 0 : (index + 1) % ordered.length
      );
    } else if (event.key === 'ArrowUp' || (event.key === 'Tab' && event.shiftKey)) {
      event.preventDefault();
      event.stopPropagation();
      setActiveIndex((index) =>
        ordered.length === 0 ? 0 : (index - 1 + ordered.length) % ordered.length
      );
    } else if (event.key === 'Enter') {
      event.preventDefault();
      event.stopPropagation();
      const command = ordered[activeIndex];
      if (command) run(command);
    }
  };

  const activeCommand = ordered[activeIndex] ?? null;
  const activeMeta = activeCommand ? metaFor(activeCommand, settings.shortcuts) : null;
  const ActiveIcon = activeMeta?.icon ?? Command;
  let renderIndex = -1;

  return (
    <div
      className="command-palette-overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={paletteRef}
        className="command-palette"
        onKeyDown={handleKeyDown}
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
      >
        <div className="command-palette__search">
          <Search size={16} strokeWidth={1.8} aria-hidden="true" />
          <input
            ref={inputRef}
            className="command-palette-input"
            type="text"
            placeholder="Search commands and tabs…"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            spellCheck={false}
            autoComplete="off"
            aria-label="Command palette"
            aria-activedescendant={
              ordered.length > 0 && activeCommand ? `command-option-${activeCommand.id}` : undefined
            }
            aria-controls="command-palette-list"
          />
          <button
            type="button"
            className="command-palette__esc"
            onClick={onClose}
            aria-label="Close command palette"
          >
            <span>esc</span>
            <X size={12} strokeWidth={2} aria-hidden="true" />
          </button>
        </div>

        <div className="command-palette__body">
          <div
            id="command-palette-list"
            className="command-palette-list"
            ref={listRef}
            role="listbox"
            aria-label="Commands"
          >
            {groups.length === 0 && (
              <div className="command-palette-empty">
                <span className="command-palette-empty__mark">
                  <Search size={17} strokeWidth={1.6} aria-hidden="true" />
                </span>
                <span className="command-palette-empty__title">No matching commands</span>
                <span className="command-palette-empty__detail">
                  Try a tab name, “terminal”, “settings”, or “split”.
                </span>
              </div>
            )}
            {groups.map(({ group, items }) => (
              <div className="command-group" key={group}>
                <div className="command-group__label">{group}</div>
                {items.map((command) => {
                  renderIndex += 1;
                  const index = renderIndex;
                  const meta = metaFor(command, settings.shortcuts);
                  const Icon = meta.icon;
                  const isActive = index === activeIndex;
                  return (
                    <button
                      key={command.id}
                      id={`command-option-${command.id}`}
                      type="button"
                      data-index={index}
                      role="option"
                      aria-selected={isActive}
                      aria-posinset={index + 1}
                      aria-setsize={ordered.length}
                      className={`command-palette-item${isActive ? ' is-active' : ''}`}
                      onMouseEnter={() => setActiveIndex(index)}
                      onClick={() => run(command)}
                    >
                      <span className="command-palette-item__icon" aria-hidden="true">
                        <Icon size={15} strokeWidth={1.8} />
                      </span>
                      <span className="command-palette-item__label">{command.label}</span>
                      {meta.keys.length > 0 && (
                        <span className="command-palette-item__keys" aria-hidden="true">
                          {meta.keys.map((key) => (
                            <kbd key={key}>{key}</kbd>
                          ))}
                        </span>
                      )}
                      <span className="command-palette-item__enter" aria-hidden="true">
                        ↵
                      </span>
                    </button>
                  );
                })}
              </div>
            ))}
          </div>

          <aside className="command-palette__preview" aria-live="polite">
            {activeCommand ? (
              <>
                <div className="command-preview__topline">
                  <span className="command-preview__tile">
                    <ActiveIcon size={20} strokeWidth={1.7} aria-hidden="true" />
                  </span>
                  <span className="command-preview__eyebrow">{activeMeta.group}</span>
                </div>
                <h3 className="command-preview__title">{activeCommand.label}</h3>
                <p className="command-preview__detail">{activeMeta.description}</p>

                <div className="command-preview__divider" />
                <div className="command-preview__line">
                  <span className="command-preview__key">
                    {activeMeta.chord ? 'Chord' : 'Shortcut'}
                  </span>
                  <span className="command-preview__value">
                    {activeMeta.keys.length > 0 ? (
                      activeMeta.keys.map((key) => <kbd key={key}>{key}</kbd>)
                    ) : (
                      <span className="command-preview__muted">Not assigned</span>
                    )}
                  </span>
                </div>
                <div className="command-preview__line">
                  <span className="command-preview__key">Context</span>
                  <span className="command-preview__value command-preview__muted">
                    {activeMeta.chord
                      ? 'Launch panel focused'
                      : activeMeta.group === 'Tabs'
                        ? 'Current workspace'
                        : 'Anywhere'}
                  </span>
                </div>

                <div className="command-preview__run">
                  <CornerDownLeft size={13} strokeWidth={1.9} aria-hidden="true" />
                  <span>Run command</span>
                  <kbd>↵</kbd>
                </div>
              </>
            ) : (
              <div className="command-preview__empty">
                <span className="command-preview__tile">
                  <Search size={18} strokeWidth={1.7} aria-hidden="true" />
                </span>
                <p>Select a result to preview it.</p>
              </div>
            )}
          </aside>
        </div>

        <div className="command-palette__footer">
          <span className="command-palette__hints">
            <span><kbd>↑</kbd><kbd>↓</kbd> navigate</span>
            <span><kbd>↵</kbd> run</span>
            <span><kbd>esc</kbd> close</span>
          </span>
          <span className="command-palette__count">
            {ordered.length} {ordered.length === 1 ? 'result' : 'results'}
          </span>
        </div>
      </div>
    </div>
  );
};

export default CommandPalette;
