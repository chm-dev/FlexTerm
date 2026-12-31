# FlexTerm static landing page

The public landing page for FlexTerm, kept in `site/` as plain static files:
no framework at runtime, no server, no external network requests. `README.md`
at the repository root is the source of truth for product facts; this page
condenses it and must not drift from it.

## Preview

```sh
python3 -m http.server 4173 -d site --bind 127.0.0.1
# open http://127.0.0.1:4173/
```

Any static file server works. Asset and link paths are relative so the folder
can be served from a subpath; there is no service worker, analytics, cookie,
or third-party request.

## Layout

| Path | Contents |
|---|---|
| `index.html` | The page: hero, quake demo section, features, screenshots, motion clip, shortcuts, platforms, footer; also the empty `#demo-overlay` shell and the right-side dock button |
| `assets/css/tokens.css` | Unmodified copy of `docs/icons/tokens.css` (the brand tokens) |
| `assets/css/site.css` | Page layout/components, overlay + dock, feature bullets, font faces, responsive and reduced-motion rules |
| `assets/js/site.js` | Motion clip playback and the overlay controller (open/close, right dock, scroll auto-open/auto-hide, focus/ARIA) |
| `assets/demo/demo.js` · `demo.css` | **Generated** self-contained bundle for the interactive FlexLayout workspace (React 18 + flexlayout-react 0.7.15); committed so the site runs with plain static files |
| `assets/demo/THIRD-PARTY-NOTICES.txt` | MIT license texts for the bundled React/ReactDOM and flexlayout-react |
| `demo/src/demo.jsx` · `demo.css` · `demo/build.mjs` | Build sources for the demo bundle (not loaded by the page) |
| `assets/brand/` | Folded Prompt lockup (dark), mark, ambient icon — unmodified from `docs/icons/` |
| `assets/screenshots/` | The seven retaken screenshots from `docs/screenshots/`, unmodified |
| `assets/media/` | `drag-drop.{mp4,webm,gif}` + poster from `docs/media/`, unmodified |
| `assets/fonts/` | Geist + Geist Mono variable woff2 (Latin, Latin Extended) and their OFL license files |
| `favicon.ico`, `favicon-16/32/48.png`, `apple-touch-icon.png`, `icon-192/512.png`, `icon-maskable-512.png`, `og-image.png` | Web exports copied from `docs/icons/exports/` at the site root so the manifest and `<link>` tags resolve at any base path |
| `site.webmanifest` | Copied from the kit with relative `start_url`, `scope`, and icon paths |

### Rebuilding the demo bundle

The page loads only `assets/demo/demo.js` and `assets/demo/demo.css`; Node,
React and esbuild are needed only when editing `demo/src/`:

```sh
node site/demo/build.mjs
```

This uses the repository's existing `node_modules` (React 18, flexlayout-react
0.7.15, esbuild) and writes the two files above. The bundle is an IIFE
(`esbuild` bundle + minify, `process.env.NODE_ENV=production`); nothing at
runtime fetches a package or a CDN. Keep `THIRD-PARTY-NOTICES.txt` if you
upgrade those dependencies.

## Design and interaction notes

- Quiet Studio/Folded Prompt: ink canvas, lime for the primary CTA and the
  launch button, blue for links/focus, hairlines, Geist/Geist Mono, real app
  screenshots as the visual. The folded corner is no longer used in the page
  composition; the brand mark/ambient assets only come from the kit.
- **Drop-down quake workspace:** the big `Alt+\`` keycap button in the demo
  section opens a fixed overlay that slides down from the top of the viewport
  (the page stays in place, as the app's quake window does). Nothing is rendered
  inline below the button. The overlay mounts a real **flexlayout-react**
  workspace with mock Terminal, Editor and Spreadsheet panes (static content,
  not xterm/Monaco/FortuneSheet). Tabs drag to reorder/move between tabsets,
  drag to an edge splits a tabset, splitters resize panes, tab close buttons
  close tabs, and the top bar has a **Launch** button, **Reset layout** and
  **Close**. Launch cards and shell chips add a tab on click; dragging a card
  past a 5px threshold hands off to FlexLayout's own drag engine, so dropping
  it on a pane edge adds and splits there (the same mechanism the app uses).
  The launch panel is a non-modal `role="dialog"`; clicking outside it or
  adding a component closes it, and Esc closes the whole overlay.
- **Right-side dock:** a slim fixed button at the bottom-right edge (desktop
  only) toggles the same overlay at any scroll position. It sits in the page's
  right margin, clear of the scrollbar, and moves below the overlay when the
  overlay is open so it does not cover the workspace.
- **Auto open/hide thresholds (wide screens, ≥960px):**
  - open when the `#demo` section top reaches **62% of the viewport height**
    (after at least 24px of scrolling);
  - auto-hide when the `#features` section top reaches the overlay's bottom
    edge + 24px, so Features is revealed as soon as the overlay would cover it;
  - a manual open (big button / dock) stays open until closed or toggled;
  - a manual close disarms auto-open until the demo section is back below the
    62% line + a 48px gap (closing while already above that line leaves
    auto-open armed);
  - auto-open never moves focus into the overlay.
  At 1440×900 this is roughly: open by scroll≈220px, auto-hide by scroll≈550px.
- **No page keyboard shortcut:** the page does not listen for `Alt+\`` or
  `Ctrl+T`; those remain app shortcuts and are only shown as keycaps/copy.
  The page's own controls are real `<button>`s. When retracted, the overlay is
  `inert`, `aria-hidden="true"`, `visibility:hidden` and translated above the
  viewport, so none of its controls are tabbable. Manual open moves focus to the
  overlay's Close button; Esc / Close / dock return focus to the opener. The
  overlay is non-modal (`aria-modal="false"`); background page controls remain
  in the tab order while it is open.
- **Mobile / narrow (<960px):** the demo trigger, overlay and right dock are
  hidden; the demo section keeps its copy and a note pointing at the shortcut
  list. All other content remains and there is no horizontal overflow.
- **Reduced motion:** under `prefers-reduced-motion: reduce`, animations and
  transitions are removed entirely (overlay opens/closes instantly, smooth
  scrolling is off) and the motion clip stays paused on its poster.
- **Motion clip:** `preload="metadata"`, poster, muted, loop, playsinline;
  script removes `autoplay` as a no-JS fallback and plays only while the clip
  is in view on wide, non-reduced-motion contexts. A visible Pause/Play button
  is always available. The current caption describes the current
  `docs/media` recording (the Terminal tab dragged into the editor's tab strip;
  the layout retiles into a tabbed pane above the spreadsheet). If
  `docs/media/drag-drop.*` is replaced with the launcher-card → split-tabset
  recording, copy all four files and update the In-motion heading, lede, video
  `aria-label`, figcaption, bullet copy and this README.
- **Features:** six groups, each a short heading plus 2–4 bullet points with
  bold lead-ins and 1–2 sentence descriptions; facts are condensed from the
  README. The full shortcut table (15 rows) stays outside the demo.

## QA checklist

Run the preview server, then check:

1. Asset requests all return 200 and stay on the local origin (DevTools →
   Network); no external fonts/scripts/images/analytics. `manifest`,
   `og-image.png`, favicons, fonts, demo bundle and media poster should load.
2. Demo: the big button opens the drop-down overlay from the top, updates
   `aria-expanded`, moves focus to Close; Esc and Close close it and return
   focus. The dock toggles it from any scroll position. Scrolling into `#demo`
   auto-opens without stealing focus; scrolling past it retracts an auto-opened
   overlay; manual opens stay. Clicking Launch shows Terminal/Editor/Spreadsheet
   cards and Bash/Zsh/Fish/Sh chips; clicking adds a tab; dragging a card to a
   pane edge splits; tab drag, tab close, splitter drag and Reset layout work.
3. Narrow viewport (<960px): demo trigger/overlay/dock hidden; no horizontal
   scroll at 1440 / 1280 / 1024 / 960 / 768 / 375. Check reduced motion: overlay
   instant, clip on poster.
4. Semantics: headings never skip, one h1, no duplicate ids, alt text, landmark
   regions, aria-controls/describedby targets, inert overlay when closed,
   keyboard focus rings (blue) on the big button, dock, overlay controls and
   launch cards; all internal anchors resolve.
5. Metadata title/description/OG/Twitter/favicons/manifest/theme-color intact;
   links point at the GitHub repo/README/docs and contain no Download CTA.

Checked with headless Firefox renders (1440×1200 desktop, 390×900 mobile, the
opened overlay and the Features section) and a raw CDP/Chromium audit
(interaction, launcher, drag/split/resize, auto thresholds, focus, overflow,
ARIA, network); the launcher panel itself was inspected in a Chromium capture. The Vivaldi
build used for CDP defaults to form-controls-only Tab order, so skip-link and
link focus were verified by focus behaviour/semantics rather than a simulated
Tab press; Vivaldi's `captureBeyondViewport` screenshots also tile incorrectly
on fixed/transformed layers, so visual sign-off uses Firefox renders.

## Deferred / handoff notes

- **Hosting is deferred.** No GitHub Pages workflow, custom domain, canonical
  URL or `og:url` was added. `og:image`/`twitter:image` are relative for now;
  make them absolute (and add `og:url`) once the final host URL exists.
- Links to `README.md`, `LICENSE`, `#readme`, `#install`, `#default-shortcuts`
  and the project README anchors assume `session/s14-readme-pages` merges to
  `main` (`README.md` and `LICENSE` are new on that branch). `docs/linux.md`,
  `docs/ci.md` and `docs/icons/design-language.md` exist on `main` today.
- The Platform strip carries the current CI status from the README: CI is red
  at the Rust dependency-audit step (#83). Update or remove that sentence when
  the issue clears; re-check this page whenever the README changes.
- **In-motion media:** `site/assets/media/` mirrors the current `docs/media/`
  recording. If task-9's launcher→split clip lands after this page commit,
  re-copy the four files and update the caption/alt/heading as described above
  (and keep README.md in sync).
- FlexLayout's tab/close/splitter UI is pointer-driven (library tabs are divs);
  all demo-level controls (Launcher, cards, shell chips, Reset, Close, dock,
  big button) are real buttons. Keyboard users can add panes and reset the
  layout; closing individual tabs and resizing splitters use the mouse.
- Fonts are self-hosted under the SIL Open Font License 1.1; license texts
  ship in `assets/fonts/`. Screenshots, clip and brand assets are unmodified
  copies from `docs/`; replace them there and re-copy, never edit the copies.
