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

// Dynamic terminal tab names (`<shell>:<folder>`) from the shell's cwd.
// The folder is the last path segment; the home folder renders as `~`.
// An explicit `homeDir` (fetched by App.jsx) wins by exact match; without
// one (fetch unavailable), the standard home shapes are recognised as a
// fallback: `/home/<user>`, `/root`, and `<drive>:/Users/<user>`.
const normalizeTabPath = (p) => {
  const forward = String(p).replace(/\\/g, '/').replace(/\/+$/, '');
  // `C:/` strips to a bare drive letter; restore the root slash.
  return forward === '' ? '/' : /^[A-Za-z]:$/.test(forward) ? `${forward}/` : forward;
};

const isHomeTabPath = (norm, homeDir) => {
  // An explicit home is authoritative: the shape rule would mistake
  // another user's home-shaped path for home.
  if (homeDir) return normalizeTabPath(homeDir).toLowerCase() === norm.toLowerCase();
  return norm === '/root'
    || /^\/home\/[^/]+$/.test(norm)
    || /^[A-Za-z]:\/Users\/[^/]+$/i.test(norm);
};

// Last segment of `cwd`, or `~` for home, or `/` for the root. Null when
// `cwd` is not a usable absolute path.
export const terminalTabFolderLabel = (cwd, homeDir) => {
  if (typeof cwd !== 'string' || cwd.trim() === '') return null;
  if (/^[A-Za-z]:$/.test(cwd.trim())) return null; // bare drive letter, not a path
  const norm = normalizeTabPath(cwd.trim());
  if (!norm.startsWith('/') && !/^[A-Za-z]:\//.test(norm)) return null;
  if (isHomeTabPath(norm, homeDir)) return '~';
  return norm.split('/').pop() || norm;
};

// `bash:projects`, `pwsh:~` — or null when there is no cwd to name from.
// The shell prefix reuses `terminalTabBaseName`, so `powershell` and `wps`
// stay distinct here as everywhere else.
export const dynamicTerminalTabName = (shellId, shellNames, cwd, homeDir) => {
  const folder = terminalTabFolderLabel(cwd, homeDir);
  if (!folder) return null;
  return `${terminalTabBaseName(shellId, shellNames)}:${folder}`;
};

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// True when `name` is machine-generated for one base: the initial
// shell-based name (`base` or `base N`) or a dynamic name dynamic
// naming previously applied, in either the current `base:folder` or
// the legacy spaced `base: folder` form. Anything else is a user
// rename, which dynamic naming must not clobber.
const isAutoTabNameForBase = (name, base) => {
  if (typeof base !== 'string' || base === '') return false;
  if (name === base || new RegExp(`^${escapeRegExp(base)} \\d+$`).test(name)) return true;
  return new RegExp(`^${escapeRegExp(base)}: ?(\\S.*)$`).test(name);
};

// True when `name` is machine-generated: the initial shell-based name
// (`base` or `base N`) or a name dynamic naming previously applied.
// `base` is the resolved shell's base; `Terminal` is also checked
// because shell-less tabs were machine-named with it before the
// resolved default shell was used, so their persisted names
// (`Terminal`, `Terminal: ~`) must still migrate. Live user renames
// are protected separately by App's rename tracking, not here: a
// persisted name that happens to match an auto shape is migrated.
export const dynamicTabNameDecision = (currentName, lastAppliedName, base) => {
  if (typeof currentName !== 'string' || currentName === '') return false;
  if (lastAppliedName && currentName === lastAppliedName) return true;
  return isAutoTabNameForBase(currentName, base)
    || (base !== 'Terminal' && isAutoTabNameForBase(currentName, 'Terminal'));
};
