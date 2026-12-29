# CR #59 §4.6 incidental finding: divider drag steals terminal focus

Found while testing §4.6 (rapid resize while typing). **Not** a resize-owner /
PTY problem: in the same runs every divider drag applied and the PTY size
converged correctly. This is a focus defect — keystrokes typed during (or
immediately after) a divider drag do not reach the terminal.

## Repro (debug build, `npm run dev`, isolated `XDG_CONFIG_HOME`)

1. Click the `Terminal input` (pilot `click e10`). Confirm
   `document.activeElement.className === "xterm-helper-textarea"`.
2. Drag the vertical FlexLayout splitter ~60 px with xdotool:
   `mousemove <splitterX+2> 700 mousedown 1 mousemove <splitterX+60> 700 mouseup 1`.
3. Immediately read `document.activeElement.className` → `"underline-links"`
   (a non-editable div), not the xterm textarea.
4. `xdotool type FOCUSPROBE` → no echo in the terminal.

During an 8-drag divider storm with concurrent `xdotool type` of
`echo CR59-4.6-MARKER-DIVIDER-STORM2` (typer overlapped drags #1–#3), the
marker never appeared in `.xterm-rows` (full-buffer scan: `hasStorm2: false`,
no partial echo). In an earlier fixed-grab attempt, keystrokes typed during
the drag instead landed in the **Editor** pane: welcome-text line 16 became
`scrollback between restarts.o CR59-4.6-MARKER-DIVIDER-STORM`
(see screenshots `/tmp/cr59-4-6/shots/divider2-storm-5-x1700.png`,
`final.png` — test artifacts, not committed).

## Evidence

- Focus probe (single drag, 2026-12-29): before `xterm-helper-textarea`,
  after `underline-links`; subsequent `FOCUSPROBE` produced no terminal echo.
- Divider storm v2 timeline: all 8 drags applied (splitterX 896 ↔ 1696,
  final 1275 ≈ baseline 1277); typer ran 14:43:42.782–14:43:43.809 across
  drags #1–#3, yet `.xterm-rows` contained no `STORM2` anywhere.
- Contrast: typing during **window** resizes (no mouse) is unaffected —
  `CR59-4.6-MARKER-WINDOW-STORM` executed exactly during 7 height resizes.

## Suspected root cause

The splitter's `mousedown` moves DOM focus away from xterm's hidden
textarea (to the splitter/container), and nothing refocuses the terminal
on drag end (no `focus()` restoration in `TerminalComponent` /
FlexLayout integration). Keystrokes then go to whatever widget holds
focus — the editor if it was last active, or nowhere.

## Fix direction (not applied)

Restore focus to the active terminal's textarea on splitter drag end
(e.g. `TerminalComponent` focus handle invoked after FlexLayout drag
completes, or prevent the splitter mousedown from moving focus), and
re-run §4.6's divider variant: marker typed during drags must reach the
terminal.
