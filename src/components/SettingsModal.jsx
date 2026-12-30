import { useEffect, useRef, useState } from 'react';
import {
  Boxes,
  Keyboard,
  LayoutTemplate,
  MoveVertical,
  SlidersHorizontal,
  SquareTerminal,
  Terminal,
  X,
} from 'lucide-react';
import BrandGlyph from './BrandGlyph.jsx';
import { useSettings, DEFAULT_SETTINGS } from '../hooks/useSettings';
import { defaultsPatch } from '../platform/settings';
import { useModalFocus } from '../hooks/useModalFocus';
import { TERMINAL_THEMES } from '../settings/themes';
import {
  SHORTCUT_ACTIONS,
  DEFAULT_SHORTCUTS,
  eventToBinding,
  bindingToLabel,
  conflictingBindings,
} from '../platform/shortcuts';

function actionLabel(id) {
  return SHORTCUT_ACTIONS.find((a) => a.id === id)?.label ?? id;
}

// Rail sections, each with a stable target id.
const SETTINGS_SECTIONS = [
  { id: 'settings-appearance', label: 'Appearance', Icon: SlidersHorizontal },
  { id: 'settings-shell', label: 'Shell', Icon: SquareTerminal },
  { id: 'settings-terminal', label: 'Terminal', Icon: Terminal },
  { id: 'settings-custom-shells', label: 'Custom shells', Icon: Boxes },
  { id: 'settings-layout-presets', label: 'Layout presets', Icon: LayoutTemplate },
  { id: 'settings-shortcuts', label: 'Shortcuts', Icon: Keyboard },
  { id: 'settings-quake', label: 'Quake window', Icon: MoveVertical },
];

// Click to listen; next non-modifier key commits, Escape cancels. An
// `{ok:false, error}` result is shown under the field.
function ShortcutCapture({ value, onCommit }) {
  const [capturing, setCapturing] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!capturing) return undefined;
    const handler = (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') {
        setCapturing(false);
        return;
      }
      const binding = eventToBinding(e);
      if (!binding) return; // modifier-only press: keep listening
      setCapturing(false);
      Promise.resolve(onCommit(binding)).then((result) => {
        setError(result && !result.ok ? result.error : null);
      });
    };
    // Capture phase, so the app-wide handlers never see the key.
    window.addEventListener('keydown', handler, true);
    return () => window.removeEventListener('keydown', handler, true);
  }, [capturing, onCommit]);

  return (
    <div className="shortcut-capture">
      <button
        type="button"
        className={`shortcut-capture__button${capturing ? ' is-capturing' : ''}`}
        onClick={() => {
          setError(null);
          setCapturing(true);
        }}
      >
        {capturing ? 'Press a key…' : bindingToLabel(value)}
      </button>
      {capturing && <span className="shortcut-capture__hint">Esc cancels</span>}
      {error && <span className="shortcut-capture__error">{error}</span>}
    </div>
  );
}

/** Text input that commits on blur / Enter; syncs with external changes. */
function CommittedInput({ value, onCommit, ...rest }) {
  const [draft, setDraft] = useState(value);
  const focused = useRef(false);

  // Adopt external changes unless the field is being edited.
  useEffect(() => {
    if (!focused.current) setDraft(value);
  }, [value]);

  const commit = () => {
    focused.current = false;
    const trimmed = draft.trim();
    if (trimmed && trimmed !== value) onCommit(trimmed);
    else setDraft(value);
  };

  return (
    <input
      {...rest}
      className="settings-input"
      value={draft}
      onFocus={() => {
        focused.current = true;
      }}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.target.blur();
      }}
    />
  );
}

// Font-size stepper: tracks external `value` while not typing, so
// stepper/reset/server echo show up. Backend clamps too (authoritative).
function FontSizeInput({ value, min, max, onCommit, ...rest }) {
  const [draft, setDraft] = useState(String(value));
  const focused = useRef(false);

  useEffect(() => {
    if (!focused.current) setDraft(String(value));
  }, [value]);

  const commit = () => {
    focused.current = false;
    const trimmed = draft.trim();
    const v = trimmed === '' ? Number.NaN : Number(trimmed);
    if (Number.isNaN(v)) {
      setDraft(String(value)); // empty or garbage: revert to the live value
      return;
    }
    const clamped = Math.min(max, Math.max(min, v));
    setDraft(String(clamped));
    if (clamped !== value) onCommit(clamped);
  };

  return (
    <input
      {...rest}
      className="settings-input settings-input--number"
      // Text, not number: WebKitGTK draws native spinners beside the custom
      // steppers; inputMode keeps the numeric keyboard on touch.
      type="text"
      inputMode="numeric"
      value={draft}
      onFocus={() => {
        focused.current = true;
      }}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.target.blur();
      }}
    />
  );
}

// Quake height (10–100%): local draft while dragging, commit on release,
// so a drag does not save per pixel. Backend clamps; echo is authoritative.
function QuakeHeightInput({ value, onCommit }) {
  const [draft, setDraft] = useState(value);
  const dragging = useRef(false);

  useEffect(() => {
    if (!dragging.current) setDraft(value);
  }, [value]);

  const commit = () => {
    dragging.current = false;
    if (draft !== value) onCommit(draft);
  };

  return (
    <div className="settings-stepper settings-quake-height">
      <input
        id="settings-quake-height"
        type="range"
        min={10}
        max={100}
        step={1}
        value={draft}
        aria-label="Quake window height percent"
        onPointerDown={() => {
          dragging.current = true;
        }}
        onChange={(e) => setDraft(Number(e.target.value))}
        onPointerUp={commit}
        onKeyUp={commit}
        onBlur={commit}
      />
      <span className="settings-label settings-quake-height__value">{draft}%</span>
    </div>
  );
}

// Named presets with Apply/Delete; inline save field (no `prompt()`,
// unreliable in WebView2). Saving an existing name overwrites it.
function LayoutPresetsSection({ onSavePreset, onApplyPreset }) {
  const [presets, setPresets] = useState(null); // null = not loaded yet
  const [name, setName] = useState('');
  const [error, setError] = useState(null);

  const refresh = () => {
    window.electronAPI?.listPresets?.().then((result) => {
      setPresets(result?.success ? (result.presets ?? {}) : {});
    });
  };

  // Fresh list on every mount (the modal mounts on open, like the shell list).
  useEffect(() => {
    refresh();
  }, []);

  const save = async () => {
    const trimmed = name.trim();
    if (!trimmed) return;
    setError(null);
    const result = await onSavePreset?.(trimmed);
    if (result && !result.ok) {
      setError(result.error);
      return;
    }
    setName('');
    refresh();
  };

  const remove = async (presetName) => {
    await window.electronAPI?.deletePreset?.(presetName);
    refresh();
  };

  const entries = presets === null ? [] : Object.entries(presets);

  return (
    <section className="settings-section" id="settings-layout-presets">
      <h3>Layout presets</h3>
      {presets === null && (
        <div className="settings-row">
          <span className="settings-label">Loading…</span>
        </div>
      )}
      {presets !== null && entries.length === 0 && (
        <div className="settings-row">
          <span className="settings-label">No presets saved yet.</span>
        </div>
      )}
      {entries.map(([presetName, layoutJson]) => (
        <div className="settings-row" key={presetName}>
          <span className="settings-label">{presetName}</span>
          <span className="preset-actions">
            <button
              type="button"
              className="preset-btn"
              onClick={() => onApplyPreset?.(layoutJson)}
            >
              Apply
            </button>
            <button
              type="button"
              className="preset-btn"
              onClick={() => remove(presetName)}
            >
              Delete
            </button>
          </span>
        </div>
      ))}
      <div className="settings-row">
        <input
          className="settings-input"
          type="text"
          spellCheck={false}
          placeholder="Save current layout as…"
          aria-label="New preset name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') save();
          }}
        />
        <button type="button" className="preset-btn" onClick={save}>
          Save
        </button>
      </div>
      <div className="settings-note">
        Saving an existing name replaces that preset. Applying one closes open
        terminals.
      </div>
      {error && <div className="settings-note settings-note--error">{error}</div>}
    </section>
  );
}

// Custom shell profiles: inline add/edit/remove, saved as a whole list
// (backend validates and echoes normalised records). No cwd tracking,
// so splits from them start in home.
function CustomShellsSection() {
  const [profiles, setProfiles] = useState(null); // null = not loaded yet
  const [error, setError] = useState(null);
  const [saving, setSaving] = useState(false);

  const refresh = () => {
    window.electronAPI
      ?.getCustomShells?.()
      .then((result) => {
        if (result?.success) setProfiles(result.shells ?? []);
        else {
          setProfiles([]);
          setError(result?.error ?? 'Could not load shell profiles');
        }
      })
      .catch((e) => {
        setProfiles([]);
        setError(String(e));
      });
  };

  // Fresh list on every mount (the modal mounts on open, like the shell list).
  useEffect(() => {
    refresh();
  }, []);

  const update = (index, patch) => {
    setProfiles((rows) =>
      rows === null
        ? rows
        : rows.map((row, i) => (i === index ? { ...row, ...patch } : row)),
    );
  };

  const save = async () => {
    if (profiles === null || saving) return;
    setError(null);
    // Drop unfilled rows; args are one space-separated string, a list on the wire.
    const payload = profiles
      .map((row) => ({
        id: row.id ?? '',
        name: row.name,
        executable: row.executable,
        args: String(row.args ?? '')
          .split(/\s+/)
          .filter(Boolean),
      }))
      .filter(
        (row) =>
          row.name.trim() !== '' ||
          row.executable.trim() !== '' ||
          row.args.length > 0,
      );
    setSaving(true);
    let result;
    try {
      result = await window.electronAPI?.saveShells?.(payload);
    } catch (e) {
      setSaving(false);
      setError(String(e));
      return;
    }
    setSaving(false);
    if (!result?.success) {
      setError(result?.error ?? 'Could not save shell profiles');
      return;
    }
    refresh();
    // The TopBar and the default-shell dropdown reload on this event.
    window.dispatchEvent(new Event('shells-changed'));
  };

  return (
    <section className="settings-section" id="settings-custom-shells">
      <h3>Custom shells</h3>
      <div className="settings-note">
        Custom shells appear next to the built-ins in the shell pickers and
        are always available (the enable/disable toggles above apply only to
        built-in/detected shells). They do not report their working
        directory, so new tabs split from them start in your home folder.
      </div>
      {profiles === null && (
        <div className="settings-row">
          <span className="settings-label">Loading…</span>
        </div>
      )}
      {profiles !== null &&
        profiles.map((profile, index) => (
          <div
            className="settings-row shell-profile-row"
            key={profile.id || `new-${index}`}
          >
            <input
              className="settings-input"
              type="text"
              spellCheck={false}
              placeholder="Name"
              aria-label="Shell name"
              value={profile.name}
              onChange={(e) => update(index, { name: e.target.value })}
            />
            <input
              className="settings-input"
              type="text"
              spellCheck={false}
              placeholder="Executable (e.g. C:\\Program Files\\Git\\bin\\bash.exe)"
              aria-label="Shell executable"
              value={profile.executable}
              onChange={(e) => update(index, { executable: e.target.value })}
            />
            <input
              className="settings-input"
              type="text"
              spellCheck={false}
              placeholder="Args (space-separated)"
              aria-label="Shell arguments"
              value={Array.isArray(profile.args) ? profile.args.join(' ') : profile.args}
              onChange={(e) => update(index, { args: e.target.value })}
            />
            <button
              type="button"
              className="preset-btn"
              aria-label="Remove shell profile"
              onClick={() =>
                setProfiles((rows) => rows.filter((_, i) => i !== index))
              }
            >
              Remove
            </button>
          </div>
        ))}
      {error && <div className="settings-note settings-note--error">{error}</div>}
      <div className="settings-row">
        <button
          type="button"
          className="preset-btn"
          disabled={profiles === null || saving}
          onClick={() =>
            setProfiles((rows) =>
              rows === null ? rows : [...rows, { id: '', name: '', executable: '', args: '' }],
            )
          }
        >
          Add shell
        </button>
        <button
          type="button"
          className="preset-btn"
          disabled={profiles === null || saving}
          onClick={save}
        >
          Save
        </button>
      </div>
    </section>
  );
}

// Controls commit immediately via `applyPatch` (no Save button); the
// quake shortcut goes through `applyQuakeShortcut` (re-register first).
export default function SettingsModal({ open, onClose, onSavePreset, onApplyPreset }) {
  const { settings, applyPatch, applyQuakeShortcut, applyLocalPatch } = useSettings();
  const [shells, setShells] = useState([]);
  // Unfiltered list for enable/disable toggles; `shells` is already filtered.
  const [builtinShells, setBuiltinShells] = useState([]);
  const [shellToggleError, setShellToggleError] = useState(null);
  const [activeSection, setActiveSection] = useState(SETTINGS_SECTIONS[0].id);
  const modalRef = useRef(null);
  const settingsBodyRef = useRef(null);
  // Focus the modal on open, trap Tab, restore the opener on close.
  useModalFocus(open, modalRef);

  const loadShellLists = () => {
    window.electronAPI?.getAvailableShells?.().then((result) => {
      if (!result?.success) return;
      setShells(result.shells ?? []);
      // Fall back to picker list if `builtinShells` is absent: all enabled.
      setBuiltinShells(result.builtinShells ?? result.shells ?? []);
    });
  };

  // Fresh shell lists on every open (detected at backend startup).
  useEffect(() => {
    if (!open) return undefined;
    loadShellLists();
    return undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Scroll-spy: light the rail item nearest the top of the body.
  useEffect(() => {
    if (!open) return undefined;
    const body = settingsBodyRef.current;
    if (!body) return undefined;
    const update = () => {
      const bodyTop = body.getBoundingClientRect().top;
      let current = SETTINGS_SECTIONS[0].id;
      for (const section of SETTINGS_SECTIONS) {
        const node = document.getElementById(section.id);
        if (!node) continue;
        if (node.getBoundingClientRect().top - bodyTop <= 56) current = section.id;
      }
      setActiveSection(current);
    };
    body.addEventListener('scroll', update, { passive: true });
    const frame = requestAnimationFrame(update);
    if (body) body.scrollTop = 0;
    return () => {
      cancelAnimationFrame(frame);
      body.removeEventListener('scroll', update);
    };
  }, [open]);

  const jumpToSection = (id) => {
    setActiveSection(id);
    document.getElementById(id)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  };

  // Custom-shell saves and enable/disable toggles dispatch this; reload
  // so pickers refresh without a reopen.
  useEffect(() => {
    if (!open) return undefined;
    const handler = loadShellLists;
    window.addEventListener('shells-changed', handler);
    return () => window.removeEventListener('shells-changed', handler);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Backend is authoritative (dedupes, clears a disabled defaultShell,
  // rejects leaving zero usable shells); failure re-reads persisted state.
  const toggleShellEnabled = async (id, enabled) => {
    const disabled = settings.disabledShells ?? [];
    const next = enabled
      ? disabled.filter((d) => d !== id)
      : [...disabled.filter((d) => d !== id), id];
    setShellToggleError(null);
    const result = await applyPatch({ disabledShells: next });
    if (!result?.ok) {
      setShellToggleError(result?.error ?? 'Could not save shell settings');
      const fresh = await window.electronAPI?.getSettings?.();
      if (fresh?.success && fresh.settings) applyLocalPatch(fresh.settings);
      return;
    }
    window.dispatchEvent(new Event('shells-changed'));
  };

  // Escape closes unless a capture field is listening (it stops the event).
  useEffect(() => {
    if (!open) return undefined;
    const handler = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [open, onClose]);

  if (!open) return null;

  const setField = (patch) => applyPatch(patch);

  const resetDefaults = async () => {
    // Quake binding travels separately (re-register before persisting).
    await applyPatch(defaultsPatch());
    await applyQuakeShortcut(DEFAULT_SETTINGS.quakeShortcut);
  };

  return (
    <div
      className="settings-overlay"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="settings-modal"
        ref={modalRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-title"
      >
        <aside className="settings-side">
          <div className="settings-side__brand">
            <BrandGlyph size={24} className="settings-side__glyph" />
            <div className="settings-side__brand-copy">
              <span className="settings-side__name">FlexTerm</span>
              <span className="settings-side__meta">Local workspace</span>
            </div>
          </div>

          <nav className="settings-nav" aria-label="Settings sections">
            {SETTINGS_SECTIONS.map(({ id, label, Icon }) => (
              <button
                key={id}
                type="button"
                className={`settings-nav__item${activeSection === id ? ' is-active' : ''}`}
                onClick={() => jumpToSection(id)}
                aria-current={activeSection === id ? 'true' : undefined}
              >
                <Icon size={14} strokeWidth={1.8} aria-hidden="true" />
                <span>{label}</span>
              </button>
            ))}
          </nav>

          <div className="settings-side__foot">
            <span className="settings-side__saved">
              <span className="settings-side__saved-dot" aria-hidden="true" />
              Auto-saved
            </span>
            <span>v1.0.0</span>
          </div>
        </aside>

        <div className="settings-main">
          <header className="settings-header">
            <div>
              <span className="settings-eyebrow">Preferences</span>
              <h2 id="settings-title">Settings</h2>
              <p className="settings-subtitle">Shape the workspace around the way you work.</p>
            </div>
            <button
              type="button"
              className="settings-close"
              onClick={onClose}
              aria-label="Close settings"
            >
              <X size={16} strokeWidth={1.9} aria-hidden="true" />
            </button>
          </header>

          <div className="settings-body" ref={settingsBodyRef}>
          <section className="settings-section" id="settings-appearance">
            <h3>Appearance</h3>
            <div className="settings-row">
              <label className="settings-label" htmlFor="settings-theme">
                Terminal theme
              </label>
              <select
                id="settings-theme"
                className="settings-select"
                value={settings.theme}
                onChange={(e) => setField({ theme: e.target.value })}
              >
                {TERMINAL_THEMES.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="settings-row">
              <label className="settings-label" htmlFor="settings-font">
                Font family
              </label>
              <CommittedInput
                id="settings-font"
                type="text"
                spellCheck={false}
                value={settings.fontFamily}
                onCommit={(fontFamily) => setField({ fontFamily })}
              />
            </div>
            <div className="settings-row">
              <label className="settings-label" htmlFor="settings-fontsize">
                Font size
              </label>
              <div className="settings-stepper">
                <button
                  type="button"
                  aria-label="Decrease font size"
                  onClick={() =>
                    setField({ fontSize: Math.max(8, settings.fontSize - 1) })
                  }
                >
                  −
                </button>
                <FontSizeInput
                  id="settings-fontsize"
                  value={settings.fontSize}
                  min={8}
                  max={32}
                  onCommit={(fontSize) => setField({ fontSize })}
                />
                <button
                  type="button"
                  aria-label="Increase font size"
                  onClick={() =>
                    setField({ fontSize: Math.min(32, settings.fontSize + 1) })
                  }
                >
                  +
                </button>
              </div>
            </div>
            <div className="settings-row">
              <label className="settings-label" htmlFor="settings-cursor">
                Cursor blink
              </label>
              <input
                id="settings-cursor"
                type="checkbox"
                checked={settings.cursorBlink}
                onChange={(e) => setField({ cursorBlink: e.target.checked })}
              />
            </div>
          </section>

          <section className="settings-section" id="settings-shell">
            <h3>Shell</h3>
            <div className="settings-row">
              <label className="settings-label" htmlFor="settings-shell">
                Default shell for new terminals
              </label>
              <select
                id="settings-shell"
                className="settings-select"
                value={settings.defaultShell ?? ''}
                onChange={(e) =>
                  setField({ defaultShell: e.target.value || null })
                }
              >
                <option value="">Auto (first available)</option>
                {shells.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            {/* Hide/show built-in shells in every picker; running terminals
                are unaffected. Last enabled built-in is enforced by backend. */}
            <div className="settings-note">
              Built-in &amp; detected shells shown in the pickers. Unchecking a
              shell hides it everywhere; running terminals are unaffected.
              At least one shell must stay enabled.
            </div>
            {builtinShells.map((shell) => {
              const disabled = (settings.disabledShells ?? []).includes(shell.id);
              const enabledCount = builtinShells.filter(
                (s) => !(settings.disabledShells ?? []).includes(s.id),
              ).length;
              return (
                <div className="settings-row" key={shell.id}>
                  <label className="settings-label" htmlFor={`settings-shell-${shell.id}`}>
                    {shell.name}
                  </label>
                  <input
                    id={`settings-shell-${shell.id}`}
                    type="checkbox"
                    checked={!disabled}
                    disabled={!disabled && enabledCount <= 1}
                    onChange={(e) => toggleShellEnabled(shell.id, e.target.checked)}
                  />
                </div>
              );
            })}
            {shellToggleError && (
              <div className="settings-note settings-note--error">{shellToggleError}</div>
            )}
          </section>

          <section className="settings-section" id="settings-terminal">
            <h3>Terminal</h3>
            <div className="settings-row">
              <label className="settings-label" htmlFor="settings-save-history-auto">
                Terminal saves history automatically
              </label>
              <input
                id="settings-save-history-auto"
                type="checkbox"
                checked={settings.saveHistoryAuto}
                onChange={(e) => setField({ saveHistoryAuto: e.target.checked })}
              />
            </div>
            <div className="settings-note">
              Default for newly created terminals only. Existing terminals
              keep their own history state, toggled per terminal with
              the HST module in the status bar or the terminal
              right-click context menu.
            </div>
            <div className="settings-row">
              <label className="settings-label" htmlFor="settings-dynamic-tab-names">
                Name tabs by current folder
              </label>
              <input
                id="settings-dynamic-tab-names"
                type="checkbox"
                checked={settings.dynamicTabNames}
                onChange={(e) => setField({ dynamicTabNames: e.target.checked })}
              />
            </div>
            <div className="settings-note">
              Terminal tabs show the shell and current folder, e.g.
              {' '}bash: projects (home as ~). Tabs you rename yourself
              are left alone.
            </div>
          </section>

          <CustomShellsSection />

          <LayoutPresetsSection
            onSavePreset={onSavePreset}
            onApplyPreset={async (layoutJson) => {
              // `false` = dirty guard cancelled; keep modal open to retry.
              if ((await onApplyPreset?.(layoutJson)) !== false) onClose();
            }}
          />

          <section className="settings-section" id="settings-shortcuts">
            <h3>Shortcuts</h3>
            <div className="settings-row">
              <label className="settings-label">Global quake toggle</label>
              <ShortcutCapture
                value={settings.quakeShortcut}
                onCommit={(binding) => applyQuakeShortcut(binding)}
              />
            </div>
            {SHORTCUT_ACTIONS.map((action) => (
              <div className="settings-row" key={action.id}>
                <label className="settings-label">{action.label}</label>
                <ShortcutCapture
                  value={settings.shortcuts[action.id] ?? ''}
                  onCommit={async (binding) => {
                    const conflicts = conflictingBindings(
                      settings.shortcuts,
                      binding,
                      action.id
                    );
                    if (conflicts.length > 0) {
                      return {
                        ok: false,
                        error: `Already used by ${conflicts
                          .map(actionLabel)
                          .join(', ')}`,
                      };
                    }
                    return applyPatch({ shortcuts: { [action.id]: binding } });
                  }}
                />
              </div>
            ))}
          </section>

          <section className="settings-section" id="settings-quake">
            <h3>Quake window</h3>
            <div className="settings-note">
              Which screen edge the quake window slides from and how tall it
              is, as a percentage of the monitor height. Applies the next time
              the window is toggled; side edges keep the window's current
              width, centred vertically.
            </div>
            <div className="settings-row">
              <label className="settings-label" htmlFor="settings-quake-edge">
                Slide from
              </label>
              <select
                id="settings-quake-edge"
                className="settings-select"
                value={settings.quakeEdge}
                onChange={(e) => setField({ quakeEdge: e.target.value })}
              >
                <option value="top">Top</option>
                <option value="bottom">Bottom</option>
                <option value="left">Left</option>
                <option value="right">Right</option>
              </select>
            </div>
            <div className="settings-row">
              <label className="settings-label" htmlFor="settings-quake-height">
                Height
              </label>
              <QuakeHeightInput
                value={settings.quakeHeightPercent}
                onCommit={(quakeHeightPercent) =>
                  setField({ quakeHeightPercent })
                }
              />
            </div>
          </section>
        </div>

            <footer className="settings-footer">
              <button type="button" className="settings-reset" onClick={resetDefaults}>
                Reset to defaults
              </button>
              <span className="settings-footer__hint">Changes save as you go.</span>
              <button type="button" className="settings-done" onClick={onClose}>
                Done
              </button>
            </footer>
          </div>
        </div>
      </div>
    );
}
