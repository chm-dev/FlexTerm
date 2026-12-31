# FlexTerm logo research — issue #17

**Final selection (2026-12-30):** the **Folded Prompt** mark and the
**Geist Sans SemiBold 600** wordmark. The mark, lockups, tokens, brand board
and web exports are the usable kit; rejected and alternative material is in
[archive/](archive/).

![FlexTerm brand board](brand-board.png)

- **Icon:** [flexterm-icon.svg](flexterm-icon.svg) · [1024 PNG](flexterm-icon-1024.png) · [512 PNG](flexterm-icon-512.png) · [monochrome](flexterm-icon-mono.svg)
- **Ambient option:** [ambient SVG](flexterm-icon-ambient.svg) · [1024 PNG](flexterm-icon-ambient-1024.png) — dark hero surfaces only
- **Lockups:** [light](flexterm-lockup-light.svg) · [dark](flexterm-lockup-dark.svg)
- **Words and values:** [design language](design-language.md) · [tokens.css](tokens.css) · [tokens.json](tokens.json)
- **Web icons:** [favicon](exports/favicon.ico), [PWA icons](exports/icon-192.png), [OG image](exports/og-image.png), [manifest](exports/site.webmanifest)

The top-level README and the static landing page (S14, branch
`session/s14-readme-pages`) use the kit and lockups; the Tauri/OS icon set
remains a follow-up.

## The final identity

| Part | Decision |
|---|---|
| **Mark** | **Folded Prompt** — a lifted ink page (`#151517`) with a lime folded corner, a light `>` and a blue cursor |
| **Wordmark** | **Geist Sans SemiBold 600** — the app’s existing sans face, outlined in the lockups |
| **Colour** | Ink `#0B0B0C` / tile `#151517`; lime `#C9F45A`; blue `#7AA2FF`; paper `#EDEDF0`; hairline `#252529` |
| **Edge** | The page carries a clipped 12-unit rim in lime → paper → blue; an optional ambient variant adds a soft lime/blue glow for dark heroes |
| **Mono** | Geist Mono is the code/terminal typeface and the monochrome icon is a separate asset; the mono *wordmark* is archived |
| **Source** | Four vector concepts were explored from issue #17; the complete shortlist is recorded below |

The first selected mark used an ink-1 page (`#0B0B0C`) with no edge. On the
app’s black/ink backgrounds the page silhouette disappeared; the final mark
lifts the page to ink-3 (`#151517`) and adds the gradient rim. All icon,
lockup, export and board renders were regenerated after that change. The
ambient glow is a separate option for dark hero art, not part of the core
icon or favicon.

Usage belongs in [design-language.md](design-language.md); this file is the
research record and asset index.

## Research context

FlexTerm is a “flexible terminal emulator with drag-and-drop layout”
([package.json](../../package.json#L4)): terminal, editor and spreadsheet
surfaces are tiled and rearranged. The mark should therefore say three things:
terminal, flexible, and the current app’s visual language.

The palette comes from the app
([app.scss](../../src/scss/app.scss#L24-L35)) and no new colour was introduced.
The in-app brand is a white prompt tile with an ink `>_` glyph
([pov-visual-redesign.md](../pov-visual-redesign.md#L148-L153)); the old OS
icon is still a cyan `>` on dark
([app-icon.png](../../src-tauri/app-icon.png)). The Folded Prompt keeps the
prompt pair from the in-app tile and gives the OS-level mark its own flexible
page silhouette.

### Outside constraints

- Microsoft’s app-icon guidance asks for simple, universal marks and says an
  icon “should illustrate your app in a singular element using simple forms”
  ([App icons](https://learn.microsoft.com/en-us/windows/apps/design/iconography/app-icons),
  accessed 2026-12-30). It also recommends vector artwork for sharp scaling
  ([Icons in Windows apps](https://learn.microsoft.com/en-us/windows/apps/develop/ui/controls/icons),
  accessed 2026-12-30). Every asset here is a hand-built SVG; the PNGs are
  rendered from those sources.
- The public 2019 Windows Terminal icon thread is process evidence: the
  proposal supplied a simplified small/taskbar icon separately from a fuller
  Start-tile icon, and the discussion raised making the icon work on both dark
  and light backgrounds
  ([microsoft/terminal#910](https://github.com/microsoft/terminal/issues/910),
  opened 2019-05-20). Microsoft was developing its own final icon; the thread
  is used as context for small/large treatment, not as a template.
- The folded-corner page is the deliberate differentiator: a prompt tile alone
  is generic, and a terminal window with tabs is the Windows Terminal
  silhouette. The fold adds the flexible-page idea without adding UI detail.

### Name collision

“FlexTerm” is already used by unrelated products:
[FlexTerm](https://www.flexterm.com/) (port/terminal simulation) and
[Flex Terminal Emulator](https://userguide.myflexterm.com/AboutFlexTerminalEmulator.html)
(mainframe terminal emulation). Both use wordmarks; their marks were reviewed
only to avoid obvious overlap. If this app is distributed publicly under the
same name, it needs an independent name/trademark check. The artwork here is
original.

## Candidate record

| Candidate | Terminal read | Flex / layout read | Distinctiveness | 16 px | Outcome |
|---|---|---|---|---|---|
| **A — Prompt Tile** | Strong | Weak | Low — a rework of the old icon | Strong | Explored; too incremental |
| **B — Tiled F** | Medium | Strong | Medium | Medium — the cursor is small | Explored; weaker terminal read |
| **C — Folded Prompt** | Strong | Medium — the fold suggests a flexible page | High | Strong | **Selected** |
| **D — Split-Pane Prompt** | Strong | Strong — the panes are the layout | High | Good | Runner-up, archived |

- **A · Prompt Tile.** Lime `>` and blue cursor in the old dark tile. Legible
  and familiar, but it says only “terminal”, not “FlexTerm”.
- **B · Tiled F.** An F assembled from panes, with a small cursor block. The F
  read arrives first and the terminal cue is secondary; the cursor is also the
  first thing lost small.
- **C · Folded Prompt.** A rounded terminal page with a lime folded corner and
  a centred `>_`. Fewest parts and the cleanest 16 px read. A bottom-right fold
  was tried and rejected because it collided with the cursor; top-right keeps
  the two ideas apart. The prompt/cursor pair was tightened after review.
- **D · Split-Pane Prompt.** Three unequal panes with an active lime prompt
  pane and a cursor in a paper pane. It told the tiled-layout story most
  literally and was the initial favourite; C was kept as the simpler
  alternate. The final decision was C as the single mark for its universal
  read and cleaner scale. D remains the runner-up.

**Wordmark study.** Geist Mono and Geist Sans — the two faces the app already
ships — were tested against the same icon at the same cap height. Geist Mono
was the earlier recommendation because of its terminal-native rhythm; the
final decision is **Geist Sans SemiBold**, for a quieter, more direct brand
name. The Geist Mono lockups are retained in
[archive/wordmark-geist-mono/](archive/wordmark-geist-mono/). No serif face
remains in the kit.

**Method.** The concepts were produced in this agent session as vector
assets; no external image-generation or stock-art service was used. Vector
geometry was chosen because the mark has to survive at 16 px, sit on a
transparent tile and produce a clean one-colour outline.

## Archive

Everything not part of the final kit is under [archive/](archive/):

- [logo-research-board.png](archive/logo-research-board.png) — the earlier
  research board showing D and the Mono/Sans wordmark study.
- [explored/](archive/explored/) — A Prompt Tile, B Tiled F and the D
  runner-up.
- [wordmark-geist-mono/](archive/wordmark-geist-mono/) — the rejected Geist
  Mono lockups.
- [archive/README.md](archive/README.md) — short map of the archived material.

Assets still in this folder are the selected kit: final icon and lockups, the
monochrome icon, the brand board, design-language guide, tokens, web exports
and this research note.

## Sources

- [chm-dev/FlexTerm#17 — Research a new logo with a bigger AI model](https://github.com/chm-dev/FlexTerm/issues/17)
- [Microsoft Learn — App icons](https://learn.microsoft.com/en-us/windows/apps/design/iconography/app-icons) (accessed 2026-12-30)
- [Microsoft Learn — Icons in Windows apps](https://learn.microsoft.com/en-us/windows/apps/develop/ui/controls/icons) (accessed 2026-12-30)
- [microsoft/terminal#910 — New Terminal app icon design](https://github.com/microsoft/terminal/issues/910) (opened 2019-05-20; fetched 2026-12-30)
- [FlexTerm (flexterm.com)](https://www.flexterm.com/) and
  [Flex Terminal Emulator](https://userguide.myflexterm.com/AboutFlexTerminalEmulator.html) — existing-name context, accessed 2026-12-30
- [Geist font project](https://github.com/vercel/geist-font) — Geist and Geist
  Mono; the app ships both via `@fontsource-variable` 5.2.8 under the SIL Open
  Font License 1.1.

Local evidence: [app.scss](../../src/scss/app.scss#L24-L35),
[pov-visual-redesign.md](../pov-visual-redesign.md#L148-L153),
[app-icon.png](../../src-tauri/app-icon.png), and
[package.json](../../package.json#L4).

## Still to do

1. Generate the Tauri/OS icon set from
   [flexterm-icon.svg](flexterm-icon.svg) and replace the old cyan icon.
2. ~~Build the top-level README (#18) and the static landing page (#22) using
   [design-language.md](design-language.md), the lockups and
   [exports/](exports/)~~ — done in S14 (#86), handed over on branch
   `session/s14-readme-pages`, awaiting user acceptance.
3. Resolve the FlexTerm name collision before public distribution.

Issue #17 is closed and its project item is Done.
