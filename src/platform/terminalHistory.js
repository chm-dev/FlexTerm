// #56: opt-in scrollback history (pure, unit-tested).
//
// Per-terminal state lives in the terminal tab's FlexLayout `config`
// under the key `saveHistory` (boolean). The global Settings option
// `saveHistoryAuto` (Enabled/Disabled, default Disabled) only seeds
// *newly created* terminals; existing tabs keep their own flag and a
// legacy tab without the key defaults to OFF (no restore, no saves).
// Toggling via the status bar writes the flag through
// `Actions.updateNodeAttributes`, which persists the layout
// immediately and survives restart; TerminalComponent reads the flag
// reactively (via a ref) so a toggle never remounts the PTY.
//
// Pre-existing history files from older builds: a terminal that is OFF
// does not restore them and does not delete them at startup (no silent
// destructive cleanup). The file is removed on a normal tab close, or
// immediately when the user toggles the terminal OFF.

export const SAVE_HISTORY_CONFIG_KEY = 'saveHistory';

// Initial flag for a *newly created* terminal: the global default.
// Missing/undefined settings fall back to Disabled (fresh installs).
export const saveHistoryForNewTerminal = (settings) =>
  Boolean(settings?.saveHistoryAuto);

// Effective flag for an existing/restored tab: an explicit boolean in
// the tab config wins; anything else (missing key, legacy config, a
// non-boolean value) is OFF. Deliberately ignores the global default —
// changing `saveHistoryAuto` must not flip existing terminals.
export const effectiveSaveHistory = (config) =>
  typeof config?.[SAVE_HISTORY_CONFIG_KEY] === 'boolean'
    ? config[SAVE_HISTORY_CONFIG_KEY]
    : false;

// Config for a restored terminal tab with the flag made explicit.
// Preserves every other key (shellId, cwd, …); a missing/non-boolean
// flag becomes explicit `false` so the next layout save persists OFF
// and a later global change cannot flip the legacy tab.
export const normalizeTerminalHistoryConfig = (config) => ({
  ...(config || {}),
  [SAVE_HISTORY_CONFIG_KEY]: effectiveSaveHistory(config),
});

// Config for a terminal tab whose flag is being set (creation or a
// status-bar toggle). Preserves every other key.
export const terminalConfigWithSaveHistory = (config, enabled) => ({
  ...(config || {}),
  [SAVE_HISTORY_CONFIG_KEY]: Boolean(enabled),
});

// History gates for TerminalComponent: OFF means no load/restore and
// no flush/write at all.
export const shouldLoadHistory = (enabled) => Boolean(enabled);
export const shouldSaveHistory = (enabled) => Boolean(enabled);

// Status-bar decision: the HST module (and its separator from the
// path module) shows only when the focused component is a terminal —
// the status bar is focused-component-only, so editors, spreadsheets
// and "no focus" never show it.
export const historyModuleVisible = (component) => component === 'terminal';
export const historySeparatorVisible = (component) => historyModuleVisible(component);

export const historyModuleLabel = (enabled) => (enabled ? 'HST: ON' : 'HST: OFF');
export const historyModuleTitle = (enabled) =>
  `Scrollback history ${enabled ? 'on' : 'off'} — click to turn ${enabled ? 'off' : 'on'}`;
export const historyModuleAriaLabel = (enabled) =>
  `Scrollback history ${enabled ? 'on' : 'off'}. Activate to turn history ${enabled ? 'off' : 'on'}`;

// Context-menu action label for the per-terminal history toggle: the
// label names the action the click will perform (not the current
// state), so it inverts with `enabled`. Plain `menuitem`, no check.
export const contextMenuHistoryLabel = (enabled) =>
  enabled ? 'Disable scrollback saving' : 'Enable scrollback saving';
