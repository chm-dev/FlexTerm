# POV prototype — Quiet Studio (second cut)

**Branch:** `pov/visual-redesign-deepseek2` (based on `main`)  
**Type:** ad-hoc visual/interactive prototype, not a production feature.

This is a design point of view for FlexTerm, revised after the first review.
The central move of this cut: **the workspace owns the whole window; the top
bar floats over it**. The command deck is a small, summonable layer rather
than a permanent header band, and colour is handed back to the things the
user is actually working on.

![Quiet Studio workspace](pov-screenshots/01-workspace.png)

## 0. What changed in this pass

| Review note | Response |
|---|---|
| "Topbar should be floating not sticking to the top and taking space" | The top bar is now `position: absolute` with no flow height. The workspace card fills the window (10 px inset on all sides). At rest it collapses to a small **Command** pill centred over the tab bar; click or `Ctrl+T` opens the full command deck. |
| "Splitter should be a faint line" | `.flexlayout__splitter` uses a local `--line: rgba(255,255,255,.02)` as its background; hover lifts to `.06`, drag uses secondary blue. |
| "Tab bar is a little too high / too much padding / tabs misaligned" | Strip height 38 → **34 px**; tab pills are **26 px** and vertically centred with 4 px above and below. Outer/inner strip padding is 2 px, tab margin 2 px, tab padding `0 6px 0 8px`; the extra top border is gone. Toolbar buttons are 23 px. |
| "Make syntax colourful like VSCode" | Monaco now uses a Tokyo Night–style palette (violet keywords, green strings, amber types, blue functions, coral variables, cyan operators, italic blue-grey comments). Component content is allowed colour; only the GUI chrome stays ink-dark. |
| "Top-bar creation buttons are out" | Terminal / editor / spreadsheet buttons and shell chips are gone. Creation lives in the command palette (including `New terminal · Bash`, `· Sh`, `· Rbash`, `· Dash`) and the existing launcher chords. `ShellButton.jsx` / `shell-button.scss` were deleted. |
| "GUI feels too monochrome/rigid" | A secondary blue accent (`#7aa2ff`) joins the lime primary. It is used for interactive and focus states: selected tab icons, the tab-picker tile, palette group labels and active row, settings eyebrows and rail icon, input focus rings. Resting pills have a low-alpha duotone rim and soft halo. |
| "Top bar is the central special thing — make it functional and fun" | The deck has a live active-tab picker (all open tabs, tab/pane counts), a real command trigger, live Local/tab pill, layout preview, settings, and keyboard-launcher mode with `P palette · O settings · esc hide` hints. |

## 1. What the inspiration screens said

Across the references the same language repeats:

- near-black, neutral surfaces with low-contrast hairlines;
- large, calm surfaces and generous object silhouettes, but compact chrome
  around them;
- a modern geometric sans for UI, monospace for machine state and command
  surfaces;
- pill/tab shapes with a leading icon and a single readable label;
- small, vivid signals that earn attention — never a decorative wash;
- a command palette that reads as a small two-pane window with context on the
  right;
- transition durations that are felt, not noticed.

Quiet Studio translates that into an ink palette, Geist + Geist Mono, Lucide
line icons, a lime **live** signal, a blue **interactive** signal, and a
floating command deck.

## 2. Design system

### Palette

| Token | Value | Use |
|---|---|---|
| `--ink-0` | `#080809` | app background, shell |
| `--ink-1` | `#0b0b0c` | workspace, tab bars, terminal/editor |
| `--ink-2` | `#101012` | raised fields, menu surfaces |
| `--ink-3` | `#151517` | selected tabs, hover rows |
| `--ink-4` | `#1c1c1f` | pressed state |
| `--line` | `rgba(255,255,255,.065)` | default hairline |
| `--line-strong` | `rgba(255,255,255,.11)` | popover edge, hover border |
| `--text-primary` | `#ededf0` | primary text |
| `--text-secondary` | `#9b9ba3` | labels, secondary state |
| `--text-tertiary` | `#6d6d76` | meta, disabled |
| `--accent` / `--accent-soft` | `#c9f45a` / 10% | primary signal · **live** |
| `--accent-2` / `--accent-2-soft` | `#7aa2ff` / 10% | secondary signal · **interactive** |

**Role split.** Lime means the thing is live or current: the brand's
local-workspace lamp, the Local pill dot, selected layout check, the settings
"Auto-saved" dot, HST-on, and the left edge of the focus-mode gradient rim.
Blue means the thing is interactive or chosen: selected tab icons, search
icons, tab-picker tile, palette active row and group labels, settings active
rail icon and focus rings.

Both colours appear as **powerful accents**, never as large fills. A selected
tab uses an 8–10% lime→blue tint over ink; a palette active row uses a blue
tint plus a 2 px blue inset. The gradient rim is 1 px. The result reads as
ink-dark chrome with a pulse, not as a theme wash.

### Type

- **UI:** Geist Variable, bundled locally with `@fontsource-variable/geist`.
- **Machine/command surfaces:** Geist Mono Variable, bundled locally, now
  also with the italic face imported for code comments.
- No runtime network fonts. Terminal text still uses the user's font setting;
  the default for fresh installs is the bundled Geist Mono.
- Micro-labels are 8–9.5 px uppercase mono; labels are 11–12 px; the settings
  title is 21 px.

### Shape, border, depth

- Workspace card, menus, palette and modal use 10–16 px radii.
- Popovers are `#111114` with one 1 px hairline and one soft, deep shadow.
- Chrome inset is deliberately small: 10 px around the full-height workspace
  card and a 29 px status bar inside it. The top bar adds **zero** layout
  height.
- The spreadsheet and code panes are the loud surfaces; everything around them
  is quiet.

### Icons

- [Lucide](https://lucide.dev/) via `lucide-react` replaces emoji and the
  library's heavy default icons: terminal/editor/sheet, search, settings,
  layout, close, split, history, folder, save, copy, globe, etc.
- The top-bar mark is a bespoke terminal-prompt tile (white tile, ink prompt),
  also used in the settings rail. The resting Command pill reuses it at 20 px.
  The OS/tray icon is unchanged and is called out as a follow-up.

## 3. Top bar — a floating command deck

![The command deck expanded over the workspace](pov-screenshots/02-command-bar.png)

### Two states, one surface

1. **Resting Command pill.** A 30 px-high, ~150 px-wide pill at the top centre:
   prompt tile, `Command`, `Ctrl` `T` keycaps. It uses the duotone rim and a
   soft halo. It is an absolute overlay with no layout height. It sits over
   the tab-bar row; in the demo layout it lands in the empty middle of the
   central tab bar, leaving the tabs themselves visible. Clicking it opens the
   deck in **search mode** (command trigger focused, normal search prompt).
2. **Expanded command deck.** The full 720 px capsule: prompt tile + `FlexTerm`,
   active-tab picker, `Search or run a command` trigger with `Ctrl Shift P`
   caps, a live `Local · N tabs` pill, layout templates, and settings.
   It is also an absolute overlay: it covers the workspace while open and
   returns to the pill when dismissed. It never pushes the layout.

The expanded bar deliberately has no drag-handle or component-creation
cluster. Creating a terminal/editor/spreadsheet is a command, not a toolbar
button.

**Why not a permanent 720 px overlay?** A full-width capsule always sitting at
the top of a full-height workspace would permanently sit on the centre pane's
tab strip. Collapsing to a small pill is how the design keeps the workspace
full-bleed *and* keeps the top bar as the always-available centrepiece. When
the deck is open, its active-tab picker is the full tab list; choosing a tab
closes the deck and returns to that work. This is a deliberate trade-off and a
prototype-scope decision — see §8.

### Part inventory

1. **Brand lockup** — the prompt tile with a tiny lime local-workspace lamp,
   then `FlexTerm`. Compact and recognisable.
2. **Active-tab picker** — shows the active tab's kind icon, name and a
   chevron; opens the Open tabs popover (all open tabs, selected check,
   `N tabs · M panes` footer). Switching tabs closes the deck.
3. **Command trigger** — a real command affordance, not a decorative field.
   Click or press `Ctrl+Shift+P` to open the palette. Shows the keybinding
   inline in normal mode.
4. **Local pill** — `● Local · N tabs`; the lime dot is the honest local
   environment marker, the tab count updates live.
5. **Layouts** — opens the template preview popover and is the right-side
   visual counterweight to the brand.
6. **Settings** — quiet icon button; the modal remains a full keyboard and
   visual experience.

![The keyboard launcher mode](pov-screenshots/03-command-launcher.png)

**Launcher mode.** `Ctrl+T` opens the deck with its root focused. Bare keys
`P` (palette), `O` (settings), `T`/`E`/`S`/`D` (legacy creation/split actions)
work; the command field becomes a hint strip (`P palette · O settings · esc
hide`) and the capsule's rim lights up as a lime→blue gradient. Any child
focus leaves launcher mode and restores the search prompt. The resting pill
always opens in search mode.

![The open-tabs picker](pov-screenshots/04-command-tabs.png)

### Interactions

| Interaction | Behaviour |
|---|---|
| Click the resting Command pill | Opens the deck; focus lands on the command trigger; the search prompt is shown. |
| `Ctrl+T` from the workspace | Opens the deck and focuses its root; launcher hints and gradient rim appear. |
| `Ctrl+T` again while the deck root is focused | Dismisses the deck and restores the previous focus. |
| `Ctrl+T` while the deck has focus but a child owns it | Focuses the deck root (launcher mode); a second press dismisses. |
| `Esc` while the deck (or a child) owns focus | Dismisses the card and restores the previous component. An open popover consumes the first `Esc`. |
| Click outside the deck | Dismisses it. The workspace underneath receives the click. |
| `P` / `O` while the deck root is focused | Opens the palette / settings and dismisses the deck; those surfaces take focus. |
| `T` / `E` / `S` / `D` while the deck root is focused | Same creation/split actions as before; the deck closes behind the action. |
| Command trigger | Opens the command palette and dismisses the deck. |
| Open-tabs row | Switches to that tab and dismisses the deck. |
| Toolbar child button | Normal Tab/Enter behaviour; bare-key chords are not captured. |
| Layout tile | Selects a static preview (check moves, border changes); it does not touch the saved layout. |
| "Open presets" | Closes the popover/deck and opens Settings. |
| Gear | Opens Settings and dismisses the deck. |

The old top-bar creation gestures (click/drag a terminal, editor, spreadsheet
or shell button into the layout) are removed. Creation is now the palette's
`New terminal`, `New terminal · <shell>`, `New editor`, `New spreadsheet`, and
`Open file…` commands, plus the legacy launcher chords while the deck root
owns focus. Split remains available as a chord/action.

### Layout templates popover

![Layout templates preview](pov-screenshots/06-layout-templates.png)

Three cards (Focus, Split, Quad) show a small pane diagram and a one-line
description. Selecting one moves the check and selected border. This is
intentionally a **static preview** (`Preview` badge and footer explain it);
templates are not applied and do not touch the saved layout. Real presets
remain in Settings.

## 4. Workspace chrome

- The layout sits inside a single rounded workspace card with **10 px margins
  on all four sides**, 14 px radius, 1 px hairline. Because the command deck is
  out of flow, the card fills the window height; the editor and terminals get
  the row that used to belong to the top bar.
- The layout container starts immediately at the top of the card. Top-bar
  overlay does not add a top inset.
- FlexLayout metrics are app defaults: **34 px tab strip** and **6 px gutter**.
  The gutter is the pane divider; no heavy frame is drawn per pane.
- Tabs are pill-shaped, with a leading kind icon (terminal/editor/sheet) and a
  close control that appears on the selected/hovered tab. The selected tab has
  a lime→blue tint over ink, a hairline, brighter text and a blue icon;
  inactive tabs are muted with no fill.
- Tabset toolbar glyphs are thin Lucide maximize/restore/close icons at 23 px;
  the tabset no longer looks like a modal from the 2000s.
- The splitter is a 6 px whisper: `--line` local to `.flexlayout__splitter` is
  `rgba(255,255,255,.02)`, hover `.06`, drag blue. It is a ruled gutter, not a
  frame.
- The status bar is 29 px, monospace, and adds a small right-hand context
  group (`Terminal/Editor/Workspace · UTF-8`). HST stays a tiny light + label;
  the folder icon and dirty dot remain functional.

## 5. Component surfaces

### Terminal

- 12 px inner ring instead of 4 px; the terminal content breathes while the
  pane still dominates. Focus outline is a 1 px white-alpha hairline, not a
  2 px blue frame.
- Default terminal theme is `#0b0b0c` / `#d6d6da`, so the terminal melts into
  the workspace. Other theme presets remain available.
- Find widget is a dark translucent capsule with mono input and Lucide
  chevrons/close; context menu items carry icons.
- Search, copy, split, HST and file-manager actions are unchanged, except the
  terminal search focus border now uses the secondary blue.

### Editor

- Monaco now uses a **Tokyo Night–style syntax theme**. Component content is
  allowed colour; the chrome around it stays ink-dark:

  | Token | Colour |
  |---|---|
  | comment | `#606a93`, italic |
  | keyword | `#bb9af7` |
  | string | `#9ece6a` |
  | number / constant | `#ff9e64` |
  | type / class / member | `#e0af68` |
  | function | `#7aa2f7` |
  | variable / parameter | `#f7768e` |
  | operator / escape | `#89ddff` |
  | identifier | `#c0caf5` |
  | delimiter | `#9aa5ce` |

  The cursor stays lime, the active line number is blue, and selection is
  blue-tinted. `wght-italic.css` is imported for real italic comments.
- Geist Mono, 22 px line height, 14/18 px padding, a subtle line highlight,
  neutral scrollbars and smooth caret complete the surface.
- The bottom-left `⋮` is a quiet icon button; its menu has Lucide icons and
  hover icons take the secondary blue. The language control is a dark capsule
  with a globe and readable labels (`TypeScript`, `Markdown`).

### Spreadsheet

- Retains the dark canvas treatment and keeps the grid, sheet tabs and
  editing behaviour.
- In this POV the formatting toolbar and formula bar are hidden via CSS: in a
  narrow pane they were a wall of tiny icons and an `A1:NaN` name-box artefact
  from restored sheets. The result is a focused data surface. This is a
  prototype simplification, not a decision to remove formatting from the app.

### Settings

![Settings](pov-screenshots/07-settings.png)

- 900 × 650 modal with a left rail: brand, seven sections (Appearance, Shell,
  Terminal, Custom shells, Layout presets, Shortcuts, Quake window), a rail
  marker, and a version footer.
- The rail is a real scroll-spy: clicking jumps to the section, and the active
  item follows the body scroll. The active marker is a lime→blue vertical
  gradient, the active icon is blue, and the section eyebrow is blue.
- Compact rows, monospaced micro-headings, custom select chevrons, neutral
  checkboxes (white check on ink, not lime), 8 px radii. Inputs and shortcut
  capture use the secondary blue for focus, not the primary signal.
- "Done" is the single light button; "Reset to defaults" stays quiet.

## 6. Command palette

![Command palette, filtered to "new"](pov-screenshots/05-command-palette.png)

The palette is a **two-pane command surface**, close to the supplied reference:

- 820 px window, search row with a large Geist input, an `esc` button, and a
  grouped, keyboard-filtered list (Tabs / Actions / Workspace).
- Each row has a 25 px icon tile, command label, key/chord cap and a quiet
  enter glyph on the selected row.
- With this pass, creation commands are the main action route. Querying `new`
  yields `New terminal`, the shell-specific `New terminal · Bash` / `Sh` /
  `Rbash` / `Dash` entries (generated from the backend's available shells),
  `New editor` and `New spreadsheet`.
- The right preview pane shows the selected command's icon tile, group,
  title, description, shortcut/chord, context and a "Run command" footer.
  `T E S D` are labelled as **chords** (they require the command bar root
  focused) and `Ctrl+W/O/,/T` as shortcuts; tab jumps show "Not assigned".
- Group labels are blue, the selected row has a blue-tinted wash with a 2 px
  inset blue bar, and its icon tile is blue.
- Behaviour stays intact: type to filter, ↑/↓ (and Tab/Shift+Tab) to move,
  Enter to run, Esc or click-outside to close. The empty state gives specific
  suggestions.
- The static keycaps are the current defaults; if a shortcut is remapped, the
  palette preview is not live-wired to the new binding (follow-up).

## 7. Motion

Short, subtle, and opt-out:

- command capsule appears with 150 ms translateY(-5 px) + scale(.985);
- popovers 150 ms translateY(-4 px) + scale(.988);
- palette 170 ms and settings 180 ms translateY(-7/7 px) + scale(.988);
- overlays fade 150 ms; toasts 160 ms;
- all interactive chrome transitions are 100–140 ms background/border/colour;
- `prefers-reduced-motion: reduce` collapses every animation/transition to
  0.01 ms and disables smooth scrolling.

The only glow is the soft halo behind the command pill and capsule. No looping
or bouncing animations were added.

## 8. What is mocked or simplified

- **Layout templates:** selectable preview only. No layout is applied, and no
  workspace/terminal state changes. `Preview` and the footer state this.
- **Resting pill vs. many tabs:** the overlay is not collision-aware. With a
  centre tab strip completely full of tabs, the resting pill can cover some of
  them; the deck still provides the complete tab list. A future version could
  reserve a small centre gap in the tab strip or auto-place the pill.
- **Deck state:** the resting/expanded state is not persisted; launch always
  starts collapsed, and Settings/palette open/close state is not stored.
- **Shortcut keycaps:** `Ctrl T` on the resting pill and the hints `P`, `O`,
  `Esc` are the defaults. If the toggle shortcut is remapped, the pill is not
  live-wired to the new binding; the palette metadata has the same caveat.
- **Active-tab picker:** a flat list of all open tabs, with kind icons, not
  grouped by pane. Counts in the footer are live.
- **Demo content:** the terminal build/log output, `session.ts`, `notes.md`
  and milestone cells in the screenshots were injected into an isolated XDG
  config for the photo session. None of that content or the demo layout is
  committed to the app; the shipped app still opens real terminals, files and
  spreadsheets.
- **Spreadsheet chrome:** toolbar and formula bar hidden in the POC via CSS.
- **Palette metadata:** descriptions, groups and keycaps are a presentation
  layer keyed by command id. The chords are real; same shortcut-display
  caveat as above.
- **App icon/tray icon:** not redesigned. The in-app brand mark is.
- **Theme/account/workspace switcher:** not built. The "Local" pill is real
  ("this machine"), not a mock account; there is no fake avatar/menu.
- **Top-bar drag creation:** removed. Panels are created by palette commands
  or the legacy launcher chords; there is no topbar draggable component.

## 9. Files of interest

- `src/components/TopBar.jsx` — the floating command capsule, active-tab
  popover, launcher hints, layout popover, outside/Esc dismissal.
- `src/components/CommandLauncher.jsx` — the resting Command pill.
- `src/components/BrandGlyph.jsx` — shared prompt-tile mark.
- `src/components/CommandPalette.jsx` — two-pane palette, metadata, shell
  command metadata fallback.
- `src/components/SettingsModal.jsx` — rail + scroll-spy + neutral controls.
- `src/components/TerminalSearch.jsx`, `TerminalComponent.jsx`,
  `EditorComponent.jsx`, `StatusBar.jsx` — icon and interaction polish;
  the editor owns the Tokyo Night token rules.
- `src/scss/app.scss`, `flex_theme.scss`, `status-bar.scss`,
  `colors.module.scss` — design system, Command pill/capsule, tab strip and
  splitter styling. `shell-button.scss` was deleted.
- `src/settings/themes.js`, `src/platform/settings.js`,
  `src-tauri/src/settings.rs`, `src-tauri/src/lib.rs` — neutral default
  terminal surface, Geist Mono default for fresh installs, pre-paint window
  background.
- `src/App.jsx` — top-bar state and focus handoff, palette creation commands
  (including per-shell terminal commands), selection/tab focus, icon factory,
  preserved strip/splitter defaults on restore.
- `docs/pov-screenshots/` — final captures for this cut.

## 10. Verification

- Tauri Pilot 0.8.2 against the dev app at 2560 × 720 with an isolated XDG
  config; an alternate bundle identifier was used so a concurrently running
  production instance never shared the single-instance socket. Live config
  was not touched.
- Exercised this pass:
  - resting Command pill click → deck opens with the command trigger focused;
  - `Ctrl+T` → deck opens with root focus, launcher hints and gradient rim;
  - `P` → palette; `O` → settings; both dismiss the deck; `T` → new terminal
    and deck dismisses; `Ctrl+W` cleanup;
  - `Esc` from a child focus and from the root dismisses the deck and restores
    prior focus; `Ctrl+T` again from the root dismisses;
  - click outside the deck dismisses and the workspace receives the click;
  - open-tab picker lists all six tabs, selects `session.ts`, closes the deck
    and focuses the editor;
  - command palette filter `new` → 7 results including all four shell-specific
    terminal commands; a `New terminal · Bash` command was run in an earlier
    verification pass on the same code path;
  - layout popover opens over the workspace; first `Esc` closes the popover,
    second closes the deck;
  - settings opens from the deck gear and from `Ctrl+,`; close restores the
    workspace and the resting pill;
  - tab strip geometry measured in the rendered DOM: strip 34 px, tab 26 px,
    tab y-offset 4 px inside the strip; splitter uses the `.02` line.
- `npm test -- --run` — **451 passed** across 29 files.
- `cargo test --manifest-path src-tauri/Cargo.toml` — **166 passed**, 0 failed.
- `npm run build:react` passed.
- `npm run build` passed — release binary + `.deb` **9.69 MiB** +
  AppImage **91.90 MiB**. The only build note is the pre-existing Vite
  large-chunk warning from Monaco/Fortune Sheet.
- Tauri Pilot's own `screenshot` omits fixed-position overlay layers on this
  Linux/WebKitGTK build; the final overlay captures (command deck, tab picker,
  palette, layout popover, settings) were taken from the same running window
  with X11 capture, while Pilot remained the driver for every state change.

## 11. Follow-ups (proposals, not implemented)

1. **Wire templates for real.** Add a `LayoutTemplates` module with
   Focus/Split/Quad layouts, an "Apply template" confirmation for unsaved
   terminals, and "Save current as…" from the popover. Keep the current static
   preview as the fallback while the terminal count is high.
2. **Make the palette a true launcher.** Index open files, recent paths and
   tab titles; show actual remapped shortcuts; add "recently used" pinning.
   Search descriptions as well as labels.
3. **Top-bar placement intelligence.** Reserve a small centre gap in the tab
   strip, or let the resting pill dock to a free area, so it can never cover
   tabs in dense layouts. Consider persisting the expanded state for users who
   prefer the deck always open.
4. **Remap-aware launcher.** Render the resting pill's keycap from
   `settings.shortcuts.toggleTopBar` and derive launcher hints from the live
   chord map instead of fixed defaults.
5. **Spreadsheet chrome.** Replace the hidden formula bar with a compact,
   accessible address + formula field, and add a tiny one-row formatting strip
   that only appears on focus. Fix the restored-sheet name-box glitch rather
   than hide it.
6. **Brand completion.** Redraw the OS/tray icon from the prompt-tile mark and
   align the loading/empty states with it.
7. **Accessibility pass.** Focus trap in Settings, `aria-live` for the palette
   result count/toasts, tooltip component to replace native `title` on the
   command pill/deck, and explicit ARIA labels for the brand block.
8. **Home / launcher state.** The inspiration welcome board (layout cards +
   "create blank") would be a natural optional first-run overlay. It was
   deliberately not added here to avoid replacing the working workspace.
