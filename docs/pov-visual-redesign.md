# POV prototype — Quiet Studio (launch panel + spreadsheet cut)

**Branch:** `pov/visual-redesign-deepseek2` (from `main`)

**Type:** ad-hoc visual/interactive prototype, not a production feature.

> **Historical prototype record.** This describes the
> `pov/visual-redesign-deepseek2` prototype cut, not current `main`. The
> launch panel has since changed: the close X is gone, the settings gear
> is in the header, and the halo was removed in favour of a rotating
> border glow — see [HANDOFF.md](../HANDOFF.md).

This cut returns the top bar to its real job. After reviewing the original app
and the other redesign branches, the command-pill/command-deck treatment was
removed. The top bar is once again a **transient launch panel** for creating
terminals, editors, spreadsheets and shell terminals, summoned with `Ctrl+T`.
The workspace already owns the whole window; the panel floats over it and
never reserves a layout row. The colourful glow from the deleted command
button is reused around the launch panel itself.

This iteration also brings the spreadsheet surface up to the same bar: the
default sheet follows the theme, the formatting toolbar is back in one compact
row, and chosen cell colours now render as chosen (see §5).

![Workspace with the launch panel hidden](pov-screenshots/01-workspace.png)

## 0. What the top bar is actually for

The original `TopBar` on `main` is a focused launcher, not a persistent
toolbar or a command/search surface:

- It is rendered only while `isTopBarVisible` is true, and that state starts
  **hidden** (`useState(false)`). The panel is an absolutely-positioned overlay;
  the layout underneath keeps the full window height.
- `Ctrl+T` shows it and `TopBar` focuses its root on mount. Root focus is what
  arms the single-key chords in `App`: `T` terminal, `E` editor, `S`
  spreadsheet, `D` split, `O` settings, `P` command palette. Chords work while
  the bar holds focus; `Escape` hides it and restores focus to the previous
  component.
- Its entries are the workspace launchers: **Terminal**, **Editor** and
  **Spreadsheet** buttons, one button per detected shell, and a Settings gear.
  Buttons report `mousedown` to `App`, which gates a FlexLayout mouse drag
  (`startDeferredDrag`): slow/no movement is a click-to-add, movement is a
  drag-to-place/split. This is why the entries matter: they are the only
  mouse-driven creation surface.
- The command palette is a separate surface with its own shortcut
  (`Ctrl+Shift+P`); the original top bar had no command field and no tab
  switcher. The fresh-install help text likewise tells the user to use
  `Ctrl+T` for the top bar and to drag top-bar buttons to rearrange the layout.

In short: **the top bar is the launcher; the command palette is the command
surface.** The previous POV cut had that inverted.

### What the other branches contributed

- `pov/visual-redesign` itself is at the shared base commit and carries the
  inspiration images; the redesign commits live on the sibling branches.
- `redesign/workbench-prototype` has the **launch panel** used as the main
  inspiration here: a centred floating panel with a brand header, three add
  cards with coloured type glyphs, shell chips, shortcut keycaps and a clear
  close affordance. It also adds a bottom status dock, tab-strip `+` buttons
  and quick actions.
- `pov/visual-redesign-glimmer` has a compact dock with brand + add group +
  Shell popover + Quick actions + hide + gear, keeping the top bar hidden by
  default and adding status-bar quick actions.

The workbench direction is right: the top bar should present the things you
launch, with clear labels and short chord hints. It was a little over the top
for this cut — 820 px wide, card drag grips, a two-part section label, a
header instruction, Split/Commands/Settings actions and the whole status-dock
ecosystem around it. This cut keeps the launch panel's main ideas and removes
the extras.

## 1. What changed in these passes

| Change | Result |
|---|---|
| **Removed the Command pill and command deck** | No collapsed launcher button, no search field, no active-tab picker, no layout popover or tab counts in the top bar. |
| **Restored the launcher** | The panel has Terminal / Editor / Spreadsheet cards, shell chips, a Settings gear and a close button. Click adds; drag places; `T/E/S/D/P/O` chords work while the panel holds focus. |
| **Restored the original invocation** | The launch panel is hidden on startup and shown by `Ctrl+T`; the command palette command is now **Toggle launch panel**. A click outside, leaving focus, the `X`, `Escape`, or a successful add dismisses it. |
| **Toned down the workbench reference** | 820 px → **600 px**; no Split / Commands actions; no drag-grip icons or visible descriptions; no add-section label, header instruction or hint; no bottom status dock or tab-strip `+` buttons; no backdrop blur; solid ink surface. |
| **Reused the glow** | The duotone halo and lime→blue rim now wrap the launch panel. Type glyphs add small terminal-blue / editor-amber / spreadsheet-violet accents. The glow remains the panel's only aura. |
| **Kept the second-pass colour work** | Compact 34 px tab strip, faint splitter, Tokyo Night editor syntax, blue interactive accents and the two-role accent system are unchanged. |
| **Removed old top-bar code** | `CommandLauncher.jsx`, the old top-bar command/tab-picker/layout UI, `ShellButton.jsx` and `shell-button.scss` are gone. |
| **Spreadsheet base follows the theme** | Native ink-dark cell, grid and header rendering replaces the previous filtered-canvas treatment. Geist 11 pt is the default cell font; row/column labels use Geist Mono 10 px. Bottom-bar zoom, sheet tabs and add controls are readable on ink. |
| **Restored the sheet formatting strip** | A compact 34 px toolbar brings back number format, font size, bold/italic/underline, font/fill colour, borders, merge and horizontal alignment; alignment folds into More at the 606 px pane. The formula bar remains hidden. |
| **Fixed colour formatting** | The root cause was a global invert/hue-rotate/contrast/brightness/**grayscale** filter on the sheet canvas: chosen red fills arrived gray/white and every hue was destroyed. The filter is gone; the dark base now comes from FortuneSheet's own render hooks, and stored cell colours are preserved exactly. Default text auto-contrasts on light fills, and the colour-picker popup is themed. |
| **Final shell polish** | The workspace is flush to the window top and sides, with an 8 px transparent bottom inset and 8 px bottom radii; it has no outer fill or border. The Tauri window is transparent (no opaque window/webview background), so the desktop shows through the bottom inset and corners. A `0 2px 4px` shadow fits inside the inset. |

## 2. Design system

### Palette

| Token | Value | Use |
|---|---|---|
| `--ink-0` | `#080809` | app background, shell |
| `--ink-1` | `#0b0b0c` | workspace, tab bars, terminal/editor |
| `--ink-2` | `#101012` | raised fields, menu surfaces |
| `--ink-3` | `#151517` | selected tabs, hover rows |
| `--line` | `rgba(255,255,255,.065)` | default hairline |
| `--line-strong` | `rgba(255,255,255,.11)` | borders on hover, popover edges |
| `--text-primary` | `#ededf0` | primary text |
| `--text-secondary` | `#9b9ba3` | labels, secondary state |
| `--text-tertiary` | `#6d6d76` | meta, disabled |
| `--accent` / `--accent-soft` | `#c9f45a` / 10% | primary signal · **live** |
| `--accent-2` / `--accent-2-soft` | `#7aa2ff` / 10% | secondary signal · **interactive** |
| `--type-terminal` | `#7aa2ff` | launch-card terminal glyph |
| `--type-editor` | `#e6b36a` | launch-card editor glyph |
| `--type-spreadsheet` | `#b497ff` | launch-card spreadsheet glyph |

**Role split.** Lime means the thing is live or current: the brand's
local-workspace lamp, HST-on, the settings Auto-saved dot, the selected layout
check, and the left end of the launch panel's gradient rim. Blue means
interactive or chosen: focus rings, selected tab icons, palette selection,
settings rail/eyebrow, shell-chip hover icons and the right end of the rim.
The `--type-*` tokens are content-type accents used only on the launch cards;
they are not chrome signals.

Surfaces remain ink-dark. Both accents appear as hairline edges, small fills
and 8–10% tints — never a large painted panel. The launch panel is the one
place where the two signals meet in a glow.

### Type

- **UI:** Geist Variable, bundled locally (`@fontsource-variable/geist`).
- **Machine/command surfaces:** Geist Mono Variable, bundled locally;
  `wght-italic.css` is imported for editor comments.
- No runtime network fonts. Terminal text still uses the user's font setting;
  fresh installs default to the bundled Geist Mono.
- UI labels are 11–12 px; micro-labels are 8.5–9.5 px uppercase mono. The
  launch-panel body uses normal case; the only label left is the small
  `SHELLS` grouping word.

### Shape, border, depth

- Launch panel, menus and modal use 10–16 px radii; the workspace uses only
  bottom 8 px radii.
- The workspace is flush to the window top and sides, with an **8 px
  transparent bottom inset**; the launch panel adds no layout height.
- Launch panel: 600 px × ~144 px, a solid ink surface with a 1 px duotone rim,
  a soft outer shadow and a blurred glow behind it. No frosted backdrop.
- The editor and spreadsheet remain the loud surfaces; everything else is
  quiet.

### Icons

- [Lucide](https://lucide.dev/) via `lucide-react`: terminal, editor,
  spreadsheet, shell, settings, close, history, folder, save, etc.
- The brand mark is a white prompt tile with an ink `>_` glyph (reused in
  Settings). The live-workspace lamp sits on its corner.
- Launch-card glyphs are 16 px line icons in 28 px tinted tiles; shell chips
  use a 13 px terminal glyph.
- The OS/tray icon is unchanged.

## 3. Launch panel

![The launch panel open over the workspace](pov-screenshots/02-launch-panel.png)

![Launch panel detail](pov-screenshots/03-launch-panel-detail.png)

### Composition

1. **Header** — prompt tile + live lamp and `FlexTerm`; a quiet close `X` at
   the right. No title, instruction or subtitle.
2. **Cards** — **Terminal**, **Editor** and **Spreadsheet**, each with a tinted
   glyph tile, the label and the `T` / `E` / `S` chord keycap. The one-line
   descriptions survive only as tooltip/accessible text.
3. **Shells row** — a small `SHELLS` grouping word and one chip per available shell, with a
   small terminal glyph. Click opens a terminal with that shell; drag places
   it (splits). A Settings gear sits at the far right. If no shells are
   detected, a short fallback message is shown.
4. **Behaviour** — the panel is hidden by default. `Ctrl+T` shows and focuses
   it; a click outside, focus leaving the panel, `Esc`, the `X`, or a
   successful add closes it.

The panel is an absolute overlay. It may cover the middle of the workspace
while it is open; it disappears immediately after a launch, and the layout
beneath never moves.

### Interactions

| Interaction | Behaviour |
|---|---|
| `Ctrl+T` (hidden) | Shows the launch panel; its root is focused so chords are armed. |
| `Ctrl+T` (open) | Hides the panel and restores the previously focused component. |
| Click a card | Adds that component to the active tabset and dismisses the panel. |
| Drag a card to a pane/edge | FlexLayout places or splits it there; on drop the panel dismisses. |
| Click a shell chip | Opens a terminal with that shell in the active tabset and dismisses the panel. |
| Drag a shell chip | Places/splits a terminal with that shell; on drop the panel dismisses. |
| `T` / `E` / `S` while the panel has focus | Add terminal / editor / spreadsheet. The panel dismisses. |
| `D` / `P` / `O` while the panel has focus | Split terminal / open the command palette / open Settings. |
| `Enter` / `Space` on a focused card or chip | Same as clicking it (keyboard path skips the drag gate). |
| Click the Settings gear | Opens Settings and dismisses the panel. |
| Close `X` | Hides the panel and restores the previous focus. |
| `Esc` | First call closes any focused submenu (none here); otherwise hides the panel and restores focus. |
| Click outside; focus leaves | Dismisses the panel; focus stays wherever the user went. |
| Add via a chord or a card | The new tab takes focus; the panel closes behind it. |

### Deliberate omissions from the workbench reference

- No **Split**, **Commands** or second **Settings** action in a bottom rail. The
  command palette remains `Ctrl+Shift+P`; Settings remains `Ctrl+,` or the
  gear; split remains a terminal action and chord.
- No drag-grip icons on cards and no visible descriptions. The card tooltip and grab cursor carry the drag affordance.
- No tab-strip `+` buttons and no status-dock "Add panel" button in this cut.
- No header instruction, add-section label, subtitle or hint. The tiny
  monospace labels on the cards are shortcuts, not prose.
- No status-bar redesign; the existing HST / path / mode line stays.
- No command field, tab switcher, layout preview, tab counts or Local pill in
  the top bar. Those belonged to the command-deck experiment, not the top bar.

## 4. Workspace chrome

- The workspace is flush to the window top and window sides, with only an
  **8 px bottom inset** and **8 px bottom radii**. It has no outer fill or
  border; its child surfaces render directly. The native window is transparent
  (`transparent(true)` with no opaque window/webview background) and the
  `html` / `body` / `.app` backgrounds are transparent, so the desktop shows
  through the bottom inset and rounded corners. Its shadow is reduced to
  `0 2px 4px` so it fits inside the 8 px inset. On Windows,
  `.no_redirection_bitmap(true)` is set to avoid the known transparent-window
  white flash.
- FlexLayout defaults: **34 px tab strip**, **6 px splitter**. The splitter is
  a whisper (`rgba(255,255,255,.02)`, hover `.06`, blue while dragging).
- Tabs are 26 px pills, vertically centred with 4 px above and below; outer
  and inner strip padding is 2 px, tab margin 2 px, tab padding
  `0 6px 0 8px`. The strip has no extra top border.
- Selected tab: lime→blue tint over ink, hairline edge, bright text and a
  secondary-blue icon. Inactive tabs are muted with no fill.
- Tab toolbar glyphs are thin Lucide icons in 23 px targets. The status bar is
  29 px monochrome with the usual HST, folder, path and right-hand context.

## 5. Component surfaces

### Terminal

- 12 px inner ring, default dark surface `#0b0b0c` / `#d6d6da`; other theme
  presets remain.
- Search capsule, context menu icons and HST control are unchanged except the
  blue focus accent.
- Shells are normal terminal PTYs; nothing about shell launching is mocked.

### Editor

![Editor syntax is colourful; chrome is ink-dark](pov-screenshots/01-workspace.png)

- Monaco uses a Tokyo Night–style syntax palette:

  | Token | Colour |
  |---|---|
  | comment | `#606a93`, italic |
  | keyword | `#bb9af7` |
  | string | `#9ece6a` |
  | number / constant | `#ff9e64` |
  | type / class | `#e0af68` |
  | function | `#7aa2f7` |
  | variable / parameter | `#f7768e` |
  | operator / escape | `#89ddff` |
  | identifier | `#c0caf5` |
  | delimiter | `#9aa5ce` |

- Cursor is lime, the active line number is blue, selection is blue-tinted.
- Geist Mono, 22 px line height, 14/18 px padding, subtle line highlight and
  neutral scrollbars.

### Spreadsheet

- The default sheet follows the theme. Cells, the header rail and the empty
  grid are ink-dark (the cell field is `#303032`) with hairline grid lines;
  unstyled text uses the theme foreground. The default cell font is Geist
  11 pt, and header labels are Geist Mono 10 px. Sheet tabs, the add-sheet
  control, the zoom percentage and the zoom controls now have explicit
  contrast on the bottom bar.
- **Why colour formatting was wrong.** A single rule on
  `.fortune-sheet-canvas` applied
  `invert(1) hue-rotate(180deg) contrast(0.67) brightness(1.18) grayscale(1)`
  to the whole sheet canvas after FortuneSheet drew it. Choosing a red fill
  therefore stored red in the cell data but displayed neutral gray/white;
  `grayscale(1)` removed every hue, and the invert/contrast/brightness chain
  shifted the remaining luminance. Removing only `grayscale(1)` was not
  enough: in the swatch test a pure red `#ff0000` still arrived as
  approximately `rgb(251, 165, 166)`, white as dark gray and black as
  near-white. No global canvas filter can both supply the dark default sheet
  and preserve arbitrary chosen colours.
- **Native dark rendering.** The filter has been removed. The dark base now
  comes from FortuneSheet's `defaultStyle` plus cell and header render hooks;
  a cell's explicit `bg`/`fc` is left untouched. Headers are repainted over
  the library's light defaults, and selected/hover header overlays are
  translucent enough that the canvas labels stay readable.
  FortuneSheet freezes cell objects with Immer, so a render hook cannot add a
  missing `fc`; unstyled text instead takes the theme foreground through a
  scoped `fillText` shim that only reacts to default black during a cell
  render. Explicit font colours are never touched. When a fill is applied
  without a font colour, the default text picks light or dark against that
  fill.
- **Colour picker.** The fill/font colour popup's custom-colour section now
  uses the sheet's surfaces; palette swatches keep their real colours.
  Verified end to end: choosing the palette's red fill on Sheet1 stored
  `bg: '#f00f00'` and rendered `rgb(240, 15, 0)`; text typed on that cell
  picked dark ink, while text on the unstyled dark grid stayed light. With
  the old filtered canvas, a pure red fill measured about
  `rgb(183, 183, 183)`.
- **Formatting toolbar restored.** The strip has undo/redo, number format,
  font size, bold/italic/underline, font colour, fill colour, borders, merge
  and horizontal alignment; at the 606 px pane, horizontal alignment is
  reachable through More. The formula bar and name box remain hidden (the
  `A1:NaN` artifact is still avoided).

![Spreadsheet with the restored formatting toolbar and native dark grid](pov-screenshots/06-spreadsheet.png)

## 6. Command palette

![Command palette filtered to "new"](pov-screenshots/04-command-palette.png)

- 820 px, two-pane palette opened by `Ctrl+Shift+P` (or `P` while the launch
  panel is focused).
- Grouped, keyboard-filtered results; a preview with description, shortcut,
  chord and context; `Tab` moves between results.
- Creation remains available here: `new` yields **New terminal**, the four
  shell-specific terminal commands, **New editor** and **New spreadsheet**.
  The launcher and palette both remain valid creation paths.
- The palette is visually unchanged from the previous cut: blue group labels,
  blue-tinted active row with a 2 px inset bar, blue selected icon tile.
- `Toggle launch panel` is the command-palette entry for the top bar.
- Keycaps are the defaults; remapping is not reflected live. That limitation
  remains.

## 7. Settings

![Settings](pov-screenshots/05-settings.png)

- 900 × 650 modal with the seven-section rail; click/scroll-spy still work.
- Active rail marker is a lime→blue gradient, active icon and section eyebrow
  are blue, input focus uses the blue ring.
- Neutral checkboxes, quiet selects, white Done button with the secondary blue
  only where it signals interaction.
- "Reset to defaults", auto-save footer and version badge are unchanged.

## 8. Motion

- Launch panel enters with 150 ms `translateY(-5px) scale(.985)` → rest.
- Dropdown/popover motion is 140–150 ms; palette 170 ms; settings 180 ms.
- Hover/press colour transitions are 100–140 ms.
- `prefers-reduced-motion: reduce` collapses animations and transitions to
  negligible durations.
- The halo around the launch panel grows in over 750 ms (linear) from 38%
  scale / 0.55 opacity to full size (0.92 opacity), starting with the
  panel's appearance.

## 9. What is mocked or simplified

- **Launch panel invocation.** It is hidden by default, as in the original app
  and the two reference branches. There is no permanent launcher button in
  this cut; use `Ctrl+T` or the palette's **Toggle launch panel**. The
  workbench branch's tab-strip `+` and status-dock entry points were left out
  to keep the chrome quiet; see follow-ups.
- **Launch panel while open.** It is an overlay and can cover the top of the
  workspace, including tabs, until it closes. It is not collision-aware.
- **Auto-dismiss.** A successful click, drag-drop, chord, Settings open, close
  X, outside press or focus loss dismisses the panel. This is a launcher
  behaviour; it is not the original top bar's lingering behaviour, but matches
  the workbench direction and keeps the transient model consistent.
- **Shell glyphs.** Shell chips use a generic terminal glyph, not
  per-shell prompt symbols; they are click-to-open and drag-to-split.
- **Layout templates preview** from the previous cut is removed. The real
  layout presets remain in Settings.
- **Demo content.** Terminal build/log output, `session.ts`, `notes.md` and
  milestone cells in the screenshots were injected into an isolated XDG config
  for the photo session. None of that content or layout is committed.
- **Spreadsheet formula bar.** The formatting strip is restored, but the
  formula bar/name box is still hidden to avoid the restored-sheet
  `A1:NaN` artifact (see §5).
- **Palette metadata** (descriptions, groups, keycaps) is a presentation
  layer; shortcuts and chord behavior are real.
- **Shortcut keycaps** (`T`, `E`, `S`, `Ctrl+T`) are defaults. The shell chips
  and card keycaps are not live-wired to a remapped binding.
- **Brand/title bar.** No native titlebar is added; the in-app prompt tile is
  the only brand change.
- **No layout/status-dock changes** from the workbench branch are included.

## 10. Files of interest

- `src/components/TopBar.jsx` — restored launch panel: cards, shell chips,
  close, gear, keyboard activation, outside/focus dismissal.
- `src/App.jsx` — hidden-by-default visibility, `Ctrl+T` toggle, focus/chord
  handoff, deferred click/drag launch handlers, add-and-dismiss wrappers,
  focus restore.
- `src/components/BrandGlyph.jsx` — shared prompt tile.
- `src/components/CommandPalette.jsx` — palette metadata (including the
  `Toggle launch panel` entry and launch-panel-focused context).
- `src/components/SpreadsheetComponent.jsx` — native dark FortuneSheet
  defaults, Geist font patch, compact formatting toolbar, cell/header render
  hooks, and the scoped default-text `fillText` shim.
- `src/components/SettingsModal.jsx` — settings surface.
- `src/scss/app.scss` — launch-panel layout/glow, tokens (including type
  accents), tabs, palette/settings/editor chrome, and the sheet toolbar,
  header/bottom-bar contrast and colour-picker popup theme.
- `src/scss/flex_theme.scss` — compact tab strip and faint splitter.
- `src/components/EditorComponent.jsx` — Tokyo Night syntax and editor
  options.
- `src/platform/defaultLayout.js`, `src/platform/shortcuts.js` — fresh-install
  help and the launcher shortcut label now say **launch panel**.
- `src/components/CommandLauncher.jsx`, `src/components/ShellButton.jsx`,
  `src/scss/shell-button.scss` — deleted.
- `docs/pov-screenshots/` — final captures for this cut.

## 11. Verification

- `npm test -- --run` — **451 passed** across 29 files.
- `cargo test --manifest-path src-tauri/Cargo.toml` — **166 passed**, 0 failed.
- `npm run build:unpackaged` — passed; this is the build used for the final
  handover check (no bundle artifacts are produced).
- Tauri Pilot 0.8.2 against the dev app at 2560 × 720, using an isolated XDG
  config and an alternate bundle identifier so a running production instance
  never shared the single-instance socket.
- Exercised this cut:
  - startup has no top bar overlay and focus starts in the terminal;
  - `Ctrl+T` opens the panel with root focus;
  - clicking an add card creates that tab and dismisses the panel;
  - dragging a card into the editor with a real mouse gesture creates the tab
    and dismisses the panel;
  - clicking a shell chip opens a terminal with that shell;
  - `T` adds a terminal and dismisses the panel; `Ctrl+W` cleans up;
  - `P` opens the palette, `O` opens Settings, both from launcher chords;
  - `Escape`, the close `X`, a click outside, tabbing out of the panel, and
    toggling `Ctrl+T` all dismiss it; the close paths restore the previous
    component where the original model did;
  - a 10-step Tab walk through the panel leaves it once focus exits;
  - Settings opens from the gear and the modal closes back to the workspace;
  - geometry measured in the DOM (2560 × 720): workspace flush to the top and
    sides, 8 px bottom inset, bottom radii `0 0 8px 8px`; `html`/`body`/`.app`
    and frame computed backgrounds are transparent; the Linux window reports
    a 32-bit ARGB visual and a root capture shows the desktop through the
    bottom inset/radii; launch panel 600 × ~144 px at top 8 px, 3 cards,
    4 shell chips.
  - the Windows-only transparency path (`transparent(true)` with no opaque
    background, plus `no_redirection_bitmap(true)`) is in place but was not
    runtime-tested in this Linux session.
  - the spreadsheet canvas has no CSS filter; its default cells and headers
    are dark, the formatting strip fits at 606 px and More opens, and header
    labels remain visible on selected columns/rows;
  - a red fill chosen from the toolbar's colour picker renders as
    `rgb(240, 15, 0)` (not gray/white), and the picker's custom-colour
    section follows the dark theme;
  - typed text on an unstyled cell is light; typed text on the red fill is
    dark; explicit font colours are preserved;
  - the bottom-bar zoom, sheet tab and add-sheet labels are legible.
- The previous cut's launch-panel checks still hold; the frontend build was
  rerun after this final sheet pass. Tauri Pilot's `screenshot` remains
  unreliable for fixed overlays on Linux/WebKitGTK; final captures use X11
  `import` from the same running window while Pilot drove the state.
- Live config was not touched; no flexterm process was left running.

## 12. Follow-ups (proposals, not implemented)

1. **A quiet entry point for the launch panel.** Add the workbench branch's
   tab-strip `+` or a small status-bar launcher so the panel is discoverable
   with the mouse without reviving the command button. Deliberately left out
   of this cut to keep the chrome subtle.
2. **Make the command palette a true launcher.** Index open files, recent
   paths and tab titles; show live-remapped shortcuts; add recently-used
   pinning.
3. **A collapsible/compact variant of the launch panel** for smaller windows
   or users who want icon-only cards; preserve the same hover/drag contract.
4. **Spreadsheet formula bar.** Replace the hidden formula bar with a compact,
   accessible address + formula field, and fix the restored-sheet name-box
   artifact rather than hiding it. The one-row formatting strip is restored;
   at the 606 px pane horizontal alignment lives in More.
5. **Brand completion.** Redraw the OS/tray icon from the prompt-tile mark and
   align loading/empty states with it.
6. **Accessibility pass.** Focus trap/aria-live for overlays, tooltip component
   instead of native `title` on the launch panel, and proper labels for
   keyboard-driven shell chips.
7. **Top-bar auto-hide / persistence.** Consider persisting whether a user
   prefers the panel pinned or only on demand; a pinned panel would need a
   collision-safe placement strategy for the tab strip.
