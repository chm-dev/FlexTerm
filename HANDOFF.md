# Handoff

Last updated: 2026-12-28. Health snapshot only — the board
(https://github.com/users/chm-dev/projects/3) is the source of truth;
see `AGENTS.md` § Board workflow for how to pick up work.

## Current state

- **POV Quiet Studio — committed and pushed for review.** Branch
  `pov/visual-redesign-deepseek2`, based on `7d785ee`; the launch-panel
  return, spreadsheet pass and final transparent-shell polish are committed.
  No longer an uncommitted working tree.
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
- **Active tab pill 1px bias fixed (uncommitted).** The tab-strip hairline
  was an inset shadow over the strip's last pixel row (3px dark gap below
  the active pill vs 4px above); `src/scss/flex_theme.scss` now uses a
  real `border-bottom`, centring the pill in the 33px container (now
  25px tall → exact 4px/4px). `.flexlayout__splitter` also uses the
  shared `var(--line)` instead of its local 0.02 override.
  Live-measured via tauri-pilot; `npm run build` passed.
- **oh-my-posh `command not found` fixed (uncommitted).** Unix `spawn()`
  now prepends existing `$HOME/.local/bin` / `$HOME/bin` to the child's
  `PATH` before `shell.env` (helper `with_user_bin_dirs` /
  `augment_user_bin_path` in `src-tauri/src/shells.rs`): non-login shells
  never run `~/.profile`, so the inherited desktop `PATH` lacked
  `~/.local/bin` and `~/.bashrc`'s `oh-my-posh init` failed. See
  PROGRESS.md 2026-12-28 (oh-my-posh).

## Verification

- `npm test -- --run` — **451 passed**, 29 files.
- `cargo test --manifest-path src-tauri/Cargo.toml` — **168 passed** (incl.
  2 new user-bin PATH tests).
- `npm run build:unpackaged` — passed after the final shadow tweak; release
  binary at `src-tauri/target/release/flexterm`; no new bundle artifacts.
- `npm run build` (full, deb + AppImage) — passed after the oh-my-posh fix.
  Live-app check of a new terminal with the rebuilt binary still pending.
- Tauri Pilot live checks against the isolated dev app (`XDG_CONFIG_HOME`
  `/tmp/flexterm-pov-config`, identifier `com.flexterm.povtest`, 2560 × 720)
  covered the launch panel and the sheet: no console errors, no canvas CSS
  filter, toolbar fits/More opens, colour picker applies red exactly,
  default/typed text contrast, selected header labels and bottom-bar
  contrast. See `docs/pov-visual-redesign.md` §11.
- Final shell check on Linux: workspace rect `[0, 0, 2560, 712]`, computed
  margin `0 0 8px`, radii `0 0 8px 8px`, frame/root backgrounds transparent;
  the Tauri window reports depth 32 and a root capture shows the desktop
  through the bottom inset and rounded corners. The Windows-specific
  transparency path is compile-checked on Linux only and still needs a
  Windows runtime check.
- User live config was not touched. No `flexterm` process left running.

## Next steps

- Review/merge the branch when ready (and update/close any board status if
  this branch gets a board item). Verify transparent-window behaviour and the
  no-flash path on Windows.
- Still intentionally open: spreadsheet formula bar/name box (the
  `A1:NaN` artifact remains avoided rather than fixed); the custom colour
  input is the browser's native picker.
- If more colour coverage is wanted, check workbook features that draw their
  own canvas colours (conditional formatting, charts, data bars) and header
  labels at non-100 % zoom; these were not exercised in this pass.
- The POV screenshot set in `docs/pov-screenshots/` predates the final
  flush/transparent window-shell polish; the geometry in
  `docs/pov-visual-redesign.md` §4/§11 is authoritative. Refresh the captures
  if the document images need to match the final shell.

## Environment / cleanup

- Linux Mint 27 / Ubuntu 26.04, glibc 2.43, X11/Cinnamon, RTX 3090.
- Only `/tmp` test configs/files were used; the production
  `~/.config/com.flexterm.app` config was untouched. The `/tmp` photo-session
  config and demo files are disposable.
- Build outputs: `build/` assets and `src-tauri/target/release/flexterm`.
  The pre-existing `src-tauri/target/release/bundle/` directory was not
  touched by this unpackaged build.
