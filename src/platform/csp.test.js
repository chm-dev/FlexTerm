import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');

// Tauri adds a nonce to inline <style>/<script> elements and to the CSP; a
// nonce makes `'unsafe-inline'` ignored, blocking runtime style attributes
// (Monaco positions/theme, menu coordinates, banners).
describe('CSP asset invariants', () => {
  it('index.html has no inline <style> or inline <script>', () => {
    const html = read('../../index.html');
    expect(html).not.toMatch(/<style\b/i);
    const scripts = [...html.matchAll(/<script\b([^>]*)>/gi)].map((m) => m[1]);
    expect(scripts.length).toBeGreaterThan(0);
    expect(scripts.every((attrs) => /\bsrc\s*=/i.test(attrs))).toBe(true);
  });

  it('allows runtime style attributes in the Tauri CSP', () => {
    const conf = JSON.parse(read('../../src-tauri/tauri.conf.json'));
    const csp = conf.app?.security?.csp ?? '';
    expect(csp).not.toBeNull();
    expect(csp).toContain("style-src-attr 'unsafe-inline'");
  });
});
