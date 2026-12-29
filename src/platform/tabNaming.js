// Generic tabs are capitalized with layout-derived ` 2`, ` 3` suffixes
// (only when that base name is actually on the layout). Shell tabs use
// `SHELL_TAB_NAMES`, else the profile name lowercased, else `Terminal`.
// `powershell` (pwsh 7+) vs `wps` (Windows PowerShell 5.1) stay distinct.
export const SHELL_TAB_NAMES = {
  cmd: 'cmd',
  powershell: 'powershell',
  wps: 'windows powershell',
  wsl: 'wsl',
  bash: 'bash',
  zsh: 'zsh',
  fish: 'fish',
  sh: 'sh',
};

// Only fully-lowercase generic names; user names never match.
const GENERIC_TAB_NAME_RE = /^(terminal|editor|spreadsheet)( \d+)?$/;

// Built-in map, then `shellNames` (id->name) lowercased, then `Terminal`.
export const terminalTabBaseName = (shellId, shellNames = {}) => {
  if (shellId && Object.hasOwn(SHELL_TAB_NAMES, shellId)) {
    return SHELL_TAB_NAMES[shellId];
  }
  if (shellId && Object.hasOwn(shellNames ?? {}, shellId)) {
    const trimmed = String(shellNames[shellId] ?? '').trim().toLowerCase();
    if (trimmed) return trimmed;
  }
  return 'Terminal';
};

// `base` when unused, else first free "base N" (N from 2).
export const nextFreeSuffixedName = (base, usedNames) => {
  if (!usedNames?.has?.(base)) return base;
  let n = 2;
  while (usedNames.has(`${base} ${n}`)) n += 1;
  return `${base} ${n}`;
};

// Component name + first free suffix from names currently on the layout.
export const GENERIC_COMPONENT_BASE_NAMES = {
  editor: 'Editor',
  spreadsheet: 'Spreadsheet',
};

export const nextGenericTabName = (component, usedNames) => {
  const base = GENERIC_COMPONENT_BASE_NAMES[component]
    ?? (typeof component === 'string' && component
      ? component.charAt(0).toUpperCase() + component.slice(1)
      : 'Tab');
  return nextFreeSuffixedName(base, usedNames);
};

// Capitalize generic lowercase seed names on load; others pass through.
export const capitalizeGenericTabName = (name) => {
  if (typeof name !== 'string' || !GENERIC_TAB_NAME_RE.test(name)) return name;
  return name.charAt(0).toUpperCase() + name.slice(1);
};
