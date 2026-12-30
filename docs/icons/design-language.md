# FlexTerm design language

Final identity, 2026-12-30: **Folded Prompt** mark + **Geist Sans SemiBold**
wordmark. This is the working brand kit for the README and landing page.
Research history and rejected directions are in [README.md](README.md) and
[archive/](archive/).

![FlexTerm brand board](brand-board.png)

## Quick start

| Need | Use |
|---|---|
| README hero | [flexterm-lockup-light.svg](flexterm-lockup-light.svg) / [flexterm-lockup-dark.svg](flexterm-lockup-dark.svg) |
| App / favicon icon | [flexterm-icon.svg](flexterm-icon.svg), plus [exports/](exports/) |
| Dark hero with glow | [flexterm-icon-ambient.svg](flexterm-icon-ambient.svg) / [1024 PNG](flexterm-icon-ambient-1024.png) |
| Monochrome contexts | [flexterm-icon-mono.svg](flexterm-icon-mono.svg) |
| Colour / type / spacing values | [tokens.css](tokens.css) or [tokens.json](tokens.json) |
| Landing-page icons | [exports/favicon.ico](exports/favicon.ico), [exports/icon-192.png](exports/icon-192.png), [exports/icon-512.png](exports/icon-512.png), [exports/icon-maskable-512.png](exports/icon-maskable-512.png) |
| Social preview | [exports/og-image.png](exports/og-image.png) |
| Visual overview | [brand-board.png](brand-board.png) |

The icon, wordmark and font stack are all already in the repository — no new
typeface is required.

## 1. Logo

### The mark

The Folded Prompt is a lifted ink terminal page with a lime folded corner,
a light paper-coloured `>` and a blue cursor. It is one idea: the fold is the
“flex” cue, the `>_` is the terminal cue.

- Source: [flexterm-icon.svg](flexterm-icon.svg) — 512 × 512 viewBox.
- Page `#151517` (ink-3); lime fold `#C9F45A`; paper prompt `#EDEDF0`; blue
  cursor `#7AA2FF`.
- A clipped 12-unit rim runs from lime at the top-left, through paper, to
  blue at the bottom-right. It is part of the mark, not an added effect.
- The page tile’s corner radius is 104/512 of the width (20.3 %).
- Minimum height: **16 px**. The full-colour mark is the default; at small
  sizes it is still one clear page shape, not a miniature UI.
- The mark has its own lifted ink tile. It can sit on black, light or
  mid-tone backgrounds without a second plate. Keep the transparent margin
  around it. The lifted tile and rim are what make the page silhouette
  readable on ink and black.

**Clear space:** leave at least 20/512 of the icon width (3.9 %) clear around
the icon. The lockups already include padding.

### Lockups

The horizontal lockup is the default brand signature. It is 1024 × 256 and
has a 4:1 aspect ratio.

- On dark or mid-tone surfaces:
  [flexterm-lockup-dark.svg](flexterm-lockup-dark.svg) ·
  [1024 PNG](flexterm-lockup-dark-1024.png)
- On light surfaces:
  [flexterm-lockup-light.svg](flexterm-lockup-light.svg) ·
  [1024 PNG](flexterm-lockup-light-1024.png)
- Wordmark: **Geist Sans SemiBold 600**, outlined in the SVGs. For live text
  use `font-family: var(--ft-font-sans); font-weight: 600; letter-spacing: 0;`
  and the string `FlexTerm` — capital F, capital T.
- Do **not** use Geist Mono for the wordmark. Mono is the code/terminal
  texture; the brand name is the sans face. The archived mono lockups are
  kept only as history.
- Do not go below roughly 200 px lockup width on screen; under that use the
  icon alone. The icon itself works down to 16 px.

### Ambient variant (dark hero only)

[flexterm-icon-ambient.svg](flexterm-icon-ambient.svg) ·
[1024 PNG](flexterm-icon-ambient-1024.png)

This is the same mark with a soft radial lime/blue glow behind it, on a
640 × 640 viewBox with 64 units of transparent padding. Use it where a dark
hero or landing section needs more presence. Keep the padding; do not crop
it back to the 512 icon bounds, and do not use it for favicons or small
README sections. The clean icon and lockups remain the default.

### Don’t

- Don’t stretch, rotate, mirror, crop or outline the mark.
- Don’t recolour the page, rim, fold, prompt or cursor separately, and don’t
  replace the rim with a flat colour.
- Don’t add extra glows, bevels, drop shadows or an extra container to the
  core icon. Use the ambient variant deliberately on a dark surface.
- Don’t retype or restyle the wordmark in a lockup; use the outlined SVG.
- Don’t put the logo over busy photography without a clean ink or paper
  surface behind it.

## 2. Colour

The palette is the app’s existing palette, not a new brand palette. Values
are in [tokens.css](tokens.css) as `--ft-*` variables.

| Role | Value | Use |
|---|---|---|
| Ink | `#0B0B0C` | default canvas and dark surfaces |
| Icon tile | `#151517` | lifted page fill; keeps the mark visible on ink / black |
| Paper | `#EDEDF0` | primary text, light surfaces, prompt |
| Secondary text | `#9B9BA3` | supporting copy |
| Tertiary text | `#6D6D76` | meta / disabled-adjacent labels |
| Lime accent | `#C9F45A` | live / selected, primary CTA, the fold |
| Lime strong | `#DCFF77` | hover / emphasis on lime |
| Blue | `#7AA2FF` | links, interaction, terminal, focus |
| Rim | `#252529` | hairline borders on dark surfaces |
| Danger / warning | `#FF8179` / `#E6B36A` | app status only; not decoration |
| Type accents | blue / amber / violet | terminal / editor / spreadsheet, respectively |

Rules of thumb:

- **Ink is the default.** Lime is a signal, not a background wash. Keep
  paragraphs in paper or secondary text, never lime.
- **Lime is the primary action.** A primary button can be lime with
  `--ft-accent-ink` text. Blue is for links, focus, secondary interactive
  emphasis and terminal-related visuals.
- **Use the content accents for their content.** Blue/amber/violet map to
  terminal/editor/spreadsheet; they are not a general rainbow.
- Soft accents (`--ft-accent-soft`, `--ft-blue-soft`) are for large, quiet
  surfaces or glows, not for body copy.

## 3. Typography

Both families are shipped by the app:

- **Geist** (`Geist Variable`) — the brand name, display/headings and UI.
- **Geist Mono** (`Geist Mono Variable`) — code, commands, prompts, micro
  labels and technical metadata. It gives the terminal texture; it is not the
  wordmark.

| Role | Face | Weight | Notes |
|---|---|---|---|
| Wordmark | Geist | 600 | Outlined in lockups; use the files |
| Display / H1 | Geist | 600 | tight tracking, short lines |
| H2 / H3 | Geist | 600 | tracking between `-0.03em` and `-0.02em` |
| Body | Geist | 400 | comfortable line height, secondary text for support |
| Micro label | Geist Mono | 500 | uppercase, ~0.12–0.15em tracking |
| Code / prompt | Geist Mono | 400–500 | command snippets, terminal UI |

Landing-page scale suggestions, starting from the app’s density:

| Step | Size / line-height | Tracking |
|---|---|---|
| Display | 44–64 px / 1.02–1.06 | `-0.045em` |
| H1 | 32–44 px / 1.05–1.1 | `-0.035em` |
| H2 | 24–32 px / 1.12–1.18 | `-0.03em` |
| H3 | 18–24 px / 1.2–1.25 | `-0.02em` |
| Body | 16–18 px / 1.5–1.6 | 0 |
| Small | 13–14 px / 1.45–1.5 | 0 |
| Eyebrow / label | 11–12 px / 1.4 | `0.12–0.15em`, uppercase |

Use the sans face for the brand and nearly all copy. Reserve mono for actual
code, shell-adjacent details and small labels; long prose in mono undermines
both the hierarchy and the brand.

## 4. Shape, surfaces and layout

The visual system is an ink studio: flat dark surfaces, one bright accent,
hairline borders and generous space.

- **Surfaces:** canvas `#080809`, surface `#101012`, raised surface
  `#151517`. The differences are quiet; use borders and spacing more than
  heavy shadows.
- **Hairlines:** `#252529` / `rgba(255,255,255,0.11)`. Use 1 px borders on
  cards and image frames; avoid thick decorative outlines.
- **Radii:** `8 / 10 / 16 / 24 / 28 px` tokens; the mark’s tile follows its
  own 20.3 % ratio. Larger cards can use 24–28 px; controls use 10 px.
- **The folded corner** is the ownable motif. Use it once in a composition
  (for example, a card or hero visual), not on every element. It should feel
  like the page is flexible, not like a sticky note.
- **The prompt pair** (`>_`) can appear as a small terminal ornament or
  code cue. It should not be used as a second logo.
- **Lime/blue light** can appear as a very soft ambient glow behind a hero or
  an image, echoing the app’s duotone edge. Do not use full neon gradients as
  fills for buttons or cards.
- **Imagery:** dark app screenshots, crisp 1 px rims and rounded corners.
  Avoid glossy 3D renders, generic AI illustrations and stock terminal
  photos. The product is the visual.
- **Spacing:** use the 4/8/12/16/24/32/48/64 scale; 72 px desktop side
  padding and 24 px mobile gutters are sensible starting points. Cap content
  at a readable measure; the 1200–1280 px range suits the hero.
- **Controls:** primary action = lime fill with ink text; secondary = ink /
  transparent with a rim and paper text; links = blue. Keep a visible blue
  focus ring. Do not make every button lime.

## 5. README header

Use the light/dark pair so GitHub’s theme picks the right wordmark. The
paths below assume a README at the repository root; adjust if relocated.

```html
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/icons/flexterm-lockup-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="docs/icons/flexterm-lockup-light.svg">
  <img src="docs/icons/flexterm-lockup-light.svg" alt="FlexTerm" width="360" height="90">
</picture>
```

Use the icon alone in small README badges; do not shrink the full lockup
below ~200 px. The SVGs already carry the wordmark, so no font load is needed
for that image.

## 6. Landing page setup

Put the contents of [exports/](exports/) at the site root (or update the
manifest and links to match your asset path). The icon filenames intentionally
match the manifest entries.

```html
<link rel="icon" href="/favicon.ico" sizes="any">
<link rel="icon" type="image/png" sizes="16x16" href="/favicon-16.png">
<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png">
<link rel="icon" type="image/png" sizes="48x48" href="/favicon-48.png">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="manifest" href="/site.webmanifest">
<meta name="theme-color" content="#0B0B0C">

<meta property="og:title" content="FlexTerm">
<meta property="og:description" content="Flexible terminal emulator with drag-and-drop layout">
<meta property="og:image" content="/og-image.png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:image" content="/og-image.png">
```

- `site.webmanifest` declares 192/512 icons plus a maskable 512. The maskable
  and Apple touch icons use a paper field so the ink page and folded corner
  remain readable on a home screen.
- Use `/og-image.png` (1200 × 630, dark surface, selected lockup) as the
  social preview.
- Copy [tokens.css](tokens.css) into the site stylesheet or import it before
  your own styles. Load Geist and Geist Mono from the app’s existing
  `@fontsource-variable` packages rather than introducing a second font source.
- For a dark hero only, the ambient icon can sit beside live wordmark text or
  as a focal element; keep its 640 px canvas padding. Otherwise use the clean
  lockups.
- If the lockup sits in HTML rather than an `<img>`, keep the 4:1 ratio
  (`width` and `height` attributes) to avoid layout shift.

## 7. Accessibility

- Use `alt="FlexTerm"` for the brand image; use the product name in a link’s
  accessible name, not redundant “logo” copy.
- Icon-only controls need an accessible label; the favicon/exports have
  transparent margins but no embedded text.
- Paper on ink, lime on ink and blue on ink are the high-contrast pairings.
  Do not put lime body text on paper or blue body text on lime.
- Keep the blue focus ring visible; avoid removing outlines.
- If you echo the app’s glow or motion, respect `prefers-reduced-motion`.
- The SVGs include `<title>`/`<desc>`; keep them if you embed or edit them.

## 8. Asset map

| Path | What it is |
|---|---|
| [flexterm-icon.svg](flexterm-icon.svg) | Selected mark, SVG source |
| [flexterm-icon-1024.png](flexterm-icon-1024.png) · [512](flexterm-icon-512.png) | Raster previews |
| [flexterm-icon-ambient.svg](flexterm-icon-ambient.svg) · [1024 PNG](flexterm-icon-ambient-1024.png) | Optional dark-hero mark with soft glow |
| [flexterm-icon-mono.svg](flexterm-icon-mono.svg) | One-colour outline; uses `currentColor` |
| [flexterm-lockup-light.svg](flexterm-lockup-light.svg) · [dark](flexterm-lockup-dark.svg) | Final Geist Sans lockups |
| [brand-board.png](brand-board.png) | Brand-kit overview for review and onboarding |
| [tokens.css](tokens.css) · [tokens.json](tokens.json) | Machine-readable tokens |
| [exports/](exports/) | Favicon, Apple touch, PWA/maskable icons, manifest, OG image |
| [archive/](archive/) | Earlier directions and the Geist Mono lockup comparison |
| [README.md](README.md) | Final decision, research record and sources |

Original artwork created for issue #17. Geist and Geist Mono are distributed
under the SIL Open Font License 1.1 via the app’s existing font packages.
