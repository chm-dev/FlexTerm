<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/icons/flexterm-lockup-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="docs/icons/flexterm-lockup-light.svg">
    <img src="docs/icons/flexterm-lockup-light.svg" alt="FlexTerm" width="360" height="90">
  </picture>
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-0B0B0C?style=flat-square&logo=opensourceinitiative&logoColor=white" alt="License: MIT"></a>
  <img src="https://img.shields.io/badge/platforms-Win_x64_%7C_Linux_X11-0B0B0C?style=flat-square" alt="Platforms: Windows x64 and Linux X11">
  <img src="https://img.shields.io/badge/Tauri-2-0B0B0C?style=flat-square&logo=tauri&logoColor=C9F45A" alt="Built with Tauri 2">
  <img src="https://img.shields.io/badge/React-18-0B0B0C?style=flat-square&logo=react&logoColor=7AA2FF" alt="Built with React 18">
  <img src="https://img.shields.io/badge/Local_LLM-built-0B0B0C?style=flat-square&labelColor=C9F45A" alt="LLM-built: 90% self-hosted">
</p>

<p align="center"><em>A quake-style drop-down console with drag-and-drop layout — terminals, an editor, and spreadsheets tiled side by side.</em></p>

<p align="center">
  <img src="docs/screenshots/01-workspace.png" alt="FlexTerm workspace: a terminal, a code editor, and a spreadsheet tiled together in one drop-down console" width="960">
</p>

> **LLM-built:** 90% of the app was created using self-hosted LLM models (70% Muse Glimmer 1.5, 20% Qwen4 35B) and 10% DeepSeek v4.1 (1017 and 1214) via hosted API.

FlexTerm is a quake-style console, not an ordinary window: it stays hidden out of the way and drops down from the top of the screen with a global hotkey. Quake is the default and only mode — there is no normal-window alternative. Built on [Tauri](https://github.com/tauri-apps/tauri) and React, it tiles terminals, a code editor, and spreadsheets into a drag-and-drop workspace.

## Features

### Workspace

- **Quake console** — the default and only way FlexTerm appears: hidden out of the way until summoned, dropping down from the top of the screen. Toggle it from anywhere with the global ``Alt+` `` hotkey, and resize it with `Ctrl+Alt+↓` / `Ctrl+Alt+↑`.
- **Drag-and-drop tiling** — arrange terminals, editors, and spreadsheets in any split layout; split a pane with `Ctrl+Shift+D` or drag a launcher button to place it.
- **Tabs and focus** — cycle tabs with `Ctrl+Tab` / `Ctrl+Shift+Tab` and move between panes with `Alt+←` / `Alt+→`.

### Terminals

- Real terminal emulation with [xterm.js](https://github.com/xtermjs/xterm.js) — WebGL rendering in release builds, search (`Ctrl+F`), clickable web links, and colour themes.
- Multiple shells, detected per platform: Command Prompt, PowerShell, Windows PowerShell, and WSL on Windows; bash, zsh, fish, and sh on Linux.
- Optionally save a terminal's scrollback history and restore it later.

### Editor

- [Monaco Editor](https://github.com/microsoft/monaco-editor) with syntax highlighting and an optional minimap.

### Spreadsheet

- A full spreadsheet surface (FortuneSheet) for quick calculations alongside your terminals.

### Launching and commands

- **Launch panel** (`Ctrl+T`) — a floating panel for starting terminals (one entry per detected shell), editors, and spreadsheets.
- **Command palette** (`Ctrl+Shift+P`) — run actions without reaching for the mouse.

### Settings

- Themes, font size, and console edge/height.
- Enable or disable individual shells, pick a default shell.
- Add custom shell profiles, save and apply named layout presets, and optionally name terminal tabs dynamically from their current folder.
- Remap any shortcut in the table below — the defaults are not fixed.

## Screenshots

| Launch panel | Command palette |
|---|---|
| ![Launch panel (Ctrl+T) listing terminals, shells, editor, and spreadsheet](docs/screenshots/02-launch-panel.png) | ![Command palette (Ctrl+Shift+P) listing available actions](docs/screenshots/03-command-palette.png) |

| Terminal | Editor | Spreadsheet |
|---|---|---|
| ![Terminal pane showing shell output and prompt](docs/screenshots/04-terminal.png) | ![Editor pane with code and syntax highlighting](docs/screenshots/05-editor.png) | ![Spreadsheet pane with a grid and formatting toolbar](docs/screenshots/06-spreadsheet.png) |

| Settings |
|---|
| ![Settings dialog with appearance, shells, and shortcut options](docs/screenshots/07-settings.png) |

### Drag-and-drop layout

![Dragging the Spreadsheet card from the top-bar launcher onto the bottom edge of the editor pane to split the tabset](docs/media/drag-drop.gif)

Launch from the top-bar launcher and drop a card onto a pane's edge to split the tabset: here the Spreadsheet card is dragged from the launcher to the bottom edge of the editor pane, and the drop leaves a three-pane layout — Terminal on the left, Editor above Spreadsheet on the right. [Watch the full-quality clip](docs/media/drag-drop.mp4) (also available as [WebM](docs/media/drag-drop.webm)).

## Platforms

| Platform | Support |
|---|---|
| Windows x64 | Supported |
| Linux (X11) | Supported — `.deb` and AppImage |
| Linux (Wayland) | Not supported — FlexTerm refuses to start in a Wayland session; use an X11 session |
| macOS | Not supported |

Linux bundles built by CI require **glibc ≥ 2.39** (see [CI and the glibc baseline](docs/ci.md#glibc-baseline)). Packaging and install details are in [docs/linux.md](docs/linux.md).

## Install

There are **no GitHub releases yet** — FlexTerm is built from source. Build it on the platform you want to run it on.

### Requirements

- [Node.js](https://nodejs.org/) 24 and npm
- Rust 1.95 or newer (the `rust-version` floor in `src-tauri/Cargo.toml`)

On Debian/Ubuntu/Mint, the Linux build also needs:

```sh
sudo apt install build-essential pkg-config libwebkit2gtk-4.1-dev \
  libxkbcommon-dev libsoup-3.0-dev libayatana-appindicator3-dev \
  libxdo-dev libssl-dev librsvg2-dev patchelf
```

### Build from source

```sh
npm ci
npm run dev              # development build with hot reload
npm run build            # full release build + bundles (.deb/AppImage on Linux, NSIS on Windows)
npm run build:unpackaged # release binary without bundling
```

CI runs the same test and build commands on Windows and Linux and uploads the resulting installers as workflow artifacts; see [docs/ci.md](docs/ci.md). CI is currently red at the Rust dependency-audit step ([issue #83](https://github.com/chm-dev/FlexTerm/issues/83)), so treat workflow artifacts as build output, not as releases.

## Default shortcuts

All shortcuts — including the global quake-console toggle — are rebindable in Settings. The quake-console toggle is a global hotkey and works while other apps are focused.

| Action | Default |
|---|---|
| Toggle quake console (global) | ``Alt+` `` |
| Toggle launch panel | `Ctrl+T` |
| Open command palette | `Ctrl+Shift+P` |
| Open settings | `Ctrl+,` |
| Split terminal | `Ctrl+Shift+D` |
| Terminal search | `Ctrl+F` |
| Close tab | `Ctrl+W` |
| Focus next component | `Alt+→` |
| Focus previous component | `Alt+←` |
| Next tab | `Ctrl+Tab` |
| Previous tab | `Ctrl+Shift+Tab` |
| Copy selection | `Ctrl+Shift+C` |
| Paste | `Ctrl+V` |
| Increase console height | `Ctrl+Alt+↓` |
| Decrease console height | `Ctrl+Alt+↑` |

While the launch panel has focus, single unmodified keys also work: `T` new terminal, `E` new editor, `S` new spreadsheet, `D` split, `O` settings, `P` command palette.

## Configuration

FlexTerm stores its configuration in the app config directory `com.flexterm.app`:

- Windows: `%APPDATA%\com.flexterm.app`
- Linux: `$XDG_CONFIG_HOME/com.flexterm.app`, or `~/.config/com.flexterm.app` when `XDG_CONFIG_HOME` is unset

The main settings live in `config.json` there. Saved terminal scrollback history is kept in the `terminal-history/` subfolder, one file per terminal.

## Documentation

- [docs/linux.md](docs/linux.md) — Linux packaging, install/uninstall, and host dependencies
- [docs/ci.md](docs/ci.md) — continuous integration: triggers, matrix, and artifacts
- [docs/icons/design-language.md](docs/icons/design-language.md) — the Folded Prompt brand kit used in this README's header
- [GitHub Project board](https://github.com/users/chm-dev/projects/3) — roadmap and issue tracking

## License

[MIT](LICENSE) © 2026 chm-dev.

## Credits

- **Geist** and **Geist Mono**, under the [SIL Open Font License 1.1](https://fonts.google.com/specimen/Geist), shipped via `@fontsource-variable/geist` and `@fontsource-variable/geist-mono`.
- [xterm.js](https://github.com/xtermjs/xterm.js), [Monaco Editor](https://github.com/microsoft/monaco-editor), [Tauri](https://github.com/tauri-apps/tauri), [React](https://github.com/facebook/react), and [Lucide](https://lucide.dev) icons.
- FortuneSheet and FlexLayout.
