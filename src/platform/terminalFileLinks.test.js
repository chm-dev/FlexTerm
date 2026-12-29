import { describe, expect, it } from 'vitest';
import {
  findFileLinks,
  parseFileLinkText,
  resolveFileLinkPath,
} from './terminalFileLinks.js';

describe('parseFileLinkText', () => {
  it('accepts absolute, drive, UNC and relative paths', () => {
    expect(parseFileLinkText('/home/u/src/main.rs')).toEqual({ path: '/home/u/src/main.rs', line: null });
    expect(parseFileLinkText('C:\\Users\\u\\main.rs')).toEqual({ path: 'C:\\Users\\u\\main.rs', line: null });
    expect(parseFileLinkText('C:/Users/u/main.rs')).toEqual({ path: 'C:/Users/u/main.rs', line: null });
    expect(parseFileLinkText('\\\\server\\share\\f.txt')).toEqual({ path: '\\\\server\\share\\f.txt', line: null });
    expect(parseFileLinkText('./local.rs')).toEqual({ path: './local.rs', line: null });
    expect(parseFileLinkText('../up/x.rs')).toEqual({ path: '../up/x.rs', line: null });
    expect(parseFileLinkText('~/notes.md')).toEqual({ path: '~/notes.md', line: null });
    expect(parseFileLinkText('src/main.rs')).toEqual({ path: 'src/main.rs', line: null });
    expect(parseFileLinkText('notes.txt')).toEqual({ path: 'notes.txt', line: null });
  });

  it('strips :line and :line:col suffixes, keeping the line', () => {
    expect(parseFileLinkText('src/main.rs:42')).toEqual({ path: 'src/main.rs', line: 42 });
    expect(parseFileLinkText('src/main.rs:42:3')).toEqual({ path: 'src/main.rs', line: 42 });
    expect(parseFileLinkText('C:/x/main.rs:42')).toEqual({ path: 'C:/x/main.rs', line: 42 });
    expect(parseFileLinkText('main.rs:0')).toBeNull();
  });

  it('trims surrounding brackets and trailing punctuation', () => {
    expect(parseFileLinkText('(src/main.rs,)')).toEqual({ path: 'src/main.rs', line: null });
    expect(parseFileLinkText('"./x.rs"')).toEqual({ path: './x.rs', line: null });
    expect(parseFileLinkText('notes.txt.')).toEqual({ path: 'notes.txt', line: null });
  });

  it('rejects URLs, bare words, numbers and bare separators', () => {
    expect(parseFileLinkText('https://example.com/x.rs')).toBeNull();
    expect(parseFileLinkText('hello')).toBeNull();
    expect(parseFileLinkText('1/2')).toBeNull();
    expect(parseFileLinkText('a/b')).toBeNull();
    expect(parseFileLinkText('v1.2')).toBeNull();
    expect(parseFileLinkText('C:')).toBeNull();
    expect(parseFileLinkText('')).toBeNull();
    expect(parseFileLinkText(null)).toBeNull();
  });
});

describe('findFileLinks', () => {
  it('returns column ranges for matches in a buffer line', () => {
    const line = '  src/main.rs:42  and  notes.txt';
    const links = findFileLinks(line);
    expect(links).toHaveLength(2);
    expect(links[0]).toMatchObject({ start: 2, end: 16, path: 'src/main.rs', line: 42 });
    expect(links[1]).toMatchObject({ path: 'notes.txt', line: null });
  });

  it('returns [] for lines with no candidates', () => {
    expect(findFileLinks('hello world, nothing here')).toEqual([]);
    expect(findFileLinks('')).toEqual([]);
  });

  it('keeps quoted paths with spaces as one token', () => {
    const links = findFileLinks(`open 'my file.txt:12' and "src/my file.rs:3" now`);
    expect(links).toHaveLength(2);
    expect(links[0]).toMatchObject({ text: `'my file.txt:12'`, path: 'my file.txt', line: 12 });
    expect(links[1]).toMatchObject({ path: 'src/my file.rs', line: 3 });
    expect(resolveFileLinkPath(links[0], '/home/u/proj')).toBe('/home/u/proj/my file.txt');
  });

  it('handles quoted absolute paths and punctuation inside the quotes', () => {
    const links = findFileLinks(`see '/home/u/my file (v2).txt:4'`);
    expect(links).toHaveLength(1);
    expect(links[0]).toMatchObject({ path: '/home/u/my file (v2).txt', line: 4 });
  });

  it('handles an unmatched opening quote', () => {
    expect(findFileLinks(`open 'my file.txt:12`)).toHaveLength(1);
    expect(findFileLinks(`open 'my file.txt:12`)[0]).toMatchObject({ path: 'my file.txt', line: 12 });
  });
});

describe('resolveFileLinkPath', () => {
  it('keeps absolute paths as-is', () => {
    expect(resolveFileLinkPath({ path: '/home/u/x.rs' }, '/other')).toBe('/home/u/x.rs');
    expect(resolveFileLinkPath({ path: 'C:\\Users\\u\\x.rs' }, '/other')).toBe('C:\\Users\\u\\x.rs');
  });

  it('joins relative paths onto the terminal cwd', () => {
    expect(resolveFileLinkPath({ path: 'src/main.rs' }, '/home/u/proj')).toBe('/home/u/proj/src/main.rs');
    expect(resolveFileLinkPath({ path: './x.rs' }, '/home/u/proj')).toBe('/home/u/proj/./x.rs');
    expect(resolveFileLinkPath({ path: 'x.rs' }, null)).toBeNull();
    expect(resolveFileLinkPath({ path: 'x.rs' }, '')).toBeNull();
  });

  it('expands ~ from the cwd leading segments', () => {
    expect(resolveFileLinkPath({ path: '~/notes.md' }, '/home/u/proj')).toBe('/home/u/notes.md');
    expect(resolveFileLinkPath({ path: '~\\notes.md' }, 'C:\\Users\\u\\proj')).toBe('C:\\Users\\u\\notes.md');
  });
});
