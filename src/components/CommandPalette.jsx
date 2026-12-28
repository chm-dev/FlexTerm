import { useEffect, useMemo, useRef, useState } from 'react';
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

// Per-command copy + icon. The palette itself stays a thin consumer of the
// `commands` prop; this metadata is the POV's presentation layer (and covers
// every command App currently supplies, with a generic fallback).
const COMMAND_META = {
  'new-terminal': {
    group: 'Actions',
    icon: SquareTerminal,
    description: 'Open a new shell in the active pane.',
    shortcut: ['T'],
    chord: true,
  },
  'new-editor': {
    group: 'Actions',
    icon: FileCode2,
    description: 'Create an empty editor tab.',
    shortcut: ['E'],
    chord: true,
  },
  'new-spreadsheet': {
    group: 'Actions',
    icon: Table2,
    description: 'Add a blank spreadsheet tab.',
    shortcut: ['S'],
    chord: true,
  },
  'split-terminal': {
    group: 'Actions',
    icon: SplitSquareHorizontal,
    description: 'Split the active pane and inherit its working directory.',
    shortcut: ['D'],
    chord: true,
  },
  'close-tab': {
    group: 'Actions',
    icon: X,
    description: 'Close the focused tab.',
    shortcut: ['Ctrl', 'W'],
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
    shortcut: ['Ctrl', ','],
  },
  'toggle-top-bar': {
    group: 'Workspace',
    icon: PanelTop,
    description: 'Show or hide the launch panel for adding panels and shells.',
    shortcut: ['Ctrl', 'T'],
  },
  quit: {
    group: 'Workspace',
    icon: LogOut,
    description: 'Close the window and end this session.',
    shortcut: [],
  },
};

const metaFor = (command) => {
  if (COMMAND_META[command.id]) return COMMAND_META[command.id];
  // Shell-specific creation commands are generated from the available shell
  // list. The label after the middle dot is the shell profile name.
  if (command.id.startsWith('new-terminal-')) {
    const shellName = command.label.split('·').slice(1).join('·').trim() || 'shell';
    return {
      group: 'Actions',
      icon: SquareTerminal,
      description: `Open a new ${shellName} terminal in the active pane.`,
      shortcut: [],
      chord: false,
    };
  }
  if (command.id.startsWith('jump-')) {
    return {
      group: 'Tabs',
      icon: PanelTop,
      description: 'Focus this tab in the workspace.',
      shortcut: [],
      chord: false,
    };
  }
  return {
    group: 'Actions',
    icon: Command,
    description: 'Run this action.',
    shortcut: [],
    chord: false,
  };
};

/**
 * F8 / POV redesign: the command palette is a two-pane surface. The left side
 * is still a keyboard-filtered list; the right side previews the selected
 * command and its default keybinding. Behaviour is unchanged (typing filters,
 * arrows navigate, Enter runs, Escape closes), but the presentation now
 * matches the rest of the workspace chrome.
 */
const CommandPalette = ({ open, onClose, commands }) => {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef(null);
  const listRef = useRef(null);

  // Filter, then group. The flat `ordered` array drives keyboard navigation
  // and indices; rendering uses the same order so groups stay contiguous.
  const { ordered, groups } = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = q
      ? commands.filter((command) => command.label.toLowerCase().includes(q))
      : commands;
    const ordered = [];
    const groups = GROUP_ORDER.map((group) => {
      const items = filtered.filter((command) => metaFor(command).group === group);
      items.forEach((command) => ordered.push(command));
      return { group, items };
    }).filter((group) => group.items.length > 0);
    return { ordered, groups };
  }, [commands, query]);

  // Fresh query on every open; focus the input once it's mounted.
  useEffect(() => {
    if (!open) return;
    setQuery('');
    setActiveIndex(0);
    requestAnimationFrame(() => inputRef.current?.focus());
  }, [open]);

  // Keep the highlight valid as the list shrinks.
  useEffect(() => {
    setActiveIndex((index) => Math.min(index, Math.max(ordered.length - 1, 0)));
  }, [ordered.length]);

  // Scroll the highlighted row into view (arrow-key navigation).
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
  const activeMeta = activeCommand ? metaFor(activeCommand) : null;
  const ActiveIcon = activeMeta?.icon ?? Command;
  let renderIndex = -1;

  return (
    <div
      className="command-palette-overlay"
      onMouseDown={(e) => {
        // Click outside the modal closes it (input clicks must not).
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="command-palette" onKeyDown={handleKeyDown} role="dialog" aria-label="Command palette">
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
          <div className="command-palette-list" ref={listRef} role="listbox" aria-label="Commands">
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
                  const meta = metaFor(command);
                  const Icon = meta.icon;
                  const isActive = index === activeIndex;
                  return (
                    <button
                      key={command.id}
                      type="button"
                      data-index={index}
                      role="option"
                      aria-selected={isActive}
                      className={`command-palette-item${isActive ? ' is-active' : ''}`}
                      onMouseEnter={() => setActiveIndex(index)}
                      onClick={() => run(command)}
                    >
                      <span className="command-palette-item__icon" aria-hidden="true">
                        <Icon size={15} strokeWidth={1.8} />
                      </span>
                      <span className="command-palette-item__label">{command.label}</span>
                      {meta.shortcut.length > 0 && (
                        <span className="command-palette-item__keys" aria-hidden="true">
                          {meta.shortcut.map((key) => (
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
                    {activeMeta.shortcut.length > 0 ? (
                      activeMeta.shortcut.map((key) => <kbd key={key}>{key}</kbd>)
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
