// Tab naming: custom-shell lowercasing, generic capitalization,
// suffix scheme, load-time migration.

import { describe, it, expect } from 'vitest';
import {
  SHELL_TAB_NAMES,
  terminalTabBaseName,
  nextFreeSuffixedName,
  nextGenericTabName,
  GENERIC_COMPONENT_BASE_NAMES,
  capitalizeGenericTabName,
  terminalTabFolderLabel,
  dynamicTerminalTabName,
  dynamicTabNameDecision,
} from './tabNaming';

describe('terminalTabBaseName', () => {
  it('maps built-in shell ids to their SHELL_TAB_NAMES values', () => {
    expect(terminalTabBaseName('cmd', {})).toBe('cmd');
    expect(terminalTabBaseName('powershell', {})).toBe('powershell');
    expect(terminalTabBaseName('wps', {})).toBe('windows powershell');
    expect(terminalTabBaseName('wsl', {})).toBe('wsl');
  });

  it('maps the Linux built-in shell ids to their own names', () => {
    expect(terminalTabBaseName('bash', {})).toBe('bash');
    expect(terminalTabBaseName('zsh', {})).toBe('zsh');
    expect(terminalTabBaseName('fish', {})).toBe('fish');
    expect(terminalTabBaseName('sh', {})).toBe('sh');
    // The built-in map wins over the profile name from get_available_shells
    // (e.g. a backend display name "Bash" or "Z shell").
    expect(terminalTabBaseName('bash', { bash: 'Bash' })).toBe('bash');
    expect(terminalTabBaseName('zsh', { zsh: 'Z shell' })).toBe('zsh');
    // Shells beyond the built-ins ($SHELL / /etc/shells extras) take the
    // lowercased profile name; until the list loads they fall back to the
    // generic name, as before.
    expect(terminalTabBaseName('dash', { dash: 'Dash' })).toBe('dash');
    expect(terminalTabBaseName('dash', {})).toBe('Terminal');
  });

  it('lowercases custom shell profile names (trimmed)', () => {
    const names = { 'custom-1': 'Git Bash', 'my-shell': '  ConEmu  ' };
    expect(terminalTabBaseName('custom-1', names)).toBe('git bash');
    expect(terminalTabBaseName('my-shell', names)).toBe('conemu');
  });

  it('prefers built-in names over the profile map (reserved ids)', () => {
    expect(terminalTabBaseName('cmd', { cmd: 'Command Prompt' })).toBe('cmd');
  });

  it('falls back to "Terminal" for unknown/absent ids or blank names', () => {
    expect(terminalTabBaseName(undefined, {})).toBe('Terminal');
    expect(terminalTabBaseName(null, {})).toBe('Terminal');
    expect(terminalTabBaseName('custom-9', {})).toBe('Terminal'); // list not loaded yet
    expect(terminalTabBaseName('custom-9', { 'custom-9': '   ' })).toBe('Terminal');
    expect(terminalTabBaseName('custom-9', { 'custom-9': undefined })).toBe('Terminal');
  });
});

describe('nextFreeSuffixedName', () => {
  it('returns the base when unused', () => {
    expect(nextFreeSuffixedName('git bash', new Set(['cmd']))).toBe('git bash');
  });

  it('appends the first free suffix', () => {
    expect(nextFreeSuffixedName('cmd', new Set(['cmd']))).toBe('cmd 2');
    expect(nextFreeSuffixedName('cmd', new Set(['cmd', 'cmd 2', 'cmd 3']))).toBe('cmd 4');
  });

  it('handles an empty/missing used set', () => {
    expect(nextFreeSuffixedName('Terminal', new Set())).toBe('Terminal');
    expect(nextFreeSuffixedName('Terminal', undefined)).toBe('Terminal');
  });
});

// Generic tab names are layout-derived: " N" only when that base name
// is actually on the layout (no per-session counter).
describe('nextGenericTabName', () => {
  it('names a generic tab after its component when the base is free', () => {
    expect(nextGenericTabName('editor', new Set())).toBe('Editor');
    expect(nextGenericTabName('spreadsheet', new Set())).toBe('Spreadsheet');
    expect(nextGenericTabName('editor', undefined)).toBe('Editor');
  });

  it('appends the first free suffix only when the base is taken', () => {
    expect(nextGenericTabName('editor', new Set(['Editor']))).toBe('Editor 2');
    expect(nextGenericTabName('editor', new Set(['Editor', 'Editor 2']))).toBe('Editor 3');
    expect(nextGenericTabName('spreadsheet', new Set(['Spreadsheet', 'Spreadsheet 2', 'Spreadsheet 3']))).toBe('Spreadsheet 4');
  });

  it('create → close → create yields the bare base name again', () => {
    // The old session-counter behaviour named the second editor "Editor 2"
    // even after the first was closed; the layout-derived name does not.
    const afterFirstCreate = nextGenericTabName('editor', new Set());
    expect(afterFirstCreate).toBe('Editor');
    // … the tab is closed, so the layout holds no editor tab anymore:
    const afterClose = nextGenericTabName('editor', new Set());
    expect(afterClose).toBe('Editor');
    // With the first tab still open, the second one is "Editor 2":
    expect(nextGenericTabName('editor', new Set(['Editor']))).toBe('Editor 2');
  });

  it('ignores file-backed and shell-named tabs when picking the base', () => {
    // File-backed editor tabs are named after the file; they never block the
    // generic base name.
    expect(nextGenericTabName('editor', new Set(['notes.txt', 'README.md']))).toBe('Editor');
    // Shell-named terminal tabs are irrelevant to the editor base name.
    expect(nextGenericTabName('editor', new Set(['cmd', 'git bash']))).toBe('Editor');
  });

  it('maps the known components and capitalizes unknown ids as a fallback', () => {
    expect(GENERIC_COMPONENT_BASE_NAMES.editor).toBe('Editor');
    expect(GENERIC_COMPONENT_BASE_NAMES.spreadsheet).toBe('Spreadsheet');
    expect(nextGenericTabName('widget', new Set())).toBe('Widget');
    expect(nextGenericTabName('widget', new Set(['Widget']))).toBe('Widget 2');
    expect(nextGenericTabName(undefined, new Set())).toBe('Tab');
  });
});

describe('capitalizeGenericTabName', () => {
  it('capitalizes generic lowercase seed names', () => {
    expect(capitalizeGenericTabName('terminal')).toBe('Terminal');
    expect(capitalizeGenericTabName('editor')).toBe('Editor');
    expect(capitalizeGenericTabName('editor 2')).toBe('Editor 2');
    expect(capitalizeGenericTabName('spreadsheet')).toBe('Spreadsheet');
    expect(capitalizeGenericTabName('spreadsheet 12')).toBe('Spreadsheet 12');
  });

  it('leaves user-named and shell-named tabs untouched', () => {
    expect(capitalizeGenericTabName('git bash')).toBe('git bash');
    expect(capitalizeGenericTabName('notes.txt')).toBe('notes.txt');
    expect(capitalizeGenericTabName('cmd')).toBe('cmd');
    expect(capitalizeGenericTabName('windows powershell')).toBe('windows powershell');
    expect(capitalizeGenericTabName('my terminal')).toBe('my terminal');
    expect(capitalizeGenericTabName('terminal2')).toBe('terminal2'); // suffix needs a space
    expect(capitalizeGenericTabName('terminal 2x')).toBe('terminal 2x');
  });

  it('does not touch already-capitalized or non-lowercase variants', () => {
    expect(capitalizeGenericTabName('Terminal')).toBe('Terminal');
    expect(capitalizeGenericTabName('Editor 2')).toBe('Editor 2');
    expect(capitalizeGenericTabName('TERMINAL')).toBe('TERMINAL');
  });

  it('passes non-strings through', () => {
    expect(capitalizeGenericTabName(undefined)).toBe(undefined);
    expect(capitalizeGenericTabName(null)).toBe(null);
    expect(capitalizeGenericTabName(42)).toBe(42);
  });

  it('keeps SHELL_TAB_NAMES values stable through the migration', () => {
    for (const name of Object.values(SHELL_TAB_NAMES)) {
      expect(capitalizeGenericTabName(name)).toBe(name);
    }
  });
});

describe('terminalTabFolderLabel', () => {
  it('returns the last segment of a POSIX path', () => {
    expect(terminalTabFolderLabel('/home/chm/projects/flexterm')).toBe('flexterm');
    expect(terminalTabFolderLabel('/home/chm/projects/flexterm/')).toBe('flexterm');
    expect(terminalTabFolderLabel('/tmp')).toBe('tmp');
  });

  it('returns the last segment of a Windows drive path (either separator)', () => {
    expect(terminalTabFolderLabel('C:/dev/AI/FlexTerm')).toBe('FlexTerm');
    expect(terminalTabFolderLabel('C:\\dev\\AI\\FlexTerm')).toBe('FlexTerm');
    expect(terminalTabFolderLabel('C:/dev/AI/FlexTerm/')).toBe('FlexTerm');
  });

  it('renders the home folder as ~ on Linux and Windows', () => {
    expect(terminalTabFolderLabel('/home/chm')).toBe('~');
    expect(terminalTabFolderLabel('/home/chm/')).toBe('~');
    expect(terminalTabFolderLabel('/root')).toBe('~');
    expect(terminalTabFolderLabel('C:/Users/chm')).toBe('~');
    expect(terminalTabFolderLabel('C:\\Users\\chm')).toBe('~');
    expect(terminalTabFolderLabel('d:/users/chm')).toBe('~'); // drive/Users case-insensitive
    // Subdirectories of home keep their own name.
    expect(terminalTabFolderLabel('/home/chm/projects')).toBe('projects');
    expect(terminalTabFolderLabel('C:/Users/chm/Documents')).toBe('Documents');
  });

  it('honours an explicit homeDir by exact match over the shape rule', () => {
    expect(terminalTabFolderLabel('/srv/home', '/srv/home')).toBe('~');
    expect(terminalTabFolderLabel('E:\\home', 'E:/home')).toBe('~');
    expect(terminalTabFolderLabel('C:/Users/chm', 'C:/Users/chm')).toBe('~');
    // A different user's home-shaped path is not home when homeDir is known.
    expect(terminalTabFolderLabel('/home/other', '/home/chm')).toBe('other');
    expect(terminalTabFolderLabel('C:/Users/Public', 'C:/Users/chm')).toBe('Public');
    expect(terminalTabFolderLabel('C:/Users/other', 'C:/Users/chm')).toBe('other');
    expect(terminalTabFolderLabel('/root', '/home/chm')).toBe('root');
  });

  it('returns the root for a bare root path', () => {
    expect(terminalTabFolderLabel('/')).toBe('/');
    expect(terminalTabFolderLabel('C:/')).toBe('C:/');
  });

  it('rejects non-absolute and empty cwds', () => {
    expect(terminalTabFolderLabel('')).toBeNull();
    expect(terminalTabFolderLabel('   ')).toBeNull();
    expect(terminalTabFolderLabel('relative/dir')).toBeNull();
    expect(terminalTabFolderLabel('C:')).toBeNull();
    expect(terminalTabFolderLabel(null)).toBeNull();
    expect(terminalTabFolderLabel(42)).toBeNull();
  });
});

describe('dynamicTerminalTabName', () => {
  it('names a tab `shell:folder` (no space) using the shell base name', () => {
    expect(dynamicTerminalTabName('bash', {}, '/home/chm/projects')).toBe('bash:projects');
    expect(dynamicTerminalTabName('powershell', {}, 'C:/dev/AI')).toBe('powershell:AI');
    expect(dynamicTerminalTabName('wps', {}, 'C:/Users/chm')).toBe('windows powershell:~');
    expect(dynamicTerminalTabName('custom-1', { 'custom-1': 'Git Bash' }, '/work')).toBe('git bash:work');
    // No shell id at this pure-function level still falls back to
    // `Terminal`; App resolves the real default shell before calling.
    expect(dynamicTerminalTabName(undefined, {}, '/work')).toBe('Terminal:work');
  });

  it('renders the home folder as `~` with no space', () => {
    expect(dynamicTerminalTabName('bash', {}, '/home/chm')).toBe('bash:~');
    expect(dynamicTerminalTabName('powershell', {}, 'C:/Users/chm', 'C:/Users/chm')).toBe('powershell:~');
  });

  it('returns null without a usable cwd', () => {
    expect(dynamicTerminalTabName('bash', {}, '')).toBeNull();
    expect(dynamicTerminalTabName('bash', {}, null)).toBeNull();
    expect(dynamicTerminalTabName('bash', {}, 'relative')).toBeNull();
  });

  it('passes an explicit homeDir through to the folder label', () => {
    expect(dynamicTerminalTabName('powershell', {}, 'C:/Users/Public', 'C:/Users/chm')).toBe('powershell:Public');
    expect(dynamicTerminalTabName('powershell', {}, 'C:/Users/chm', 'C:/Users/chm')).toBe('powershell:~');
  });
});

describe('dynamicTabNameDecision', () => {
  it('allows renaming a tab that still wears its initial shell-based name', () => {
    expect(dynamicTabNameDecision('bash', undefined, 'bash')).toBe(true);
    expect(dynamicTabNameDecision('bash 2', undefined, 'bash')).toBe(true);
    expect(dynamicTabNameDecision('bash 12', undefined, 'bash')).toBe(true);
  });

  it('allows renaming a tab dynamic naming previously applied', () => {
    expect(dynamicTabNameDecision('bash:projects', 'bash:projects', 'bash')).toBe(true);
    expect(dynamicTabNameDecision('bash: projects', 'bash: projects', 'bash')).toBe(true);
    expect(dynamicTabNameDecision('bash:~', undefined, 'bash')).toBe(true);
  });

  it('migrates persisted auto names without a last-applied record', () => {
    // `lastAppliedName` is in-memory only; after a restart a tab still
    // wearing a machine-generated name must be recognised by shape so
    // it updates to the current format instead of sticking forever.
    expect(dynamicTabNameDecision('bash:Documents', undefined, 'bash')).toBe(true);
    expect(dynamicTabNameDecision('bash: ~', undefined, 'bash')).toBe(true);
    expect(dynamicTabNameDecision('Terminal: ~', undefined, 'bash')).toBe(true);
    expect(dynamicTerminalTabName('bash', {}, '/home/chm/Documents')).toBe('bash:Documents');
    // An explicit-shell tab keeps its own base; the legacy `Terminal`
    // shape still migrates when the resolved base is a real shell.
    expect(dynamicTabNameDecision('Terminal', undefined, 'powershell')).toBe(true);
    expect(dynamicTabNameDecision('Terminal 2', undefined, 'powershell')).toBe(true);
    expect(dynamicTabNameDecision('Terminal:Documents', undefined, 'powershell')).toBe(true);
  });

  it('never clobbers a genuine custom name', () => {
    expect(dynamicTabNameDecision('my work', 'bash:projects', 'bash')).toBe(false);
    expect(dynamicTabNameDecision('my work', undefined, 'bash')).toBe(false);
    expect(dynamicTabNameDecision('a long gibberish tab name the user typed', undefined, 'bash')).toBe(false);
    expect(dynamicTabNameDecision('other: folder', undefined, 'bash')).toBe(false);
    // A bare shell name for a different shell is not auto for this base
    // (and not the legacy Terminal shape either).
    expect(dynamicTabNameDecision('bash', 'bash:projects', 'zsh')).toBe(false);
    // Residual: a *live* user rename is protected by App's renamed-tab
    // set, not by this shape check — a persisted rename that exactly
    // matches an auto shape (e.g. `bash: other`) is indistinguishable
    // from a machine name and will be migrated.
    expect(dynamicTabNameDecision('bash: other', 'bash:projects', 'bash')).toBe(true);
  });

  it('rejects empty or non-string current names', () => {
    expect(dynamicTabNameDecision('', undefined, 'bash')).toBe(false);
    expect(dynamicTabNameDecision(null, undefined, 'bash')).toBe(false);
    expect(dynamicTabNameDecision(42, undefined, 'bash')).toBe(false);
    expect(dynamicTabNameDecision('bash:', undefined, 'bash')).toBe(false);
    expect(dynamicTabNameDecision('bash: ', undefined, 'bash')).toBe(false);
  });

  it('does not let a base prefix match a longer shell name', () => {
    expect(dynamicTabNameDecision('bashful 2', undefined, 'bash')).toBe(false);
    expect(dynamicTabNameDecision('bash 2x', undefined, 'bash')).toBe(false);
    expect(dynamicTabNameDecision('bashful:projects', undefined, 'bash')).toBe(false);
  });
});
