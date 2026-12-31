# FlexTerm static landing page

The public landing page for FlexTerm, kept in `site/` as plain static files:
no framework, no build step, no external network requests. `README.md` at the
repository root is the source of truth for product facts; this page condenses
it and must not drift from it.

## Preview

```sh
python3 -m http.server 4173 -d site --bind 127.0.0.1
# open http://127.0.0.1:4173/
```

Any static file server works. All asset paths are relative so the folder can
be served from a subpath; there is no service worker, analytics, cookie, or
third-party request.

## Layout

| Path | Contents |
|---|---|
| `index.html` | The whole page: hero, quake demo, features, screenshots, motion clip, shortcuts, platforms, footer |
| `assets/css/tokens.css` | Unmodified copy of `docs/icons/tokens.css` (the brand tokens) |
| `assets/css/site.css` | Page layout/components, font faces, responsive and reduced-motion rules |
| `assets/js/site.js` | Demo toggle (click / `Alt+\`` / `Esc`, focus) and motion-clip playback |
| `assets/brand/` | Folded Prompt lockup (dark), mark, ambient icon — unmodified from `docs/icons/` |
| `assets/screenshots/` | The seven retaken screenshots from `docs/screenshots/`, unmodified |
| `assets/media/` | `drag-drop.{mp4,webm,gif}` + poster from `docs/media/` (commit e323980), unmodified |
| `assets/fonts/` | Geist + Geist Mono variable woff2 (Latin, Latin Extended) and their OFL license files |
| `favicon.ico`, `favicon-16/32/48.png`, `apple-touch-icon.png`, `icon-192/512.png`, `icon-maskable-512.png`, `og-image.png` | Web exports copied from `docs/icons/exports/` at the site root so the manifest and `<link>` tags resolve at any base path |
| `site.webmanifest` | Copied from the kit with relative `start_url`, `scope`, and icon paths |

## Design and interaction notes

- Quiet Studio/Folded Prompt: ink canvas, lime for the single primary action
  and the quake trigger, blue for links/focus, hairlines, Geist/Geist Mono,
  real app screenshots as the visual. The folded corner appears once, on the
  demo window. Links and focus rings stay blue; not every button is lime.
- **Quake demo:** the `Alt+\`` keycap is a real `<button>` with
  `aria-expanded`/`aria-controls`; click or `Alt+\`` reveals a static
  terminal + editor workspace built from real HTML text. `Esc` or the Close
  button closes it and returns focus to the trigger. `Alt+\`` is ignored
  while typing in an editable element. It only opens when the trigger is
  visible (≥960 px); window managers may reserve the hotkey, so the button is
  the guaranteed path. The 15-shortcut table stays outside the demo. With
  JavaScript off, the trigger is hidden and a `<noscript>` note points to the
  shortcuts.
- **Motion clip:** the drag-drop clip is lazy: `preload="metadata"`, a poster,
  and intersection-driven play. It never autoplays for
  `prefers-reduced-motion: reduce`, narrow viewports (≤700 px), or Save-Data;
  those visitors get the poster and can press **Play clip**. A visible
  Pause/Play button is always available (WCAG 2.2.2). The caption describes
  the real result: the Terminal tab joins `app.ts` in one tabbed pane above
  the spreadsheet — not a three-pane split.
- **Mobile:** at ≤959 px the demo trigger/stage are hidden and a short note
  points to the shortcuts and hero workspace; all other content remains. Tested
  at 1440, 1280, 1024, 768 and 375 px with no horizontal overflow.
- **Reduced motion:** animations, transitions and smooth scrolling are
  disabled; the demo appears without its entrance animation; the clip stays
  paused on its poster.

## QA checklist

Run the preview server and check:

1. Asset requests all return 200 and stay on the local origin (DevTools →
   Network); there are no external fonts, scripts, images, or analytics.
2. Demo: click and `Alt+\`` open it; the trigger reads `aria-expanded="true"`;
   `Esc`, `Alt+\`` and the Close button close it; focus moves to the stage on
   open and back to the trigger on close; a blue focus ring is visible after
   keyboard use.
3. Buttons/links: all anchors resolve or point at the GitHub repository;
   heading order, landmarks, alt text and table headers are present.
4. Clip: plays when scrolled into view on a wide desktop; Pause/Play works;
   with reduced motion (or at ≤700 px) it stays paused on the poster.
5. Viewports: 1440 / 1280 / 1024 / 768 / 375 — no horizontal scroll; the demo
   is hidden below 960 px.

Checked in headless Firefox (1440 × 1200, 390 × 900 renders) and headless
Vivaldi/Chromium (DOM, interaction, overflow and network audits). One
environment quirk: this Vivaldi build defaults to form-controls-only Tab
order, so the skip link was verified as first in the DOM, focusable and
revealed on focus rather than through a simulated Tab press.

## Deferred / handoff notes

- **Hosting is deferred.** No GitHub Pages workflow, custom domain, canonical
  URL or `og:url` was added. `og:image`/`twitter:image` are relative for now;
  make them absolute (and add `og:url`) once the final host URL exists.
- Links to `README.md`, `LICENSE`, `#readme`, `#install`, `#default-shortcuts`
  and the project README anchors assume `session/s14-readme-pages` merges to
  `main` (`README.md` and `LICENSE` are new on that branch). `docs/linux.md`,
  `docs/ci.md` and `docs/icons/design-language.md` exist on `main` today.
- The Platform strip carries the current CI status from the README: CI is red
  at the Rust dependency-audit step (#83). Update or remove that sentence
  when the issue clears; re-check this page whenever the README changes.
- Screenshots and clip are the curated sources; do not edit the copies in
  `site/assets/` without replacing them from `docs/screenshots/` /
  `docs/media/` (the originals are canonical).
- Fonts are self-hosted under the SIL Open Font License 1.1; license texts
  ship in `assets/fonts/`.
