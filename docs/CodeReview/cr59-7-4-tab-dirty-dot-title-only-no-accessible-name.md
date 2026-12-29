# CR #59 §7.4 — tab dirty dot: `title` only, no accessible name

## Result for §7.4 as written

PASS under the test criteria used for §7.4: the dirty indicator is not a
bare, attribute-less CSS circle. Live, the dot carries
`title="Unsaved changes — closing will discard them"`, its text content is
the `●` glyph (not a CSS-drawn circle), and the tab text differs between
clean and dirty states. The status-bar dirty indicator for the focused
editor carries a full accessible name.

## Deeper problem (not fixed)

The tab dot has **no `aria-label`, no `role`, and no visually-hidden text
alternative**. A `title` on a span that already has text content (`●`) is
a hover tooltip for sighted mouse users; under the accessible-name
computation it does not replace the content as the element's accessible
name, and the live accessibility tree exposes no separate node for it —
the tab is announced as just `●cr59-7.4.txt`. A screen-reader user
navigating tabs therefore does not get "unsaved changes" from the tab,
unlike the status bar.

## Repro

Debug build, isolated config:

```
XDG_CONFIG_HOME=/tmp/cr59-7-4/config npm run dev
XDG_CONFIG_HOME=/tmp/cr59-7-4/config src-tauri/target/debug/flexterm "/tmp/cr59-7.4.txt"
```

Then type one character into the file editor (dirty state; disk file
unchanged) and inspect via `tauri-pilot eval`.

## Evidence (live, 2026-12-29)

Clean state:

- No `.editor-tab-dirty-dot`, no `.status-bar__dirty`.
- Tab: `textContent: "cr59-7.4.txt"`, `title: "/tmp/cr59-7.4.txt"`,
  `ariaLabel: null`.

Dirty state (after typing `X`):

- Tab dot:
  ```html
  <span class="editor-tab-dirty-dot" title="Unsaved changes — closing will discard them">●</span>
  ```
  `aria-label: null`, `role: null`, `aria-hidden: null`,
  `textContent: "●"`, computed `color: rgb(201, 244, 90)`,
  `fontSize: 8px`.
- Tab: `textContent: "●cr59-7.4.txt"` (only the `●` glyph differs from
  clean), `.flexlayout__tab_button_content` still exactly
  `"cr59-7.4.txt"`, `aria-label: null`, `title: "/tmp/cr59-7.4.txt"`.
- Accessibility tree (`tauri-pilot snapshot -i`): tab appears as a single
  generic `"●cr59-7.4.txt"` — no node carrying the "Unsaved changes"
  text.
- Status bar (focused editor only):
  ```html
  <span class="status-bar__dirty" role="status" title="Unsaved changes" aria-label="Unsaved changes">●</span>
  ```

Source: `src/App.jsx` `iconFactory` (dirty dot, `title` only) vs
`src/components/StatusBar.jsx` (dirty indicator with `role="status"` +
`aria-label`).

## Suspected root cause

The tab indicator was given a tooltip (`title`) as its text alternative,
whereas the status-bar indicator was given the proper pattern
(`role="status"` + `aria-label`). The tab dot's `title` was treated as
sufficient, but for a non-interactive span with text content it does not
produce an accessible name, and FlexLayout renders the whole tab button
as one generic node, so the dot's title is not surfaced in the
accessibility tree at all. The status bar also only reflects the
*focused* editor (`src/platform/statusBar.js`), so a background dirty
tab has no accessible dirty indication at all.

## Suggested direction (not implemented)

Give the tab dirty indicator a real accessible name (e.g. `aria-label`
on the indicators wrapper / dot, with the decorative `●` marked
`aria-hidden="true"`, or visually-hidden "Unsaved changes" text), and
re-check with `tauri-pilot snapshot -i` that the tab's accessible name
or a child node conveys "unsaved changes". Keep the `title` for hover.
