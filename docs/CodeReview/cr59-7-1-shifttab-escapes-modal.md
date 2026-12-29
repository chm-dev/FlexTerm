# CR #59 §7.1 — Shift+Tab escapes the Settings modal focus trap

- **Section:** docs/cr59-regression-test-plan.md §7.1
- **Branch:** `fix/cr-59-remediation`
- **Result:** FAIL (partial). Forward Tab trap and Esc focus-restore pass; the
  reverse (Shift+Tab) trap does not hold at the first focusable element.
- **Found by:** test-7-1, debug build via tauri-pilot, isolated
  `XDG_CONFIG_HOME=/tmp/cr59-7-1/config`, Linux / WebKitGTK, 2026-12-29.
- **Key files:** `src/hooks/useModalFocus.js`, `src/components/SettingsModal.jsx`

## Repro

1. Launch `npm run dev` (debug, pilot available). Click the terminal so
   `document.activeElement` is `TEXTAREA.xterm-helper-textarea`
   (aria-label "Terminal input").
2. Open Settings (`Ctrl+,`). Focus lands on the `.settings-modal` container.
3. Press `Tab` once → focus on the first focusable, the "Appearance" nav
   button (`BUTTON.settings-nav__item`).
4. Press `Shift+Tab` → focus leaves the modal and lands on
   `BUTTON.status-bar__open` ("Open in File Manager", outside the modal).
   The modal stays open; focus is now outside it.

Reproduced 4 times: twice with `tauri-pilot press "shift+Tab"` and twice
with `xdotool key shift+Tab` (X11/XTEST), including on a freshly reopened
modal. Forward `Tab` from the last focusable ("Done") correctly wraps to
the first, and a forward `Tab` pressed while focus is outside the modal
correctly pulls focus back to the first element — only reverse-at-first
escapes.

## Evidence

Focus sequence (all `inSettings: true`, `isBody: false` until the escape):

- Tabs 1–43 walk all 43 focusables (Appearance … Done).
- Tab 44 wraps: `Done` → `Appearance` (forward trap OK).
- Shift+Tab from `Appearance` → `BUTTON.status-bar__open`
  (`inSettings: false`, `modalPresent: true`).

Keydown instrumentation (capture-phase `window` listener installed via
pilot `eval` while on "Appearance", then `xdotool key shift+Tab`):

```json
[
  { "key": "Shift", "shiftKey": true, "target": "BUTTON.settings-nav__item is-active" },
  { "key": "Unidentified", "shiftKey": true, "target": "BUTTON.settings-nav__item is-active" }
]
```

WebKitGTK delivers Shift+Tab as `key: "Unidentified"` with
`shiftKey: true` — not as `key: "Tab"`. Forward Tab arrives as
`key: "Tab", shiftKey: false`, which is why the forward direction traps.

## Suspected root cause

`useModalFocus.js` `onKeyDown` early-returns unless `event.key === 'Tab'`
(line 19), so a Shift+Tab that arrives as `"Unidentified"` is never
intercepted: no `preventDefault()`, no `last.focus()`, and the browser
performs natural reverse tabbing out of the modal. The trap's
`shiftKey && active === first` branch is unreachable on this platform
for the reverse-wrap case.

Likely fix direction (not applied — test only): accept the
`"Unidentified"` key when `event.shiftKey` is true and the keydown target
is inside the modal (or handle by `event.key === 'Tab' || (event.shiftKey
&& event.key === 'Unidentified')`), preserving the existing
first/last/contains logic. Verify on Linux that a plain unshifted
`Unidentified` keydown (if any) is not misinterpreted.

## What passes in §7.1

- Forward Tab trap: full 43-element cycle, wraps last → first, focus
  never on `body`, terminal, or any outside element across 44 Tabs.
- Tab while focus is outside the open modal: pulled back to the first
  focusable (`contains` branch).
- Esc close: modal unmounts and `document.activeElement` returns to the
  exact pre-open element (`TEXTAREA.xterm-helper-textarea`, "Terminal
  input"), not `body` — verified immediately and after a 1 s settle.

## Note on restore after an escape

After a Shift+Tab escape, Esc still closes the modal, but focus stays
wherever it had escaped to (e.g. `status-bar__history`), because
`useModalFocus` restores the opener only when `activeElement` is
`document.body` at unmount. That guard is by design for close paths that
already placed focus; the escape itself is the defect.
