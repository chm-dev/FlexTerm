# Handoff

Last updated: 2026-12-28. Health snapshot only — the board
(https://github.com/users/chm-dev/projects/3) is the source of truth;
see `AGENTS.md` § Board workflow for how to pick up work.

## Current state

- **Scrollbars (uncommitted, awaiting user acceptance).** Terminal
  viewport uses a `.terminal-container` prefix so xterm.css (lazy
  chunk, loaded later, equal specificity) no longer wins `right: 0`;
  offsets extend by `--terminal-inset` minus a 1px focus-outline
  clearance (full-inset extension painted over the outline) — the
  scrollbar abuts the outline and is hidden unless `:focus-within`;
  editor Monaco sliders match the terminal tokens (7px, pill,
  borderless) and `overviewRulerBorder: false` removes the ruler
  border that only painted on click. `npm run build` passed; the
  ruler + outline fixes were **live-verified via tauri-pilot**
  (pixel / geometry sampling).
- **Open from terminal — merged to `main` (`f4935eb`, `--no-ff`).**
  Three surfaces into the existing `openFilePathInEditor` funnel:
  (1) CLI `flexterm <file>[:line]` / `<dir>` — new `src-tauri/src/cli.rs`
  parses args (stat disambiguates file vs directory; `--editor`,
  `--terminal`/`--cwd`, `--shell` flags) and queues requests in a
  process-global queue; second launches forward via the single-instance
  plugin, first launches queue from `setup` argv; `App.jsx` drains via
  `take_pending_opens_cmd` on mount + `flexterm-open-requests` event.
  (2) Ctrl+click file paths in terminal output — `src/platform/terminalFileLinks.js`
  + custom `registerLinkProvider`, plus OSC 8 `file://` via `linkHandler`
  (`rg --hyperlink`); resolved against the source terminal's cwd; context
  menu "Open selection in editor" as fallback. (3) `ft` shortcut —
  `FLEXTERM_BIN` set on every spawn; injected into Windows built-in cwd
  hooks and Unix built-ins (bash `--rcfile`, fish `--init-command`,
  sh `$ENV`, zsh `ZDOTDIR` redirect). Editor reveals `:line` once
  Monaco is ready. Opens typed inside a FlexTerm terminal land in the
  **next tabset** (cyclically; a new tabset is split off when only one
  exists) via `src/platform/nextTabset.js`; CLI launches from other
  terminals (no inherited `FLEXTERM_BIN` marker) and Ctrl+O / drag-drop /
  launch panel use the active / last-active tabset.
- **POV Quiet Studio — merged to `main`.** Merge commit `052ec98`
  (`--no-ff`) brings in `pov/visual-redesign-deepseek2` (4 commits, based
  on `7d785ee`): launch-panel return, spreadsheet pass, transparent-shell
  polish, launch-panel halo, active-tab-pill fix and the oh-my-posh
  user-bin PATH fix. The feature branch is left in place on origin.
- **Launch panel.** The command pill/deck is gone; `CommandLauncher.jsx`
  is deleted. `TopBar.jsx` is now the hidden-by-default 600 × ~144 px
  launch panel, opened by `Ctrl+T`, with Terminal/Editor/Spreadsheet cards,
  shell chips, Settings and close. `App.jsx` restores focus/chord/drag
  handoff; case-sensitive `T/E/S/D/P/O` chords work while it has focus.
  Click/X/Escape/outside/focus loss dismiss it. Palette entry is
  **Toggle launch panel**. Details are in `docs/pov-visual-redesign.md`.
- **Spreadsheet.** The default sheet follows the theme with native dark
  defaults (cell field `#303032`, hairline grid, dark header rail). Default
  cell font is Geist 11 pt; header labels are Geist Mono 10 px. A compact
  34 px formatting strip is back (number format, font size,
  bold/italic/underline, font/fill colour, borders, merge, horizontal
  alignment; alignment folds into More at the 606 px pane). The formula
  bar/name box is still hidden. Bottom-bar zoom/tabs/add controls, header
  labels on selected columns/rows, and the fill/font-colour popup have
  readable contrast.
- **Colour-formatting root cause fixed.** The old global canvas CSS filter
  (`invert(1) hue-rotate(180deg) contrast(0.67) brightness(1.18)
  grayscale(1)`) made chosen red fills gray/white and destroyed hue. It is
  removed. `SpreadsheetComponent.jsx` sets `defaultStyle` and uses cell and
  header render hooks; `afterRender*HeaderCell` repaints the dark index rail.
  Explicit cell `bg`/`fc` is preserved. FortuneSheet cells are frozen, so
  default text colour uses a scoped `fillText` shim (default black only);
  default text auto-selects light/dark against the effective fill. End-to-end
  live check: toolbar red fill stored `bg: '#f00f00'` and rendered
  `rgb(240, 15, 0)`; typed text on that fill went dark, while text on the
  unstyled grid stayed light. The colour-picker custom section is themed.
- **Final shell polish.** `.workspace-frame` is flush to the window top and
  sides, with only an 8 px bottom inset and `0 0 8px 8px` bottom radii; its
  own fill and border are gone. Root/body/app backgrounds are transparent.
  The Tauri window uses `transparent(true)` with no opaque window/webview
  background, plus `no_redirection_bitmap(true)` on Windows to avoid the
  known transparent-window white flash. The workspace shadow is
  `0 2px 4px`, small enough for the 8 px bottom inset.
- **Active tab pill 1px bias fixed.** The tab-strip hairline
  was an inset shadow over the strip's last pixel row (3px dark gap below
  the active pill vs 4px above); `src/scss/flex_theme.scss` now uses a
  real `border-bottom`, centring the pill in the 33px container (now
  25px tall → exact 4px/4px). `.flexlayout__splitter` also uses the
  shared `var(--line)` instead of its local 0.02 override.
  Live-measured via tauri-pilot; `npm run build` passed.
- **oh-my-posh `command not found` fixed.** Unix `spawn()`
  now prepends existing `$HOME/.local/bin` / `$HOME/bin` to the child's
  `PATH` before `shell.env` (helper `with_user_bin_dirs` /
  `augment_user_bin_path` in `src-tauri/src/shells.rs`): non-login shells
  never run `~/.profile`, so the inherited desktop `PATH` lacked
  `~/.local/bin` and `~/.bashrc`'s `oh-my-posh init` failed. See
  PROGRESS.md 2026-12-28 (oh-my-posh).

## Verification

- `npm test -- --run` — **467 passed**, 31 files; `cargo test` — **178
  passed**; `npm run build` (deb + AppImage) passed (exit 0). Live smoke:
  bash `--rcfile` / sh `$ENV` hooks fire `ft` correctly; fish/zsh and
  Windows hooks are doc/compile-unchecked on Linux.
- **Not yet live-checked:** Ctrl+click links, CLI forwarding, `ft` inside
  a real terminal, transparent window on Windows, scrollbar fix.
  Production config untouched; no `flexterm` process left running.

## Next steps

- Live-check the terminal scrollbar fix: flush to the right border and
  only while focused (editor slider/ruler border already live-verified).
  Then commit on acceptance (do not commit before).
- Live-check the three surfaces with the built binary: Ctrl+click a
  path, `flexterm src/main.rs:42` from a FlexTerm terminal, `ft notes.md`,
  `flexterm <dir>`, and `flexterm file` from an *external* terminal
  (should land in the active tabset); check fish/zsh once installed, and
  all Windows hooks + transparent window on Windows.
- A stray uncommitted `src/scss/status-bar.scss` one-liner
  (`--ink-1` → `--line`) is left in the working tree — decide whether
  it belongs in a future change.
- Still intentionally open: spreadsheet formula bar/name box (the
  `A1:NaN` artifact remains avoided rather than fixed); the custom colour
  input is the browser's native picker.

## Environment / cleanup

- Linux Mint 27 / Ubuntu 26.04, glibc 2.43, X11/Cinnamon, RTX 3090.
- Only `/tmp` test configs/files were used; production config untouched.
  Build outputs: `build/` and `src-tauri/target/release/flexterm`.
