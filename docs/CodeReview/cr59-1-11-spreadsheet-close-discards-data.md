# CR59 §1.11 — spreadsheet edits lost when the tab is closed

**Verdict: FAIL** (live, debug build, 2026-12-29). Edits are persisted to
the workbook store while the tab is open, but closing the tab — fast
(within the 50 ms debounce window) or slow — removes the tab's
`spreadsheetData` from the persisted layout entirely. There is no
"reopen" that restores the edits: the node is gone.

## Repro (isolated config, debug build)

```
XDG_CONFIG_HOME=/tmp/cr59-1-11/config npm run dev
```

Spreadsheet tabs are in-memory only (no `.xlsx`/`.csv` open/save in
`SpreadsheetComponent`); "workbook data" lives in the backend config
store: `$XDG_CONFIG_HOME/com.flexterm.app/config.json` → `layout` →
tab node `config.spreadsheetData`. Verified by reading that file
directly after each step.

1. Command palette (`Ctrl+Shift+P`) → **New spreadsheet**.
2. Focus the grid, edit cells with real key presses
   (`press 1 1 1 Enter` → A1=`111`; `press 2 2 2 Enter` → `222`).
   After ~1 s the store contains both values — the normal
   50 ms debounce + 250 ms `scheduleSave` path works.
3. Timed run: `press 9 9 9 Enter`, then immediately click the tab's
   Close button (scripted back-to-back, `date +%s%N` markers).
   Measured **edit_end → close_end = 39 ms** (inside the ~50 ms
   window). After close + 3 s wait: no `spreadsheet` node in the
   persisted layout; `777`/`999` absent from the store; UI has 0
   `.spreadsheet-container`s.
4. Control run: new spreadsheet, edit `555`, **wait 1 s** (store
   confirmed to contain `555` *before* close), then click Close.
   After close: `555` absent, node gone. Closing discards the data
   regardless of timing.

Note: Ctrl+W cannot close mid-edit — `App.jsx`'s capture-phase
keydown handler returns early when `isTypingTarget(event.target)`
(`src/platform/shortcuts.js:154`, contenteditable counts), and the
FortuneSheet cell editor is a contenteditable div that keeps focus
after Enter. The Close button was used for both runs.

## Evidence

- Before close (normal path): `celldata` in `config.json` =
  `[{c:0,r:0,v:…111}, {c:0,r:2,v:…222}, {c:0,r:3,v:…999}]`.
- Fast close (39 ms): persisted tabs = `terminal-1`, `editor-1` only;
  no `spreadsheetData` anywhere.
- Slow close (after `555` confirmed persisted): same — node and
  `555` gone.
- Component-level auto test
  (`src/components/SpreadsheetComponent.test.jsx`, "flushes a pending
  debounced persist on unmount, exactly once") passes — the flush
  *does* call `onDataChange` on unmount. The loss happens downstream
  in `App.jsx`, not in the component.

## Suspected root cause

Ordering in the close path:

1. Tab close → `Actions.deleteTab` → `handleModelChange`
   (`src/App.jsx:1683`) saves **immediately and synchronously**:
   `saveLayout(buildLayoutJson(newModel))` with the **post-delete**
   model.
2. `buildLayoutJson` only writes `spreadsheetData` for nodes present
   in the model (`src/App.jsx:1527-1534`), so the closed tab's data
   is never serialized.
3. The component's unmount flush (passive effect,
   `SpreadsheetComponent.jsx:410-418`) runs only after the render
   commit — i.e. *after* that save. It calls
   `handleSpreadsheetDataChange`, which updates the orphaned
   `spreadsheetStatesRef[spreadsheetId]` entry and schedules a
   250 ms save — but the node is already deleted, so
   `buildLayoutJson` never writes it again.

So the unmount flush cannot persist anything for a closed tab; it
only helps when the component unmounts while the node still exists
(e.g. a layout-revision remount). Closing a spreadsheet tab
discards all of its workbook data unconditionally.

## Open question for the fix

What should close mean for a spreadsheet? Options: (a) dirty-guard
prompt like file-backed editors; (b) keep the data somewhere
recoverable (e.g. a closed-spreadsheets store / reopen entry);
(c) accept discard but then §1.11's expectation ("edits persisted
in the workbook data, not lost on unmount") should be re-scoped to
the remount case only. Not decided here — test only.
