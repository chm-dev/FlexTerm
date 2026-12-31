# FlexTerm static landing page

The public landing page for FlexTerm, kept in `site/` as plain static files:
no framework at runtime, no server, no external network requests. `README.md`
at the repository root is the source of truth for product facts; this page
condenses it and must not drift from it.

**Positioning (user requirement, 2026-12-31):** FlexTerm is a **QUAKE-like
console, exclusively and by default** — a drop-down workspace that appears
from the top of the screen. Quake is the default and only mode; there is no
normal-window mode. The root README carries the same positioning. Keep this in
the hero (eyebrow, lede and the lime-ruled “Quake console only” callout), the
demo section, the dock/overlay labels, the first feature card, metadata and
the footer. Prose says “quake-style console”; labels say “Quake
console”/“Console”; the old mode framing must not reappear.

**Tone (user requirement, 2026-12-31, rounds 3–4):** copy is short, plain and
technical, written from the user's perspective; no marketing or sales
language, hype or slogans. The round-2 slogans are gone (e.g. “Everything
lives…”, “Yours to configure”, “Monaco, beside the prompt”, “A console, not a
window”, “Real terminal emulation”, “Every shortcut, remappable.”, “Pull the
quake console down…”). Keep the Features heading as the plain “Features” (no
eyebrow), plain card titles (Quake console / Terminal / Editor / Spreadsheet /
Launch panel / Settings) and **one short, high-level sentence per card**.
Round 4 removed all keyboard shortcuts and library/stack details from Features
(no shortcut keys, no xterm.js / WebGL / Monaco / FortuneSheet / shell lists):
the cards describe each component in user-level terms, and the Quake console
card carries the default-and-only mode and the drag-to-tile statement.
“The product is the visual.” is a user-chosen scroll landmark and must stay
exactly as the Screenshots heading. Keep the technical facts (Alt+`, Ctrl+T,
shells, WebGL in release builds, etc.) on the rest of the page.

## Preview

```sh
python3 -m http.server 4173 -d site --bind 127.0.0.1
# open http://127.0.0.1:4173/
```

Any static file server works. Asset and link paths are relative so the folder
can be served from a subpath; there is no service worker, analytics, cookie,
or third-party request.

## Hosting

Published to GitHub Pages at <https://chm-dev.github.io/FlexTerm/> by
`.github/workflows/pages.yml` on pushes to `main` that change `site/` (or
manually with `workflow_dispatch`). The workflow copies the runtime files to
`_site` and leaves this README and the `demo/` build sources out of the
artifact. Canonical, OG and Twitter URLs point at the Pages URL; update them
if a custom domain replaces the default host.

## Layout

| Path | Contents |
|---|---|
| `index.html` | The page: hero, two quake-console demo sections (the second before Shortcuts) with static TRY IT annotations, features (six component cards, one sentence each), motion clip, screenshots, shortcuts, platforms, footer; also the empty `#demo-overlay` shell and the right-edge Console dock button |
| `assets/css/tokens.css` | Unmodified copy of `docs/icons/tokens.css` (the brand tokens) |
| `assets/css/site.css` | Page layout/components, overlay + dock, feature cards, font faces, responsive and reduced-motion rules |
| `assets/js/site.js` | Motion clip playback and the manual-only overlay controller (both demo buttons/dock open-close, focus/ARIA; no scroll handling) |
| `assets/demo/demo.js` · `demo.css` | **Generated** self-contained bundle for the interactive FlexLayout console (React 18 + flexlayout-react 0.7.15); committed so the site runs with plain static files |
| `assets/demo/THIRD-PARTY-NOTICES.txt` | MIT license texts for the bundled React/ReactDOM and flexlayout-react |
| `demo/src/demo.jsx` · `demo.css` · `demo/build.mjs` | Build sources for the demo bundle (not loaded by the page) |
| `assets/brand/` | Folded Prompt lockup (dark), mark, ambient icon — unmodified from `docs/icons/` |
| `assets/screenshots/` | The seven retaken screenshots from `docs/screenshots/`, unmodified |
| `assets/media/` | `drag-drop.{mp4,webm,gif}` + poster from `docs/media/`, unmodified |
| `assets/fonts/` | Geist + Geist Mono variable woff2 (Latin, Latin Extended) and their OFL license files |
| `favicon.ico`, `favicon-16/32/48.png`, `apple-touch-icon.png`, `icon-192/512.png`, `icon-maskable-512.png`, `og-image.png` | Web exports copied from `docs/icons/exports/` at the site root so the manifest and `<link>` tags resolve at any base path |
| `LICENSE` | Root MIT license, copied byte-identically; the footer “MIT License” link points here locally |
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
- **Positioning and tone:** FlexTerm is a quake-style console, by default and
  only. The hero says so in the eyebrow, lede and the lime-ruled callout
  (“Quake console only. Default and only mode — there is no normal-window
  mode”); the Features heading is simply “Features” and the first card is
  “Quake console”; the demo heading is “Quake console demo” under the
  “Interactive demo” eyebrow. The big button (“Open the console”) and the
  Console dock are on-page stand-ins for the app's global `Alt+\`` hotkey, not
  a separate mode. Metadata (title/description/OG/Twitter) carries the same
  positioning. All page copy follows the plain technical tone above.
- **Drop-down quake console:** the big `Alt+\`` keycap button in the demo
  section opens a fixed overlay that slides down from the top of the viewport
  (the page stays in place, as the app's console does). Nothing is rendered
  inline below the button. The overlay mounts a real **flexlayout-react**
  console with mock Terminal, Editor and Spreadsheet panes (static content,
  not xterm/Monaco/FortuneSheet). Tabs drag to reorder/move between tabsets,
  drag to an edge splits a tabset, splitters resize panes, tab close buttons
  close tabs, and the top bar has a **Launch** button, **Reset layout** and
  **Close**. Launch cards and shell chips add a tab on click; dragging a card
  past a 5px threshold hands off to FlexLayout's own drag engine, so dropping
  it on a pane edge adds and splits there (the same mechanism the app uses).
  The launch panel is a non-modal `role="dialog"`; clicking outside it or
  adding a component closes it, and Esc closes the whole overlay.
- **Right-edge Console dock:** a slim fixed button flush with the right edge
  of the layout viewport (`right: 0`), vertically centred (`top: 50%`,
  translateY(-50%)) at every scroll position (desktop only, hidden <960px). Only
  its left corners are rounded. It sits in the page's right margin, clear of
  the content column and the classic scrollbar (fixed `right: 0` resolves to
  `documentElement.clientWidth`). Its z-index is above the overlay so it stays
  clickable whenever the console is open (it overlays the console's right edge,
  as the user requested). Its label reads “Console” and changes to “Close” while
  open; its accessible name switches between “Open the quake console” and
  “Close the quake console”. Because the button is flush with the edge, its
  focus ring is inset (`outline-offset: -3px`) so the full blue ring stays
  visible.
- **TRY IT annotation:** a static `<p>` above the big button holds a lime
  “TRY IT” tag (ink text) and an inline SVG arrow pointing down-right at the
  button. The arrow is `aria-hidden="true"` and `focusable="false"`, has
  `pointer-events: none` and no animation; the text stays in the accessibility
  tree. It is not a button/link, sits above the button without covering its
  label, and hides with the demo below 960px.
- **Manual console controls:** the console opens only from the big button or
  the Console dock. Scrolling, anchor jumps and deep links never open, close or
  hide it. A manual open stays open until the button, dock, Close or Esc is
  used; it does not steal focus during page scrolling.
- **Repeated demo and backgrounds:** a second identical demo appears immediately
  before Keyboard shortcuts. Both buttons control the same overlay with separate
  IDs. Main section backgrounds alternate between the canvas and ink-1 shades,
  including the repeated demo and its neighbors.
- **Open Console tada:** while the console is closed and motion is allowed, the
  big button performs a pronounced scale-and-rotation wobble patterned after
  [animate.css `tada`](https://github.com/animate-css/animate.css/blob/main/animate.css).
  It repeats every five seconds with a short quiet pause, stops as soon as the
  console opens, and is disabled by reduced-motion preferences.
- **Terminal header:** the Launch button is centered in the opened console's
  top bar, aligned with the launch panel. The header and Launch button have a
  restrained lime glow; Reset layout and Close remain at the right edge.
- **No page keyboard shortcut:** the page does not listen for `Alt+\`` or
  `Ctrl+T`; those remain app shortcuts and are only shown as keycaps/copy.
  The page's own controls are real `<button>`s. When retracted, the overlay is
  `inert`, `aria-hidden="true"`, `visibility:hidden` and translated above the
  viewport, so none of its controls are tabbable. Manual open moves focus to the
  overlay's Close button; Esc / Close / dock return focus to the opener. The
  overlay is non-modal (`aria-modal="false"`); background page controls remain
  in the tab order while it is open.
- **Mobile / narrow (<960px):** the demo trigger, its TRY IT annotation, the
  overlay and the Console dock are hidden; the demo section keeps its copy and
  a note pointing at the shortcut list. All other content remains and there is
  no horizontal overflow.
- **Reduced motion:** under `prefers-reduced-motion: reduce`, animations and
  transitions are removed entirely (overlay opens/closes instantly, smooth
  scrolling is off), the TRY IT tag/arrow is static (it has no animation
  anyway), and the motion clip stays paused on its poster.
- **Motion clip:** `preload="metadata"`, poster, muted, loop, playsinline;
  script removes `autoplay` as a no-JS fallback and plays only while the clip
  is in view on wide, non-reduced-motion contexts. A visible Pause/Play button
  is always available. The clip (`docs/media` commit ea62dc0, copied
  byte-identically into `assets/media/`) starts on the two-pane Terminal |
  Editor workspace, opens the top-bar Launch panel, drags the Spreadsheet card
  to the bottom edge of the Editor tabset (bottom-half split preview), and
  drops to a three-pane layout: Terminal left, Editor above Spreadsheet on the
  right. The caption calls this a launcher drag/split — it is not a tab drag
  and the card is not dropped into a tab strip. If `docs/media/drag-drop.*` is
  replaced again, re-copy all four files and update the In-motion heading,
  lede, video `aria-label`, figcaption, bullets and this README.
- **Features (round 4):** the plain `Features` heading (no eyebrow), a one-line
  positioning lede (“FlexTerm runs only as a quake console; there is no
  normal-window mode.”) and six component cards in order — Quake console,
  Terminal, Editor, Spreadsheet, Launch panel, Settings — each a plain `<h3>`
  title (coloured dot, no slogan/kicker) plus **one short, high-level
  sentence**. No keyboard shortcuts and no library/stack names appear in this
  section: the Quake console card states the default-and-only mode and that
  tabs and launcher cards are dragged to tile the workspace; the other cards
  describe the component in user-level terms. The full shortcut table (15
  rows) stays outside the demo.

## QA checklist

Run the preview server, then check:

1. Asset requests all return 200 and stay on the local origin (DevTools →
   Network); no external fonts/scripts/images/analytics. `manifest`,
   `og-image.png`, favicons, fonts, demo bundle and media poster should load.
2. Manual demo: scroll through the page in both directions with the console
   closed; it must remain closed. Open it with the big button or Console dock,
   then scroll and confirm that it stays open until explicitly closed. The
   closed button has a tada-style wobble every five seconds and no animation
   while open or under reduced motion. Esc and Close return focus.
   The opened header has a centered Launch button with a subtle glow; Reset
   layout and Close remain at the right edge.
   The big “Open the console” button and the Console dock always toggle it.
   TRY IT is static text + an aria-hidden arrow
   above the button, not clickable, with no overlap on the button label.
   Clicking Launch shows Terminal/Editor/Spreadsheet cards and Bash/Zsh/Fish/Sh
   chips; clicking adds a tab; dragging a card to a pane edge splits; tab drag,
   tab close, splitter drag and Reset layout work.
3. Narrow viewport (<960px): demo trigger, TRY IT, overlay and dock hidden; no
   horizontal scroll at 1440 / 1280 / 1024 / 960 / 768 / 375. Check reduced
   motion: overlay instant, TRY IT static, clip on poster. At 1440/1280/1024/960
   the dock is flush to the right (`right == clientWidth`) and vertically
   centred; the TRY IT row sits above the button. At 959px the demo pieces are
   hidden.
4. Semantics: headings never skip, one h1, no duplicate ids, alt text, landmark
   regions, aria-controls/describedby targets, inert overlay when closed,
   keyboard focus rings (blue) on the big button, dock (inset, fully visible at
   the edge), overlay controls and launch cards; all internal anchors resolve.
   Hero says “Quake console only — Default and only mode — there is no
   normal-window mode”; the Features heading is “Features”; Screenshots heading
   is exactly “The product is the visual.”; six feature cards in order (Quake
   console, Terminal, Editor, Spreadsheet, Launch panel, Settings) each with
   one short sentence, no keyboard shortcuts and no library/stack names; DOM
   section order is hero → demo → Features → In motion → Screenshots →
   demo (repeat) → Shortcuts → Platforms, with alternating section backgrounds.
5. Metadata title/description/OG/Twitter/favicons/manifest/theme-color intact
   and plain/technical; they carry the quake console, default-and-only
   positioning; links point at the GitHub repo/README/docs and contain no
   Download CTA. The footer “MIT License” link is the local `LICENSE` file,
   returns 200 and hash-matches the root `LICENSE`. `grep -ri "quake[ ]mode"
   site/` should find nothing.
   Copy audit: the rendered page and metadata must not contain the round-2
   slogans (see Tone above), “Quake mode”, “One hotkey away”, “from anywhere”,
   “when summoned” or “stays hidden out of the way”. `site/README.md` is the
   only place those phrases may be quoted as forbidden examples.
6. In-motion: the clip shows a launcher card dragged from the top-bar Launch
   panel to the Editor tabset's bottom edge and split; the heading, lede, video
   `aria-label`, figcaption and bullets describe a launcher drag/split, not a
   tab drag or a tab-strip drop. Media copies hash-match `docs/media/`. The
   section sits between Features and Screenshots (before Screenshots).

Firefox 162 Marionette verification passed for scroll-invariant manual
controls, animation start/stop behavior, Escape/Close focus, narrow layouts,
centered Launch geometry, both repeated-demo trigger paths, and alternating
section backgrounds. Re-check these browser-dependent details after changing
the demo styles or controller.

## Deferred / handoff notes

- Links to `README.md`, `#readme`, `#install`, `#default-shortcuts` and the
  project README anchors assume `session/s14-readme-pages` merges to `main`
  (`README.md` is new on that branch). `LICENSE` is bundled at the site root
  (byte-identical copy of the root `LICENSE`) and the footer “MIT License”
  link points to `LICENSE` locally, so it works before merge and under any base
  path. `docs/linux.md`, `docs/ci.md` and `docs/icons/design-language.md` exist
  on `main` today.
- The Platform strip carries the current CI status from the README: CI is red
  at the Rust dependency-audit step (#83). Update or remove that sentence when
  the issue clears; re-check this page whenever the README changes.
- **In-motion media:** `site/assets/media/` mirrors `docs/media/` at commit
  ea62dc0 (the launcher card dragged from the top-bar panel to the Editor
  tabset's bottom edge to split it). After any media change, verify
  byte-identical hashes and update the heading, caption, alt and this README
  together; never pair a tab-drag caption with this clip.
- FlexLayout's tab/close/splitter UI is pointer-driven (library tabs are divs);
  all demo-level controls (Launcher, cards, shell chips, Reset, Close, dock,
  big button) are real buttons. Keyboard users can add panes and reset the
  layout; closing individual tabs and resizing splitters use the mouse.
- Fonts are self-hosted under the SIL Open Font License 1.1; license texts
  ship in `assets/fonts/`. Screenshots, clip and brand assets are unmodified
  copies from `docs/`; replace them there and re-copy, never edit the copies.
