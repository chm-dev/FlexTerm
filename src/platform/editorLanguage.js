// Extension → Monaco language id; shared by load and dropdown so every
// mapped id is selectable. Unknown extensions map to nothing.

export const EXT_LANGUAGE_MAP = {
  rs: 'rust',
  js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'javascript',
  ts: 'typescript', tsx: 'typescript',
  json: 'json', md: 'markdown', markdown: 'markdown',
  py: 'python', toml: 'ini', ini: 'ini', cfg: 'ini',
  yaml: 'yaml', yml: 'yaml',
  html: 'html', htm: 'html', css: 'css', scss: 'scss',
  xml: 'xml', sql: 'sql', php: 'php', go: 'go', java: 'java',
  c: 'c', h: 'c', cpp: 'cpp', cxx: 'cpp', cc: 'cpp', hpp: 'cpp',
  cs: 'csharp', sh: 'shell', bash: 'shell',
  // Monaco registers `bat`/`powershell`; unmapped .bat/.cmd fell to plaintext.
  bat: 'bat', cmd: 'bat',
  ps1: 'powershell', psm1: 'powershell', psd1: 'powershell',
};

// Language id from the last dot-segment, or undefined if none.
export function languageForFileName(name) {
  if (!name || typeof name !== 'string') return undefined;
  const parts = name.split('.');
  if (parts.length < 2) return undefined;
  const ext = parts[parts.length - 1].toLowerCase();
  return EXT_LANGUAGE_MAP[ext];
}

// Curated dropdown order, independent of the map so adding a mapping
// never reshuffles it. `plaintext` stays: the unknown-extension fallback.
const BASE_EDITOR_LANGUAGES = [
  'javascript', 'typescript', 'python', 'java', 'csharp', 'cpp', 'c',
  'html', 'css', 'json', 'xml', 'markdown', 'sql', 'php', 'go', 'rust',
  'plaintext', 'ini', 'yaml', 'shell', 'scss',
];

// Base list, then any mapped id not already present, so a restored tab's
// extension-derived language always has a matching <option>.
export function editorLanguageOptions() {
  const options = [...BASE_EDITOR_LANGUAGES];
  for (const id of Object.values(EXT_LANGUAGE_MAP)) {
    if (!options.includes(id)) options.push(id);
  }
  return options;
}
