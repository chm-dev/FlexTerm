// Extension map, file-name helper, and dropdown option list
// (every mapped id must be selectable).

import { describe, it, expect } from 'vitest';
import { EXT_LANGUAGE_MAP, languageForFileName, editorLanguageOptions } from './editorLanguage';

describe('languageForFileName', () => {
  it('maps known extensions to their Monaco language id', () => {
    expect(languageForFileName('main.rs')).toBe('rust');
    expect(languageForFileName('app.js')).toBe('javascript');
    expect(languageForFileName('component.tsx')).toBe('typescript');
    expect(languageForFileName('notes.md')).toBe('markdown');
    expect(languageForFileName('config.toml')).toBe('ini');
    expect(languageForFileName('script.ps1')).toBe('powershell');
    expect(languageForFileName('style.scss')).toBe('scss');
  });

  it('maps Windows batch and PowerShell scripts', () => {
    // Monaco registers `bat` for .bat/.cmd and `powershell` for .ps1/.psm1/.psd1.
    expect(languageForFileName('build.bat')).toBe('bat');
    expect(languageForFileName('start-mistral.cmd')).toBe('bat');
    expect(languageForFileName('BUILD.BAT')).toBe('bat');
    expect(languageForFileName('run.CMD')).toBe('bat');
    expect(languageForFileName('deploy.ps1')).toBe('powershell');
    expect(languageForFileName('module.psm1')).toBe('powershell');
    expect(languageForFileName('profile.psd1')).toBe('powershell');
  });

  it('resolves restored file-backed tabs for batch and cmd files', () => {
    // `.bat`/`.cmd` map to `bat`, not plaintext.
    expect(languageForFileName('C:\\Users\\chm2\\Desktop\\qwen4_fast.bat')).toBe('bat');
    expect(languageForFileName('C:\\Temp\\ninfer-nemochonk-3090\\start-mistral.cmd')).toBe('bat');
  });

  it('is case-insensitive on the extension', () => {
    expect(languageForFileName('Main.RS')).toBe('rust');
    expect(languageForFileName('APP.JS')).toBe('javascript');
    expect(languageForFileName('Data.YAML')).toBe('yaml');
  });

  it('uses the last dot-segment for multi-extension names', () => {
    expect(languageForFileName('data.backup.json')).toBe('json');
    expect(languageForFileName('archive.tar.gz')).toBeUndefined(); // gz not mapped
  });

  it('returns undefined for unknown extensions', () => {
    expect(languageForFileName('file.xyz')).toBeUndefined();
    expect(languageForFileName('image.png')).toBeUndefined();
    expect(languageForFileName('notes.txt')).toBeUndefined(); // plaintext is the default
  });

  it('returns undefined when there is no extension', () => {
    expect(languageForFileName('README')).toBeUndefined();
    expect(languageForFileName('makefile')).toBeUndefined();
  });

  it('returns undefined for empty / non-string input', () => {
    expect(languageForFileName('')).toBeUndefined();
    expect(languageForFileName(null)).toBeUndefined();
    expect(languageForFileName(undefined)).toBeUndefined();
    expect(languageForFileName(42)).toBeUndefined();
  });

  it('handles a full path (uses the file-name segment)', () => {
    expect(languageForFileName('C:/dev/project/src/main.rs')).toBe('rust');
    expect(languageForFileName('C:/Users/test/notes.txt')).toBeUndefined();
  });
});

describe('EXT_LANGUAGE_MAP', () => {
  it('is a non-empty object of extension → language pairs', () => {
    expect(typeof EXT_LANGUAGE_MAP).toBe('object');
    expect(Object.keys(EXT_LANGUAGE_MAP).length).toBeGreaterThan(0);
    expect(EXT_LANGUAGE_MAP.rs).toBe('rust');
    expect(EXT_LANGUAGE_MAP.js).toBe('javascript');
  });

  it('carries the bug-8 batch / PowerShell mappings', () => {
    expect(EXT_LANGUAGE_MAP.bat).toBe('bat');
    expect(EXT_LANGUAGE_MAP.cmd).toBe('bat');
    expect(EXT_LANGUAGE_MAP.ps1).toBe('powershell');
    expect(EXT_LANGUAGE_MAP.psm1).toBe('powershell');
    expect(EXT_LANGUAGE_MAP.psd1).toBe('powershell');
  });
});

describe('editorLanguageOptions', () => {
  it('contains every language id the extension map can produce', () => {
    // A restored tab's language must always be a selectable option.
    const options = editorLanguageOptions();
    for (const id of Object.values(EXT_LANGUAGE_MAP)) {
      expect(options).toContain(id);
    }
  });

  it('offers the bug-8 languages explicitly', () => {
    const options = editorLanguageOptions();
    expect(options).toContain('bat');
    expect(options).toContain('powershell');
  });

  it('keeps the curated base list, plaintext included', () => {
    const options = editorLanguageOptions();
    for (const id of [
      'javascript', 'typescript', 'python', 'java', 'csharp', 'cpp', 'c',
      'html', 'css', 'json', 'xml', 'markdown', 'sql', 'php', 'go', 'rust',
      'plaintext', 'ini', 'yaml', 'shell', 'scss',
    ]) {
      expect(options).toContain(id);
    }
  });

  it('is de-duplicated and keeps the base order first', () => {
    const options = editorLanguageOptions();
    expect(new Set(options).size).toBe(options.length);
    expect(options.slice(0, 3)).toEqual(['javascript', 'typescript', 'python']);
    // Appended ids come after the base block.
    expect(options.indexOf('bat')).toBeGreaterThan(20);
    expect(options.indexOf('powershell')).toBeGreaterThan(20);
  });

  it('returns a fresh array each call (no shared mutable state)', () => {
    const a = editorLanguageOptions();
    const b = editorLanguageOptions();
    expect(a).not.toBe(b);
    expect(a).toEqual(b);
  });
});
