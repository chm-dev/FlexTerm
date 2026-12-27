import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  Command,
  FileCode2,
  LayoutGrid,
  Search,
  Settings,
  SquareTerminal,
  Table2,
} from 'lucide-react';
import BrandGlyph from './BrandGlyph.jsx';

// POV redesign: the top bar is a floating command capsule, not a toolbar.
// Creating panels lives in the command palette (Ctrl+Shift+P) and the launcher
// chords; the capsule is reserved for orientation, search and workspace
// controls. It stays small on purpose — one pill, one glow, no full-width
// header estate.
const TAB_ICONS = {
  terminal: SquareTerminal,
  editor: FileCode2,
  spreadsheet: Table2,
};

const LAYOUT_TEMPLATES = [
  { id: 'focus', name: 'Focus', detail: 'One pane, full width', panes: 1 },
  { id: 'split', name: 'Split', detail: 'Terminal + editor', panes: 2 },
  { id: 'quad', name: 'Quad', detail: 'Four quick views', panes: 4 },
];

const LAUNCHER_HINTS = [
  { key: 'P', label: 'palette' },
  { key: 'O', label: 'settings' },
  { key: 'esc', label: 'hide' },
];

const TopBar = ({
  activeTab = null,
  openTabs = [],
  tabCount = 0,
  paneCount = 0,
  onSelectTab,
  onOpenSettings,
  onOpenPalette,
  onDismiss,
  startMode = 'launcher',
  containerRef,
}) => {
  const [openMenu, setOpenMenu] = useState(null); // 'tabs' | 'layout' | null
  const [selectedTemplate, setSelectedTemplate] = useState('split');
  const [launcherMode, setLauncherMode] = useState(false);
  const tabsAnchorRef = useRef(null);
  const layoutAnchorRef = useRef(null);
  const commandTriggerRef = useRef(null);
  const ActiveIcon = activeTab ? (TAB_ICONS[activeTab.component] ?? SquareTerminal) : null;

  // The command deck is a transient overlay: a press anywhere outside the
  // capsule dismisses it (the bar no longer reserves a band, so clicking a
  // tab or the workspace should simply return to that work).
  useEffect(() => {
    const onPointerDown = (event) => {
      if (!containerRef.current?.contains(event.target)) onDismiss?.();
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [containerRef, onDismiss]);

  // Close the open popover on outside press / Escape. The Escape listener is
  // on the window capture phase so it runs before App's top-bar chord handler
  // and closes the menu instead of hiding the bar.
  useEffect(() => {
    if (!openMenu) return undefined;
    const onPointerDown = (event) => {
      const anchors = [tabsAnchorRef.current, layoutAnchorRef.current].filter(Boolean);
      if (anchors.some((anchor) => anchor.contains(event.target))) return;
      setOpenMenu(null);
    };
    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        setOpenMenu(null);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [openMenu]);

  // Focus lands here, not in App's show effect: this component is lazy-loaded,
  // so App's rAF could run before the capsule exists. 'launcher' (Ctrl+T)
  // focuses the root for bare-key chords; 'search' (the resting pill) lands on
  // the command trigger with the normal search prompt.
  useEffect(() => {
    if (startMode === 'launcher') {
      containerRef.current?.focus();
    } else {
      commandTriggerRef.current?.focus();
    }
  }, [containerRef, startMode]);

  // The bar root is focused by Ctrl+T. While it owns the keyboard, the
  // command field becomes a quiet launcher hint strip. Focusing any child
  // (Tab, click) leaves that mode and restores the search prompt.
  const handleFocus = (event) => {
    if (event.target === event.currentTarget) setLauncherMode(true);
  };
  const handleBlur = (event) => {
    if (event.target === event.currentTarget) setLauncherMode(false);
    const next = event.relatedTarget;
    if (!next || !event.currentTarget.contains(next)) onDismiss?.();
  };

  return (
    <header
      className={`top-bar${launcherMode ? ' is-launcher' : ''}`}
      ref={containerRef}
      onFocus={handleFocus}
      onBlur={handleBlur}
      tabIndex={-1}
      aria-label="Command bar"
    >
      <div className="top-bar__capsule">
        <div className="top-bar__brand" title="FlexTerm · local workspace">
          <span className="brand-mark-wrap">
            <BrandGlyph size={24} />
            <span className="brand-live-dot" aria-hidden="true" />
          </span>
          <span className="brand-name">FlexTerm</span>
        </div>

        {activeTab && ActiveIcon && (
          <>
            <span className="capsule-rule" aria-hidden="true" />
            <div className="top-bar__tabs-anchor" ref={tabsAnchorRef}>
              <button
                type="button"
                className={`active-tab-picker${openMenu === 'tabs' ? ' is-active' : ''}`}
                aria-haspopup="dialog"
                aria-expanded={openMenu === 'tabs'}
                title={`Active tab: ${activeTab.name}. Open tab switcher.`}
                onClick={() => setOpenMenu((menu) => (menu === 'tabs' ? null : 'tabs'))}
              >
                <span className="active-tab-picker__icon" aria-hidden="true">
                  <ActiveIcon size={12} strokeWidth={1.9} />
                </span>
                <span className="active-tab-picker__name">{activeTab.name}</span>
                <ChevronDown
                  className="active-tab-picker__chevron"
                  size={12}
                  strokeWidth={2}
                  aria-hidden="true"
                />
              </button>

              {openMenu === 'tabs' && (
                <div className="top-bar-popover tabs-popover" role="dialog" aria-label="Open tabs">
                  <div className="popover-heading">
                    <div>
                      <span className="popover-eyebrow">Workspace</span>
                      <h3>Open tabs</h3>
                    </div>
                    <span className="count-badge">{tabCount}</span>
                  </div>

                  <div className="tabs-popover__list" role="listbox" aria-label="Open tabs">
                    {openTabs.length === 0 && (
                      <div className="tabs-popover__empty">No open tabs</div>
                    )}
                    {openTabs.map((tab) => {
                      const TabIcon = TAB_ICONS[tab.component] ?? SquareTerminal;
                      const isActive = tab.id === activeTab.id;
                      return (
                        <button
                          key={tab.id}
                          type="button"
                          role="option"
                          aria-selected={isActive}
                          className={`tabs-popover__item${isActive ? ' is-active' : ''}`}
                          onClick={() => {
                            onSelectTab?.(tab.id);
                            setOpenMenu(null);
                          }}
                        >
                          <span className="tabs-popover__icon" aria-hidden="true">
                            <TabIcon size={13} strokeWidth={1.8} />
                          </span>
                          <span className="tabs-popover__name">{tab.name}</span>
                          {isActive && (
                            <Check size={13} strokeWidth={2} aria-hidden="true" />
                          )}
                        </button>
                      );
                    })}
                  </div>

                  <div className="popover-foot">
                    <span>
                      {tabCount} {tabCount === 1 ? 'tab' : 'tabs'} · {paneCount}{' '}
                      {paneCount === 1 ? 'pane' : 'panes'}
                    </span>
                    <span>Jump to tab</span>
                  </div>
                </div>
              )}
            </div>
          </>
        )}

        <button
          type="button"
          className="command-trigger"
          ref={commandTriggerRef}
          onClick={onOpenPalette}
          aria-label="Open command palette"
          title={
            launcherMode
              ? 'Press P for the palette, O for settings, Esc to hide the bar'
              : 'Search commands and tabs (Ctrl+Shift+P)'
          }
        >
          {launcherMode ? (
            <>
              <Command size={13} strokeWidth={1.9} className="command-trigger__mode-icon" aria-hidden="true" />
              <span className="launcher-hints" aria-hidden="true">
                {LAUNCHER_HINTS.map((hint) => (
                  <span className="launcher-hint" key={hint.key}>
                    <kbd>{hint.key}</kbd>
                    {hint.label}
                  </span>
                ))}
              </span>
            </>
          ) : (
            <>
              <Search size={14} strokeWidth={1.9} aria-hidden="true" />
              <span className="command-trigger__label">Search or run a command</span>
              <span className="command-trigger__keys" aria-hidden="true">
                <kbd>Ctrl</kbd>
                <kbd>Shift</kbd>
                <kbd>P</kbd>
              </span>
            </>
          )}
        </button>

        <span className="workspace-pill" title={`${paneCount} ${paneCount === 1 ? 'pane' : 'panes'}`}>
          <span className="workspace-pill__dot" aria-hidden="true" />
          Local
          <span className="workspace-pill__sep" aria-hidden="true">·</span>
          <span className="workspace-pill__count">{tabCount} {tabCount === 1 ? 'tab' : 'tabs'}</span>
        </span>

        <span className="capsule-rule" aria-hidden="true" />

        <div className="top-bar__layout-anchor" ref={layoutAnchorRef}>
          <button
            type="button"
            className={`icon-button${openMenu === 'layout' ? ' is-active' : ''}`}
            aria-label="Layout templates"
            aria-haspopup="dialog"
            aria-expanded={openMenu === 'layout'}
            title="Layout templates"
            onClick={() => setOpenMenu((menu) => (menu === 'layout' ? null : 'layout'))}
          >
            <LayoutGrid size={15} strokeWidth={1.8} aria-hidden="true" />
          </button>

          {openMenu === 'layout' && (
            <div className="top-bar-popover layout-popover" role="dialog" aria-label="Layout templates">
              <div className="popover-heading">
                <div>
                  <span className="popover-eyebrow">Workspace</span>
                  <h3>Layout templates</h3>
                </div>
                <span className="preview-badge">Preview</span>
              </div>
              <div className="layout-template-grid">
                {LAYOUT_TEMPLATES.map((template) => (
                  <button
                    key={template.id}
                    type="button"
                    className={`layout-template${selectedTemplate === template.id ? ' is-selected' : ''}`}
                    aria-pressed={selectedTemplate === template.id}
                    onClick={() => setSelectedTemplate(template.id)}
                  >
                    <span className={`layout-thumb layout-thumb--${template.id}`} aria-hidden="true">
                      {Array.from({ length: template.panes }).map((_, index) => (
                        <span key={index} />
                      ))}
                    </span>
                    <span className="layout-template__body">
                      <span className="layout-template__row">
                        <span className="layout-template__name">{template.name}</span>
                        {selectedTemplate === template.id && (
                          <Check size={13} strokeWidth={2} aria-hidden="true" />
                        )}
                      </span>
                      <span className="layout-template__detail">{template.detail}</span>
                    </span>
                  </button>
                ))}
              </div>
              <div className="popover-foot">
                <span>Static preview in this prototype.</span>
                <button
                  type="button"
                  className="popover-link"
                  onClick={() => {
                    setOpenMenu(null);
                    onOpenSettings?.();
                  }}
                >
                  Open presets
                </button>
              </div>
            </div>
          )}
        </div>

        <button
          type="button"
          className="icon-button"
          onClick={onOpenSettings}
          title="Settings (Ctrl+,)"
          aria-label="Open settings"
        >
          <Settings size={15} strokeWidth={1.8} aria-hidden="true" />
        </button>
      </div>
    </header>
  );
};

export default TopBar;
