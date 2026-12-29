// Per-terminal `saveHistory` flag in tab config. `saveHistoryAuto` seeds
// only newly created terminals; existing tabs keep their flag, legacy
// tabs without the key default OFF.

export const SAVE_HISTORY_CONFIG_KEY = 'saveHistory';

// New terminal: the global default (missing settings = OFF).
export const saveHistoryForNewTerminal = (settings) =>
  Boolean(settings?.saveHistoryAuto);

// Explicit boolean wins; anything else is OFF (global default ignored).
export const effectiveSaveHistory = (config) =>
  typeof config?.[SAVE_HISTORY_CONFIG_KEY] === 'boolean'
    ? config[SAVE_HISTORY_CONFIG_KEY]
    : false;

// Make the flag explicit so the next save persists OFF for legacy tabs.
export const normalizeTerminalHistoryConfig = (config) => ({
  ...(config || {}),
  [SAVE_HISTORY_CONFIG_KEY]: effectiveSaveHistory(config),
});

// Set the flag, preserving every other key.
export const terminalConfigWithSaveHistory = (config, enabled) => ({
  ...(config || {}),
  [SAVE_HISTORY_CONFIG_KEY]: Boolean(enabled),
});

// OFF = no load/restore and no flush/write.
export const shouldLoadHistory = (enabled) => Boolean(enabled);
export const shouldSaveHistory = (enabled) => Boolean(enabled);

// HST module shows only for a focused terminal.
export const historyModuleVisible = (component) => component === 'terminal';

export const historyModuleLabel = (enabled) => (enabled ? 'HST: ON' : 'HST: OFF');
export const historyModuleTitle = (enabled) =>
  `Scrollback history ${enabled ? 'on' : 'off'} — click to turn ${enabled ? 'off' : 'on'}`;
export const historyModuleAriaLabel = (enabled) =>
  `Scrollback history ${enabled ? 'on' : 'off'}. Activate to turn history ${enabled ? 'off' : 'on'}`;

// Names the action the click performs (inverts with `enabled`).
export const contextMenuHistoryLabel = (enabled) =>
  enabled ? 'Disable scrollback saving' : 'Enable scrollback saving';
