# Progress log

Condensed chronological reference for this port, **newest first**: what was
done, key decisions, and outcomes. Consult on demand when you need the why or
the proof — do **not** read this at session start; read `HANDOFF.md` first.

---
## 2027-01-01 — #89 and #90 accepted, committed, pushed

- User accepted the live-verified #90 handover together with both follow-ups
  (type-to-filter from anywhere; no focus loss on menu activation) and #89.
- Landed on `main`: `3c22f24 chore(deps): patch zbus to 5.19.3 to clear the
  audit gate` (`fixes #89`) and `be41bb0 fix(menus): one reliable focus ring,
  guarded keys, type-to-filter` (`fixes #90`); the docs update follows in this
  commit. Both cards moved to Done, both issues close on push.
- CI after the push is green: run `53199063933` passed `windows-latest` and
  `ubuntu-24.04` including the Rust dependency audit, so the #83 red gate is
  gone; `docs/ci.md` and the AGENTS CI note updated to match. Both bundles
  uploaded as artifacts.
- Live-debug scratch (`.live-tmp/`, `.live-backup/`, `live-evidence/`) deleted
  after `config.json` was confirmed byte-identical to its pre-live backup. The
  WebKitGTK/X11 driving recipe that made this verifiable (pilot Unix socket +
  private `XDG_RUNTIME_DIR`, PID-namespace caveat, `import -window` instead of
  pilot's blank screenshots, DOM coordinates = screen coordinates) is now in
  `DEBUGGING.md`, so the next session does not rediscover it.

---
## 2027-01-01 — #90 follow-up: activating a menu option must not drop focus

- User: after choosing any option (language, terminal context menu items)
  focus is lost. Reproduced live: activating an item unmounts the focused
  button, and WebKit leaves `document.activeElement` = `body`; the status-bar
  copy menu lost it twice over — the opening right-click on a non-focusable
  span blurs the working surface to `body` first, so its "restore the previous
  element" guard (`previous !== document.body`) had nothing to restore to.
- Fixes: terminal context menu items now close with `closeContextMenu(true)`
  (prefer the live xterm textarea, else the pre-menu element); the editor
  status-bar controller gained `focus()`, and the language and File actions
  menus hand focus to the editor they act on instead of to the status-bar
  toggle (or, for file actions, to nothing); the guard keeps a real restore
  target — `useMenuKeyboard` captures `document.activeElement` **before** it
  focuses the first item (the old order captured the menu's own item, i.e. the
  node it was about to unmount — found only by instrumenting the teardown and
  reading it through pilot logs), and a refcounted `focusout` tracker remembers
  the last focused element outside any `[role="menu"]` so a blur caused by the
  opening click is recovered. Teardown restores only when focus is genuinely
  lost (`body` or a detached node), so actions that place focus themselves
  (Search in terminal) are left alone.
- Live (WebKitGTK 2.52.6): click "Clear terminal" → xterm textarea focused;
  Enter on "Search in terminal" → focus lands in the search box, not restored
  over; Escape from the terminal and copy menus → terminal textarea; Enter in
  the copy menu → terminal textarea (was `body`); mouse click on a language
  option and Enter on Minimap → Monaco `inputarea` focused; Escape from File
  actions / the language menu → the opener toggle with its ring. Type-to-filter
  still works after the change (filter `py`, caret 2, list → Python).
- Tests: guard cases for teardown restore, blur-recovered surface, and
  not overriding an action's own focus; TerminalComponent activation-restore;
  StatusBar asserts activation calls the controller's `focus` and returns focus
  to the editor. Frontend 46 files / 660 tests; Rust fmt/clippy/check + 219
  tests; full `npm run build` exit 0. `Cargo.lock` unchanged since the green
  `cargo audit` earlier the same day (four allowed warnings).

---
## 2027-01-01 — #90 follow-up: typing anywhere feeds the language filter

- User asked that, with the language dropdown open, typing should reach the
  search box wherever focus is. The guard routes printable keys and Backspace
  to `onType`/`onBackspace` **only for menus that supply them**: letters typed
  on an option, on the opener, or in a terminal focus the filter and edit the
  query (caret placed after the new text once it renders); the menu's own field
  keeps native typing so characters never double up; Space stays native so it
  still activates the focused option; Ctrl/Meta/Alt chords are untouched;
  filter-less menus behave exactly as before (`defaultPrevented: false`).
- Live (same harness as above): focus on the JavaScript option, typed `p`, `y`
  → filter "py", caret [2,2], list narrowed to Python; focus moved into an xterm
  textarea, typed `j`, `s` → "js" → JSON only; Backspace typed on the opener →
  "j"; Enter → JavaScript applied; Space on the current option → activated and
  the menu closed. Letters typed in the terminal context menu changed nothing.
- Tests: routing/own-field/Space/chord cases in `menuKeyboardGuard.test.js`,
  plus a Dropdown case for a letter and a Backspace taken from outside the
  input. Frontend 46 files / 656 tests.

---
## 2027-01-01 — #90 menu focus fixed, driven and verified LIVE on WebKitGTK

- Live probes (tauri-pilot real key events + X11 `import` window captures,
  WebKitGTK 2.52.6) produced the real root causes the jsdom rounds missed:
  1. `:focus-visible` stays unmatched for the script focus a menu sets right
     after a mouse open — File actions at open: `activeElement` = first item,
     `:focus` true, `:focus-visible` false, computed `outline-style: none` →
     nothing painted. The first keypress flips WebKit's modality, so the ring
     showed only half the time — the reported "chaos". The language dropdown
     had a second fault: `.dropdown__options` scrolls, and a scroll box clips
     outlines, so the 2px-offset ring was cut (first option = bottom sliver).
  2. There is no native ArrowLeft/ArrowRight focus traversal in this WebView:
     on a bare page in the same view arrows move no focus at all, and the old
     container handler already covered menu items. The escape hatch was the
     filter input, where Left/Right were deliberately allowed — after focus
     left the menu, the container handler no longer ran for the key.
- Fix: menu items and both status-bar menu openers are styled on `:focus`
  (the original ring: 1px `--accent-2-border`, 2px offset); the option list
  got a 4px ring gutter inside its scroll box; each menu installs one
  document-capture guard (`installMenuKeyGuard` + `useMenuKeyboard`) owning
  Escape/Tab/Enter/Up/Down/Home/End and swallowing Left/Right anywhere while
  open — filter input included, caret movement sacrificed. Navigation
  self-heals after focus drift; a guard whose menu unmounted is inert. This
  replaced `handleMenuKeyDown`, the per-menu Escape listeners, and the
  should-focus flags.
- Live re-verification (real mouse + real keys + `import` crops): ring paints
  at open in the language, File actions, terminal context, and status-bar copy
  menus, all four sides on the first option; Up/Down skip disabled items and
  wrap; Home/End jump; Left/Right do nothing from an item, from the filter, and
  from a target outside the menu; ArrowDown after a drift pulls focus back in;
  Enter activates (language switch; "Open" raised the real native file dialog,
  cancelled again); Escape/Tab close with the ring back on the opener; filter
  type-ahead still selects.
- Tests: new `menuKeyboardGuard.test.js` (7) and `useMenuKeyboard.test.jsx`
  (4); Dropdown/StatusBar/TerminalComponent now assert dead horizontal arrows.
  Frontend 46 files / 654 tests; Rust fmt/clippy/check + 219 tests; `cargo
  audit --file src-tauri/Cargo.lock` exit 0 (four allowed warnings).
- Live-run hygiene: tool calls each run in their own bwrap PID namespace, so the
  debug app was launched inside a long-running job with a workspace
  `XDG_RUNTIME_DIR` (reachable pilot socket) and a flag-file stopper.
  `config.json` restored byte-identical after the session (the app's own
  `config.json.bak` holds the same pre-live state); only
  `terminal-history/terminal-…497.json` scrollback was rewritten.

---
## 2027-01-01 — #90 standardization REJECTED in live acceptance

- User live test on WebKitGTK: dropdown option focus invisible (Up/Down), and
  Left/Right native focus traversal still chaotic across menus as before.
- Diagnosis (unverified live): WebKitGTK likely does not match
  `:focus-visible` for programmatic `.focus()` (ring never paints on
  Up/Down); our container-level keydown suppression did not stop the native
  traversal (possibly it is not a keydown default, or Left/Right allowed in
  the filter input lets focus escape the menu and wander the page).
- All prior #90 rounds were jsdom-verified only — insufficient for focus
  behavior. Next round must be driven live (tauri-pilot/CDP per
  DEBUGGING.md) before any handover. #90 back to In progress; #89 unchanged;
  working tree still uncommitted.

---
## 2027-01-01 — #90 focus indication standardized across menus

- User found two coexisting focus indicators (global `:focus-visible` ring +
  the new `is-active` highlight) and left/right arrows walking focus across
  menus via WebKitGTK's native traversal.
- Standardized on the single global focus ring: removed the `is-active` and
  dropdown `:focus-visible` styles (the marker class/data attribute stays as
  an unstyled hook); the DOM-focused option is the only indicator.
- `handleMenuKeyDown` (all context menus) and `Dropdown` now swallow
  ArrowLeft/ArrowRight so native traversal cannot move focus out of a menu;
  editable fields keep caret movement.
- Tests assert one focused option, Enter selection, horizontal-arrow
  suppression, and caret freedom in the filter. Frontend 44 files / 642 tests
  and the full `npm run build` (both Linux bundles) pass; Rust source is
  unchanged since the previous green run.
- #89 stays In Review; #90 is In Review again after this standardization. No
  commit, push, merge, app launch, or live-config mutation.

---
## 2027-01-01 — #90 active-item indicator follow-up handed over

- Added an explicit `is-active` class and `data-active` marker to the reusable
  dropdown. Arrow navigation and option focus now update exactly one visible
  active item; the high-specificity active style cannot be overridden by the
  existing terminal-context-menu button rules.
- Added generic and StatusBar regression coverage for the active indicator and
  Enter selection. Generated CSS was checked for the active rule.
- Verification: full frontend 44 files / 642 tests and 219 Rust tests passed;
  full `npm run build` exited 0 and produced both Linux bundles. The audit
  remains clean with four pre-existing allowed warnings.
- #89 remains In Review; the active-indicator #90 handover is In Review. No
  commit, push, merge, app launch, or live-config mutation has been made.

---
## 2027-01-01 — #90 reusable dropdown revision handed over

- Extracted a generic controlled `Dropdown` component supporting string or
  `{ value, label, disabled? }` options, optional case-insensitive filtering,
  selected-value indication, custom classes/data attributes, arrow/Home/End
  navigation, Enter selection, and Escape/Tab close with focus restoration.
- StatusBar now reuses that component while retaining popup positioning,
  outside/context-menu dismissal, stale-controller guards, the current
  language marker, `changeLanguage`, and bounded scrolling.
- Added direct generic-component coverage and a StatusBar integration test for
  arrow navigation followed by Enter selection.
- Verification: full frontend 44 files / 641 tests and 219 Rust tests passed;
  Rust check, fmt, and clippy passed. The audit exited 0 with no vulnerabilities
  and four pre-existing allowed warnings. Full `npm run build` exited 0 and
  produced both Linux `.deb` and AppImage bundles.
- #89 remains In Review; the revised #90 handover is In Review. No commit,
  push, merge, app launch, or live-config mutation has been made. Live WebView
  verification and both CI jobs after acceptance remain.

---
## 2027-01-01 — #89/#90 implemented and handed over on main

- Work is directly on `main` at the user's instruction. #89 updates only
  `zbus` and `zbus_macros` from 5.19.2 to the minimal compatible patched
  5.19.3 in `src-tauri/Cargo.lock`; the manifest constraint remains
  `zbus = "5.19"`, and no advisory is suppressed.
- #90 adds a labelled, autofocused filter to the existing upward language
  menu. Matching is case-insensitive against display names and language ids;
  clearing restores the full list, no matches have an explicit state, and
  current-language, controller, keyboard, focus, stale-menu, and scrolling
  behavior are preserved.
- Verification: full frontend 43 files / 636 tests and 219 Rust tests passed;
  Rust check, fmt, and clippy passed. `cargo audit --file
  src-tauri/Cargo.lock` exited 0 with no vulnerabilities and four
  pre-existing allowed warnings. Full `npm run build` exited 0 and produced
  both Linux `.deb` and AppImage bundles.
- No commit, push, merge, app launch, or live-config mutation has been made.
  Both board items are **In Review** awaiting user acceptance; live WebView
  verification and both CI jobs after the accepted push remain.

---
## 2027-01-01 — Accepted batch merged into main

- User accepted the handover. Committed all batch changes, including the Monaco
  paste fix, as `80050b6`; merged into `main` as `924e360`.
- #82 remains Backlog/later. Final verification: 43 frontend files / 634 tests,
  219 Rust tests, Rust fmt/check, and a successful full `npm run build`.

---
## 2027-01-01 — Status-bar revision and Monaco paste fix verified

- Finished the status-bar revision: an accessible upward-opening language
  menu with current-language indication, dismissal/focus handling, the green
  globe icon, and dot dividers; File actions and #85 copy menus remain intact.
- Added native Monaco paste routing in `src/platform/editorPaste.js`: read via
  the existing `readClipboardText` IPC and trigger Monaco's built-in paste
  handler. The existing Paste command is reused for context-menu use; browser
  clipboard behavior remains unchanged when native IPC is unavailable.
- `EditorComponent` handles the configured paste shortcut in window capture
  before terminal document listeners; other paste gestures and outside targets
  are untouched.
- Live separate dev-instance verification used isolated XDG config/cache
  directories. The WebView reported `navigator.clipboard` available,
  `EditContext` undefined, and `document.queryCommandSupported('paste')`
  returned true; both Ctrl+V and the actual context-menu Paste item inserted
  test text.
  Test instances were stopped and live config was not modified.
- Verification: focused 49 tests (including StatusBar 23/23), full frontend 43
  files / 634 tests, Rust fmt/check, and 219 Rust tests passed. Full
  `npm run build` completed with exit 0 and produced both `.deb` and AppImage
  bundles.
- Remaining: user acceptance of #85/#87/#88, manual Ctrl+Shift+V and terminal
  Ctrl+V checks, and Windows live paths.

---
## 2027-01-01 — #85/#88/#87 batch implemented and handed over

- Work is on `batch/85-88-87`; #82 remains Backlog/later. All three board
  items are **In Review**, not Done. At that point, no commit, push, merge,
  app launch, or live-config mutation had been made.
- #85: PID copy icon removed; right-click copy menus now copy PID digits, raw
  terminal cwd, and raw editor path with keyboard/outside dismissal.
- #87: focused editor File actions and language selector moved into StatusBar
  through a per-editor controller registry; floating controls were removed and
  #85 copy menus preserved.
- #88: Linux-only 1×1 initial sizing and WebKitGTK request suppress Tao's
  800×600/GTK implicit floor before saved-bounds restoration; Windows, quake,
  settings, and `.resizable(false)` behavior are unchanged.
- Verification: frontend 42 files / 622 tests passed; Rust fmt/check and 219
  tests passed. The first full build hit transient AppImage `ETXTBSY`; the
  retry succeeded and produced both `.deb` and AppImage bundles. Live X11,
  WebView, native-dialog, focus, and Windows checks remain for user acceptance.

---
## 2027-01-01 — #88 and #85 implemented on the batch branch

- #88: Linux-only initial 1×1 window sizing plus a 1×1 WebKitGTK size request
  suppress Tao's 800×600 fallback and the WebKit natural minimum before the
  existing saved-bounds resize. `.resizable(false)`, quake/settings, and
  Windows paths are unchanged. `cargo fmt --check`, `cargo check --all-targets`,
  and all 219 Rust tests passed; live X11 verification remains.
- #85: replaced the PID copy icon with right-click copy menus for PID, raw
  terminal cwd, and raw editor path, including keyboard/outside dismissal and
  focused tests. Frontend suite: 42 files / 617 tests passed; React production
  build passed. Live WebView/Windows checks remain.
- #87 is being handled next in a separate max-effort subagent task. No commit,
  push, merge, app launch, or live-config mutation has been made.

---
## 2027-01-01 — #88 Linux 600 px floor investigated

- Confirmed the existing observation at PROGRESS.md:2422–2425: quake heights
  below ~42% floor at 600 px on a 1440 px monitor.
- Source investigation traced the floor to Tao's 800×600 fallback when no
  initial inner size is supplied, combined with GTK fixed-size hints for a
  non-resizable Linux window; it is not a FlexTerm-defined minimum.
- No source edits were made during investigation. A separate implementation
  task is evaluating suppression of those implicit floors without changing
  quake, saved-bounds, or Windows behavior.

---
## 2027-01-01 — Batch branch created for #85, #88, and #87

- Created `batch/85-88-87` from clean `main` at `9a2bbab`; #82 is deferred.
- The bundle is being orchestrated in separate subagent tasks. No commit, push,
  or merge has been made.
- Current GitHub check: CI run `53049098316` passed on both OSes; #71–#73 are
  Done, while #74–#79 remain open manual-test items assigned to chm-dev.

---
## 2026-12-31 — Landing page update committed, merged, and deployed

- Committed the accepted landing-page update as `084ea4a` on
  `experiment/landing-manual-heartbeat`, merged it into `main` as `8e6a5bc`, and
  pushed `main`.
- GitHub Pages run `53048426398` succeeded. CI run `53048426413` also succeeded
  on `ubuntu-24.04` and `windows-latest`.
- Verified https://chm-dev.github.io/FlexTerm/ serves the repeated Demo section
  and that the live `index.html`, `site.css`, `site.js`, and generated `demo.css`
  hash-match the merged local files.

---
## 2026-12-31 — Repeated Demo before Keyboard shortcuts with alternating backgrounds

- Added a second functional Demo section immediately before Shortcuts, with
  unique IDs and a shared manual-only overlay controller for both buttons.
- Made section backgrounds explicitly alternate canvas/ink-1 throughout the
  main page, including Motion, Screenshots, the repeated Demo, Shortcuts and
  Platforms. Updated `site/index.html`, `site/assets/css/site.css`,
  `site/assets/js/site.js`, `site/README.md` and `HANDOFF.md`.
- Verification: `npm test -- --run` passed 42 files / 612 tests on the final
  rerun; `npm run build` passed and produced the Linux `.deb` and AppImage.
  Firefox 162 Marionette verified both trigger paths and focus restoration,
  section order, computed background colors, scroll invariance and narrow
  layouts. The user accepted the handover and requested commit, merge, and
  GitHub Pages deployment.

---
## 2026-12-31 — Open Console tada animation; more pronounced and frequent

- Replaced the heartBeat-style scale pulse with a tada-style scale-and-rotation
  wobble patterned after [animate.css `tada`](https://github.com/animate-css/animate.css/blob/main/animate.css).
  The repeat is now five seconds, with a short active sequence and quiet pause;
  it still stops while open and under reduced motion. No commit or push was made.

---
## 2026-12-31 — Open Console heartbeat aligned with animate.css heartBeat

- Replaced the glow-only pulse with a restrained scale-based double beat
  patterned after [animate.css `heartBeat`](https://github.com/animate-css/animate.css/blob/main/animate.css).
  The eight-second cycle and long quiet pause are retained; the animation still
  stops while open and under reduced motion. No commit or push was made.

---
## 2026-12-31 — Manual landing dropdown, Open Console heartbeat, centered glowing header; uncommitted

- Reverted the previous split-view experiment to the initial `main` state and
  renamed the dedicated branch to `experiment/landing-manual-heartbeat`.
- Removed all scroll-driven console behavior. The landing-page console now
  opens and closes only through the big button, Console dock, Close or Esc;
  scrolling never changes its state.
- Added two subtle Open Console glow beats at the start of each eight-second
  cycle, stopping while open and under reduced motion. Centered the opened
  terminal's Launch button and added restrained header/button glow; rebuilt
  the generated static demo CSS.
- Updated `site/index.html`, `site/assets/css/site.css`,
  `site/assets/js/site.js`, `site/demo/src/demo.css`,
  `site/assets/demo/demo.css`, `site/README.md` and `HANDOFF.md`.
- Verification: `npm test -- --run` passed 42 files / 612 tests; `npm run build`
  passed and produced the Linux `.deb` and AppImage. Firefox 162 Marionette
  checks passed for scroll invariance, manual controls, heartbeat start/stop,
  focus, narrow layouts and centered Launch geometry. No commit or push made.

---
## 2026-12-31 — #83 merged; GitHub Actions green on both OSes

- Committed as `329dcef`, merged into `main` as `0d10a3c`, and pushed;
  the fix branch was deleted. The merge closed #83, and the board item is
  Done.
- GitHub Actions run `53037243344` passed on `ubuntu-24.04` and
  `windows-latest`, including the Rust dependency audit, tests, and bundle
  builds. The report-only npm audit emitted its expected exit-code-1
  annotations for known no-fix DOMPurify/uuid findings; the run exited 0.

---
## 2026-12-31 — #83 CI audit fixed; CI restricted to main; handover accepted

- Branch `fix/ci-audit-main`; no commit made. The failed run
  `52780861798` identified RUSTSEC-2026-0740 (`zbus` 5.19.1) and
  RUSTSEC-2026-0741 (`zvariant` 5.15.1) on both OSes.
- Updated only the affected lockfile entries: `zbus`/`zbus_macros`
  5.19.2, `zvariant` 5.15.2, and `zvariant_utils` 4.2.1. The existing
  `zbus = "5.19"` manifest requirement accepts the patched release.
  `cargo audit` now passes; four existing non-failing warnings remain.
- `.github/workflows/ci.yml` now triggers only on pushes to `main`
  (including PR merges); all-branch push, `pull_request`, and
  `workflow_dispatch` triggers were removed. `docs/ci.md` updated.
- Verification: `npm test -- --run` = 42 files / 612 tests passed;
  `cargo test --locked` = 219 passed; Rust check, fmt, and clippy passed;
  `npm run build` passed and produced the Linux `.deb` and AppImage.
  `npm audit --omit=dev` remains report-only with six known no-fix
  DOMPurify/uuid findings.
- User accepted the handover and requested commit/push/merge on 2026-12-31.
  Commit and main-branch CI validation are pending at the time of this entry.

---
## 2026-12-31 — S14 accepted and merged; landing page deployed to GitHub Pages

User accepted round 4, pushed one final CSS correction (`4cb0eb5`: quake
demo section ink background and bottom hairline, reduced section
padding), and asked to retain it, merge to `main`, and orchestrate a
GitHub Pages deployment.

- **Merge (`35fc8b8`):** `session/s14-readme-pages` merged into `main`
  with `--no-ff` (`Merge branch 'session/s14-readme-pages' (#86)`),
  retaining `4cb0eb5`. #86/#18/#22 were auto-closed by the merge and are
  Done on the board; a deployment note was added to #86. The branch was
  deleted locally and on `origin`.
- **Hosting:** enabled GitHub Pages with Actions as source
  (`build_type=workflow`, HTTPS enforced) via the REST API. Added
  `.github/workflows/pages.yml` (`350f333`): `main` pushes touching
  `site/**` or the workflow, plus `workflow_dispatch`; `contents: read`,
  `pages: write`, `id-token: write`; `github-pages` environment;
  checkout@v7, configure-pages@v6, stage `site/` into `_site` excluding
  `site/README.md` and `site/demo/`, upload-pages-artifact@v5, then
  deploy-pages@v5. Canonical, `og:url`, `og:image` and `twitter:image`
  now use absolute `https://chm-dev.github.io/FlexTerm/...` URLs;
  runtime asset links remain relative. `site/README.md` hosts the
  hosting note, and the repository Website field points at the site.
- **Deploy:** workflow run `52982150670` green; the site returns 200 for
  `/FlexTerm/`, index, CSS/JS, fonts, screenshots, media, manifest,
  `og-image.png` and `LICENSE`; the excluded README and demo sources
  return 404. Live runtime files hash-match `site/`, including the
  user's `4cb0eb5` CSS. No custom domain.
- **Verification:** `npm test -- --run` = 42 files / 612 tests green on
  `main`. Fresh `pages-qa-glimmer` QA **PASS** on the live site via
  headless Chromium/CDP: page byte-identical to `site/index.html` at
  `350f333`; all runtime assets 200 (including four woff2 fonts and
  all 13 images); excluded README/demo sources 404; canonical, `og:url`,
  `og:image`, `twitter:image` correct; 25/25 initial requests with 0
  failures and 0 console messages; section order plus 6 one-sentence
  feature cards; dock and big button open the overlay with 3 tabs;
  downward auto-open at scrollY=2700 and close on upward scroll; no
  horizontal overflow at 1440 (1425/1425) or emulated 375px, where the
  demo trigger/overlay and dock are hidden. QA screenshots:
  `/tmp/pages-qa-desktop.png`, `/tmp/pages-qa-desktop-overlay.png`,
  `/tmp/pages-qa-desktop-autoopen.png`, `/tmp/pages-qa-narrow.png`.
  No app code changed; no full Tauri build (S14 was docs/site-only).

---
## 2026-12-31 — S14 round 4: direction-aware auto open/close, six one-sentence component features, In motion before Screenshots, README LLM-built note + badges; handed over, awaiting user acceptance

User round-4 feedback 2026-12-31 on the round-3 landing page: the
terminal auto-opened at the right place but did not close when
scrolling back up; the Features section was still too verbose; and
the In motion section should come before Screenshots. Latest
clarification: the previous component-based feature points/layout
were fine — keep the six component groups in order/layout, one short
high-level sentence each, dropping hotkeys info and deep stack
details, and include tiled-by-dragging. Layout/order and quake
default/only clarity were to be kept. Work continued on
`session/s14-readme-pages` after the round-3 handover `fdc1c78`;
fresh round-4 workers only (old workers not reused, per user
instruction); branch stays unmerged.

- **Direction-aware auto-open/close (site, `c528fe2`):** auto-open
  fires only on a downward scroll, once the “The product is the
  visual.” Screenshots heading (`#screenshots-title`) has been on
  screen and its top reaches 42% of the viewport height (after ≥24 px
  of scrolling, 6 px direction hysteresis). An auto-opened console
  retracts on an upward scroll and never auto-opens on an upward
  pass; auto-hide retracts it when the Shortcuts (`#shortcuts`)
  section top reaches the overlay bottom +24 px. Manual opens
  (big button / Console dock) stay open; manual close disarms until
  the heading is back below the 42% line +48 px. Hero, demo, Features
  and In motion never auto-open. Measured at 1440×900
  (Firefox/Selenium): first open y=2688, titleTop 377; auto-hide
  y=4599 (overlay 612 px, Shortcuts doc top 5185); closes on the
  first 10 px scroll up (y=2690) and stays closed to the top, then
  reopens only on the downward pass (y=2699). Threshold values are
  browser-dependent.
- **Features (site, `c528fe2`):** six component groups in the
  previous order/layout — Quake console, Terminal, Editor,
  Spreadsheet, Launch panel, Settings — each exactly one short,
  high-level sentence (no hotkeys info, no deep stack details such
  as xterm.js/WebGL/Monaco/FortuneSheet/shell lists). Lead-in
  “runs only as a quake console; no normal-window mode.” kept. An
  intermediate four-long-bullet attempt was superseded by the latest
  clarification. **Section order:** Hero → demo → Features →
  **In motion** → **Screenshots** → Shortcuts → Platforms.
  TRY IT lime tag/arrow, right-edge centered Console dock, plain
  technical copy and quake default/only clarity retained.
- **README (`44c1328`, `010cccc`):** LLM-built blockquote under the
  hero screenshot — 90% of the app created using self-hosted LLM
  models (70% Muse Glimmer 1.5, 20% Qwen4 35B) and 10% DeepSeek
  v4.1 (1017 and 1214) via hosted API. Five centered shields.io
  badges immediately below the lockup, before the italic pitch:
  License MIT (→ `LICENSE`), platforms, Tauri 2, React 18,
  LLM-built 90% self-hosted. No CI/build/release/download badge.
- **User-owned README badge edits (retained, `ed5386e`, `85826d8`):**
  platform badge label shortened to `Win_x64`; LLM badge restyled
  to `Local_LLM-built` with `labelColor=C9F45A` (Tauri `logoColor`
  fixed from a raw `#` fragment to `C9F45A`, stray `ede` line
  removed) — the user explicitly said these were their changes and
  to commit them.

Commits: `44c1328`, `010cccc`, `c528fe2` (task-22 site),
`ed5386e`, `85826d8`, plus this handover docs commit. Board
#86/#18/#22 went In review → In progress (round-4 feedback comment
on #22, task-23) → In review; no merge, close, or Done.

Verification: QA (task-24) **PASS** at `85826d8` — headless Firefox
162 + Selenium at true 1440×900: no auto-open through hero/demo/
Features/In motion; first open y=2688 (titleTop 377); auto-hide
y=4599; close on first 10 px scroll up, stays closed upward,
reopens only on downward pass; manual stays (y=500/4500/back up),
Esc returns focus to the trigger, dock open/close, no focus steal
on auto-open; deep links `#shortcuts`/`#screenshots`/`#features`
stay closed; six features × exactly one sentence, no hotkeys/deep
stack; order as above; README blockquote/badges (5 × 200
image/svg+xml, alt texts, no CI/release badge) and local links
intact; TRY IT tag/arrow rects above the button, hidden <960 px;
dock right=1440, centerY=450; demo renders FlexLayout (3 tabs);
zero external resource loads; 42 local site refs and 15 external
links all 200; no horizontal overflow 1440–500 (375 via the ≤959 px
behaviour — Firefox headless minimum window 500 px); `npm test --
--run` = 42 files / 612 tests green. No full Tauri build
(docs/site-only); no app code changes.

Worker performance report (round 4):
- **s14-deepseek-site-r4** (task-22) — grade **A**: direction-aware
  auto open/close, concise six-component features, section reorder,
  thorough checks; QA passed first pass.
- **s14-glimmer-docs4** (tasks 23, 26, 27, 28, 29, 24, 25) — grade
  **A**: fast round-4 board/comments, README LLM note/badges, clean
  handling of the user's badge edits (removed stray `ede`, fixed
  raw `#`, retained `Local_LLM-built` label), thorough QA PASS,
  accurate handover/push.
- Old workers were not reused per user instruction (round-3 workers
  `s14-glimmer-readme` stopped by user; `s14-glimmer-shots`/`clip2`/
  `docs3` and `s14-deepseek-site` idle); no round-4 output from them.

Lesson: fresh round-4 workers plus user-owned README badge edits
converged cleanly; QA confirmed direction-aware auto behaviour and
six one-sentence component features first pass.

## 2026-12-31 — S14 round 3: auto-open moved lower, features to two bullets, plain technical copy, TRY IT label, right-edge Console dock; handed over, awaiting user acceptance

User round-3 feedback 2026-12-31 on the reworked landing page: the
auto-open scroll trigger was too early; feature descriptions were whole
sections rather than a couple of bullets; and the site language was too
marketing/sales-driven. Layout/order were liked and kept; quake-console
default/only positioning was to be retained. Rework continued on
`session/s14-readme-pages` after the `fff4947` handover; branch stays
unmerged.

- **Auto-open/hide:** auto-open no longer fires on the demo section. The
  console now opens only after the “The product is the visual.” Screenshots
  heading (`#screenshots-title`) has been on screen and its top reaches 42%
  of the viewport height (after ≥24 px of scrolling); hero/demo/Features
  never auto-open. Auto-hide retracts an auto-opened console when the
  `#motion` (In motion) section top reaches the overlay bottom +24 px.
  Manual opens (big button / Console dock) stay open; a manual close
  disarms auto-open until the heading is back below the 42% line +48 px.
  Measured at 1440×900: Chromium ≈1953 / ≈3795 (doc tops 2331 / 4431,
  overlay 612 px, heading first seen ≈1431); Firefox/Selenium ≈1955 /
  ≈3816 (doc tops 2333 / 4452) — threshold values are browser-dependent,
  the 42% / overlay-bottom+24 formulas are what the code implements.
  `site/README.md` and the demo hint quote the triggers in plain words.
- **Features:** six groups, same order and layout, each now exactly two
  concise bullets (no long paragraphs/sections). Facts still condensed
  from the README; no “Quake mode” optional framing.
- **Copy/tone:** hero, section ledes, feature bullets, demo hint,
  shortcuts, platforms and footer rewritten to short, plain, technical,
  developer-oriented copy — no marketing/sales fluff. The exact heading
  “The product is the visual.” was kept; quake-console default/only
  clarity retained.
- **TRY IT:** a static, contrasting lime “TRY IT” tag with a decorative
  arrow (`aria-hidden`, `pointer-events: none`, not interactive) now
  points down-right at the big “Open the console” button, without covering
  its label. Hidden with the demo at <960 px.
- **Console dock:** moved from bottom-right to flush against the right
  viewport border (`right: 0`), vertically centered (`top: 50%`,
  translateY(-50%)), still above the overlay and hidden <960 px.
  `site/LICENSE` and all prior rework work are intact.

Commits: `e57386e` (task-17 site rework), `b0d0cb6` (comment/README-only
threshold follow-up), plus this handover docs commit. Board #86/#18/#22
went In review → In progress (round-3 feedback comment on #22, task-18)
→ In review; no merge, close, or Done.

Verification: QA (task-19) **PASS** at `e57386e` — headless Firefox
162 + Selenium: no auto-open through hero/demo/features; opens at the
42% Screenshots-heading line; auto-hide at the In motion / overlay-bottom+24
line; manual stays, disarm/re-arm, Esc/Close focus return, no focus steal
on auto-open; TRY IT tag/arrow rects with a 6 px gap above the button;
dock `[1400, 400.6, 40×98.8]`, right=1440, centerY=450 at 1440×900 and at
every scroll position tested; six feature groups × exactly two bullets;
copy audit clean; 16 external links 200; no horizontal overflow
1440–500 (375 verified previously by lead CDP); mobile <960 hides
demo/dock; reduced motion checked statically plus DeepSeek dynamic
checks; `npm test -- --run` = 42 files / 612 tests green. No full Tauri
build (docs/site-only); no app code changes.

Worker performance report (round 3):
- **s14-deepseek-site** (tasks 17, 21) — grade **A**: precise
  auto-open/copy/TRY IT/dock rework, thorough local checks; QA passed on
  first pass; quick non-behavioral comment/README follow-up.
- **s14-glimmer-docs3** (tasks 18, 19, 20) — grade **A**: fast round-3
  board/comment setup, thorough QA report (PASS), and final
  handover/push; fresh replacement worker, no rework.
- **s14-glimmer-readme** — stopped by the user before round-3; not reused
  per user instruction; no round-3 output.
- **s14-glimmer-shots** — idle this round; no action.

Lesson: replacing the stopped README glimmer with a fresh docs worker
kept round-3 verification/handover on track; the site changes passed QA
first pass.

---
## 2026-12-31 — S14 rework: drop-down FlexLayout console demo, quake positioning, new launcher→split clip; re-handed over, awaiting user acceptance

User review 2026-12-31 rejected the first S14 handover's inline demo and deep
feature copy. Rework continued on `session/s14-readme-pages` (the first
handover at `acead1b` was not accepted; branch stays unmerged).

- **Demo:** replaced the inline static stage with a fixed top quake-console
  overlay that slides down from the top; the demo section + big Alt+` /
  “Open the console” button remain and trigger it. The overlay mounts a real
  flexlayout-react 0.7.15 + React 18 workspace (self-contained esbuild bundle
  under `site/assets/demo/`, sources in `site/demo/`), with static
  Terminal/Editor/Spreadsheet panes, tab drag/move, drag-to-split, splitter
  resize, close and reset layout, plus a top-bar Launch panel
  (Terminal/Editor/Spreadsheet cards + shell chips) supporting click-add and
  drag-card-to-split. No page Alt+`/Ctrl+T shortcut; on-page buttons only.
  Right-side fixed bottom-right Console dock toggles the demo at any scroll
  position. Auto-open when `#demo` top reaches 62% of viewport (after ≥24 px
  scroll); auto-hide when `#features` top reaches the overlay bottom +24 px;
  re-arm at 62% +48 px. Manual opens stay, manual close disarms; reduced
  motion is instant; mobile <960 px hides trigger/overlay/dock.
- **Quake-console positioning:** the user asked to make clear FlexTerm is a
  quake-style console exclusively and by default. Site and README now say so
  (hero eyebrow/lede/callout “Quake console only… no normal-window
  alternative”, first feature group “Quake console — A console, not a
  window”, demo/dock/overlay labels “Console”, title/meta/OG updated); no
  optional “Quake mode” wording remains.
- **Features:** six groups rewritten as 2–4 bold-led bullets with 1–2
  sentence descriptions; facts condensed from README; deep internals removed.
- **New clip:** `docs/media/drag-drop.*` replaced (`ea62dc0`): 9.53 s silent
  1600×1000 H.264/VP9 + GIF/poster; shows 2-pane Terminal|Editor → top-bar
  Launch panel open → Spreadsheet card dragged to the Editor tabset's bottom
  edge → split preview → final 3-pane layout (Terminal left, Editor above
  Spreadsheet on the right). Not a tab drag. README/GIF caption and site
  In-motion copy synced; media copies hash-identical.
- **LICENSE:** the site now bundles `site/LICENSE` (byte-identical to root)
  and the footer links to it locally, fixing the 404 from the main-only blob
  URL.
- **Site integrity:** self-contained bundle/third-party notices; 31/31 local
  references 200; no external resource tags; anchors/links clean.

Commits this rework (oldest → newest): `97fd041` site demo/dock/features,
`85a5e47` quake-console positioning, `0ecc528` site README alignment,
`046ccae` root README quake positioning, `ea62dc0` new launcher→split clip,
`17a33ff` README clip caption/console alt, `24bf342` site clip sync,
`d95fc52` site/LICENSE, plus this handover docs commit. Earlier round-1
commits `783b647`…`acead1b` remain. Board #86/#18/#22 went In review →
In progress (rework comments on #22/#18/#86) → In review; no merge/close/
Done.

Verification: lead QA (task-13, after the glimmer QA worker did not start)
**PASS** after `d95fc52` — all external links 200; README local targets
exist; 40 site local refs + 3 manifest icons 200; new clip frames verified
(launcher panel → card drag → split preview → final split) and privacy-clean;
CDP checks: button/dock/Esc/focus, auto-open/auto-hide/re-arm/manual stays,
launcher open + click-add + launcher drag to split (tabsets 3→4), tab close
and Reset, Alt+` no-op, reduced-motion instant, mobile <960 hidden and no
overflow, widths 1440/1280/1024/960/768/375 with no page horizontal overflow;
`npm test -- --run` = 42 files / 612 tests green. No full Tauri build
(docs/site-only). Known notes: the new clip's Spreadsheet pane is empty;
FlexLayout tab/splitter internals are pointer-driven; absolute OG/`og:url`
and README GitHub links remain merge/host-dependent; the prior 960 px
pre-scroll issue is gone.

Worker performance report (round 2):
- **s14-glimmer-readme** (tasks 11, 15, 12; task-13 attempt) — grade **B**:
  accurate board comments, README quake-console positioning and clip
  caption/alt; its first task-11 verification turn stalled ~30 min before
  acting; QA was reassigned to the lead when it did not claim in time. No
  rework in its delivered output.
- **s14-glimmer-shots** (task-9 attempt; earlier tasks 2/4/6) — grade **F**
  for the rework attempt: stalled unclaimed ~35 min with no recording and
  was replaced; earlier stills/clip/QA work (round 1) remained solid (grade
  B in the prior entry). Stood down cleanly when contacted.
- **s14-glimmer-clip2** (task 9) — grade **A**: fresh replacement recorded a
  clean, privacy-clean launcher-card → Editor-bottom-edge split clip,
  verified the final tabset nesting and reported precisely; empty new
  spreadsheet accepted by the lead.
- **s14-deepseek-site** (tasks 3, 10, 16) — grade **A for rework**: polished
  drop-down FlexLayout console/dock/features, accurate quake-console
  default/only copy, clip sync and self-contained LICENSE fix; thorough
  headless checks; no rework needed on its round-2 output.
- **lead/handover integration:** glimmer workers stalled again at handover
  (clip2 later failed with a provider 503), so the lead integrated the final
  HANDOFF/PROGRESS entry and push after independent QA; this was the only
  lead-authored integration beyond verification.

Lesson: a fresh small-context glimmer replacement unblocked the stalled
critical path; lead-level re-verification caught the one dead LICENSE link
before handover.

---
## 2026-12-31 — S14 handover: README + static landing page (#18 #22, parent #86); handed over, awaiting user acceptance

Branch `session/s14-readme-pages` (base `main` at `5d82be6`, prep commits
`bda4ecd`/`df9fa99`). Six implementation commits plus this docs commit:
`783b647` README, `95797a3` README fixes (quake rebindable; `Alt+`` double-backtick
rendering), `1ed4f03` retaken screenshots, `e323980` drag-drop media,
`666e5b8` README clip section, `f8a08f8` static landing page, then this
handover docs commit. MIT `LICENSE` came with the prep, not this session.

Deliverables: top-level `README.md` (light/dark Folded Prompt lockup,
features, shortcuts, platforms, build-from-source, config, MIT/credits);
7 curated, synthetic, privacy-clean screenshots in `docs/screenshots/`
(01–07); 4 media files in `docs/media/` (`drag-drop.gif` 900×563 12 fps 9 s,
`.mp4`, `.webm`, poster); static desktop-first landing page in `site/`
(Alt+\` static demo, drag-drop video, relative OG paths). Board: #86/#18/#22
moved In progress → In review; no merge, close, or Done yet.

Verification: QA (task-6, independent) passed with no blocking defects —
`npm test -- --run` 42 files / 612 tests green; README/site links and image
paths checked; lead re-verified commits and the drag-drop clip. The dev app
was launched under an isolated XDG config for the retaken screenshots and
drag-drop clip (stopped afterwards; no app code changed); no full Tauri
build for this docs/site-only change. No wiki update — board is the source
of truth.

Decisions: static site committed in this repo only; hosting, Pages
extraction/deploy and absolute OG URLs deferred until after acceptance.
No Download CTA (no GitHub releases/tags exist) and no CI badge (CI red at
the Rust dependency-audit step, #83). Screenshots synthetic/privacy-clean;
drag clip is a tab retile (Terminal tab into editor pane → two-pane
workspace), not a three-pane split.

Known gaps/notes: at exactly 960px the landing-page demo mock editor
`<pre>` has ~5px internal horizontal scroll (page itself does not
overflow; accepted as-is). First release, Tauri/OS icon set (#17 follow-up),
and FlexTerm name-collision resolution remain open. Next: user acceptance
→ merge `--no-ff` with `fixes #18 #22 #86`, close issues, Done, delete branch.

Worker performance report (grades by lead):
- **s14-glimmer-readme** (tasks 1, 5) — grade **B**: clean README and quick drag-drop follow-up; first pass needed lead correction for the quake-rebindability claim and malformed Alt+` Markdown spans. Lesson: render inline code and source-check shortcut claims before submitting.
- **s14-glimmer-shots** (tasks 2, 4, 6) — grade **B**: delivered the final curated stills, a real drag-drop clip, and thorough independent QA; the initial stills needed lead guidance on prompt privacy, empty sheet data, narrow columns, meta copy and colour. Lesson: inspect privacy/content on the first raw frame and seed real sheet data before polishing.
- **s14-deepseek-site** (task 3) — grade **B**: excellent first-pass landing page and very thorough self-audit; minor rework for the CI-red (#83) accuracy note and the documented 960px internal pre scroll. Lesson: one scope-focused design worker worked well; timebox overlarge browser-test matrices.
- **s14-glimmer-shots** QA (task 6) — covered by its B above.

---
## 2026-12-30 — S14 prep: branch `session/s14-readme-pages`, parent #86, refined #18/#22, MIT LICENSE

User asked to prepare the next session (S14) ahead of running it. Cut
`session/s14-readme-pages` from `main` at `5d82be6`; no app code changed.
Created umbrella issue **#86 "Public docs: README and landing page"**
(documentation, Backlog, L) with #18 and #22 as native sub-issues;
**#18 retitled "Create the README"** (README-only, M) and moved In progress
→ Backlog; **#22 retitled "Build the static landing page (desktop-first)"**
(M) and set `blocked_by` #18. Added **MIT `LICENSE`** (`Copyright (c) 2026
chm-dev`). Board: #86 added, Backlog/L; #18/#22 Backlog/M.

Decisions recorded in #86 and the wiki S14/Roadmap: the landing page is a
static deliverable committed in this repo only — hosting, extraction to a
separate branch, GitHub Pages and deploy details come after acceptance;
desktop-first, mobile drops the fancy demo and heavier effects; screenshots
are stale and must be retaken, attractive, with cropped feature shots and
privacy-checked (wide full-screen captures are hard to display — hence the
basic Alt+\` static demo); no Download CTA until a release exists; no README
CI badge while #83 is red; brand kit `docs/icons/` is the source; #17 is
Done; Tauri/OS icon set and first release stay out of scope.

Docs: rewrote `HANDOFF.md` and the wiki (Home, Roadmap, Session-S14, status
banners for S01/S02/S06, status notes for S15 #54). Wiki: S01/S02/S06 marked
Done; S14 marked Next; removed the old Pages-source USER WORK gate. No
README, landing page or screenshots yet; S14 implementation starts later.

---
## 2026-12-30 — #17 logo final: Folded Prompt + Geist Sans (committed to `main`; `docs/icons/`)

Explored four vector marks for FlexTerm: Prompt Tile, Tiled F, Folded
Prompt (C) and Split-Pane Prompt (D). User review chose **C / Folded
Prompt** as the single mark; D is retained as the runner-up in
`archive/explored/`.
The wordmark study then compared the app's existing faces, Geist Mono and
Geist Sans (both 5.2.8, SIL OFL). Geist Mono was the initial recommendation,
but the final decision is **Geist Sans SemiBold 600** for the wordmark; the
mono lockups are archived. Final kit: `docs/icons/flexterm-icon.svg` (+
512/1024 PNGs), line-art `flexterm-icon-mono.svg`, Sans light+dark lockups
(SVG + 1024 PNG), ambient icon, `brand-board.png`, `design-language.md`,
`tokens.css/json`, `exports/` (favicon, Apple touch, PWA/maskable icons, OG
image, manifest) and the research note `docs/icons/README.md` (project
palette, local brand context, Microsoft app-icon guidance, Windows Terminal
#910 and the existing FlexTerm name collision). Archive holds the research
board, A/B/D and the Geist Mono lockups.

**Dark-surface refinement:** the first final icon used the ink-1 page and had
no edge, so the page silhouette disappeared on black/ink. The final mark
lifts the page to ink-3 (`#151517`) and adds a clipped lime→paper→blue rim.
An optional ambient icon adds a soft radial glow for dark heroes only. All
icon, lockup, export, OG and brand-board renders were regenerated; tokens and
the design language were updated. A slogan, “Single app. All the terms.”, was
tried and then dropped from the core kit because this is a hobby project;
it remains only as a retired-copy note in the archive. The brand board and
OG image were re-rendered without it.

Verified with XML parse, PNG dimensions/alpha, JSON parse and README/
design-language local-link checks; docs-only, so no app build/test run.
Committed to `main`; issue #17 closed and board set to Done. No Tauri/OS
icon, top-level README or in-app mark integration yet.

---
## 2026-12-30 — S06: terminal metadata, dynamic tab names, `flt` folder gap, top-bar glow rotation (branch `session/s06-terminal-metadata-topbar`, accepted and merged to `main` at `22b8a3a` `--no-ff` with `fixes #2 #3 #80 #81 #84`; session branch deleted)

**Acceptance/merge:** user accepted 2026-12-30 ("all tests are green")
and asked to update docs/board and merge to `main`; merged `--no-ff`
at `22b8a3a` with `fixes #2 #3 #80 #81 #84`, issues #2/#3/#80/#81/#84 closed →
Done, session branch deleted. Branch cut from `main` `c04d31e`. Code commits, oldest → newest:
`903b78c` (#80), `838d6cd` (#81), `5f1f089` (#3), `7225f86`
(#3 homeDir), `5de0998` (#2 Rust), `bdaaa2f` (#2 renderer),
`24d0c4d` (#2 Windows lint fix), `3d786aa` and `8e0b3dd` (#2
review revision), `f2496c3` and `1e504b5` (#2 second review pass),
`c3999a9` (#81 fresh fix), `c662e8f` (#3 fresh fix), `bb4119b`
(#3 shell-sweep follow-up). Docs commits: `bb78283`, `ea7ec08`,
`b7d7d1c`, `bb91e92`, `a9d89a1` and `5836c2d`, then `d7999c0`
(#84 / 3 s glow handover docs). Then `b84c7c6`
(user's #81 3 s `app.scss` tweak) and `e901901` (#84), then
`518ef11` (user's final `app.scss` tweaks, committed by lead:
halo removed, panel `box-shadow` tuned, 1.5 s entry animation),
then `cf80d5c` (acceptance docs) and the post-merge docs audit
(this commit).
Issues #2/#3/#80/#81/#84 were In review, awaiting user acceptance
(#2 went In progress for each review revision and back to In
review at re-handover, while #3/#80/#81 stayed In review), then
accepted and merged as above. #14 was closed as stale → Done
before implementation (user decision), not part of the branch; #82
created Backlog/M; #83 captured for the pre-existing CI audit
failure (see Residuals); #85 created Backlog/S, linked from #2.

**Post-merge docs audit (2026-12-30):** updated `docs/ci.md` status to
the current red audit gate (#83) with the 2026-12-25 green block marked
historical, and pointed the local Windows run/install note at #74–#79
(Parked); added a historical-prototype note to `docs/pov-visual-redesign.md`
(it still described the old close X/halo); added the terminal-metadata
500 ms watcher and dynamic-tab-naming pitfalls to `AGENTS.md`; corrected
the AGENTS port/CI references (port complete on `main`, both OS jobs
run on push); corrected HANDOFF/PROGRESS branch-CI wording to the
merged main run. Docs-only; no code.

- **#2 — status-bar terminal metadata.** Focused terminal shows,
  left to right, history • folder icon + path • PID (copy-icon
  button + bare digits, `PID 1234` tooltip, `Copy PID 1234`
  button; clicking copies the PID, Copy→Check for ~1 s, feedback
  resets on focus change) • active subprocess: busy child
  name/`busy` is bold 700, accent colour, monospace, 110% size;
  `idle` is normal 9 px tertiary; not uppercased. Dot dividers:
  history divider only when a following module exists, path→PID
  only when both exist, PID→state whenever state exists. Windows
  is PID-only; hidden for editor/workspace and unknown PID. PID on
  both OSes; Linux busy + foreground-child name ride the existing
  500 ms watcher (no new loop) via a new `terminal-metadata-changed`
  event and `get_terminal_metadata` command; the cwd event payload
  is unchanged. Research correction: #55's cwd source is a 500 ms
  poll, not a push — the design reuses that loop instead of adding
  one. Windows best-effort foreground heuristic split to #82
  (Backlog, M).
- **#2 review revision** (`3d786aa`, `8e0b3dd`; renderer-only, no
  Rust/IPC/polling changes): PID copy block, dot dividers, bold
  busy state, then conditional dividers + copy-feedback reset per
  user review feedback.
- **#2 second review pass** (`f2496c3`, `1e504b5`; renderer-only):
  order swapped back to history • path • PID per user preference,
  busy style changed to bold 700 / accent / monospace / 110%,
  conditional dots follow the new adjacency; `1e504b5` fixes a
  stale test comment.
- **#3 — dynamic terminal tab names.** `dynamicTabNames` setting
  (default off): tabs become `${shellBase}:${folder}` (no space,
  e.g. `bash:Documents`, `bash:~`) from cwd pushes; home renders
  `~` via Tauri `homeDir()` (shape fallback only when
  unavailable). Shell-less tabs resolve the real default shell
  (node `shellId`, then `settings.defaultShell`, then the first
  available shell); the sweep re-runs when that fallback resolves
  (`fallbackShellId` effect dep), so legacy `Terminal: ~` auto
  names migrate to `bash:~` on startup. User renames are sticky:
  `Actions.RENAME_TAB` ids are recorded in a ref Set and skipped,
  and dynamic updates also skip while a rename textbox is open
  (the old heuristic — in-memory last-applied name, lost on
  restart/toggle — plus a cwd push re-rendering mid-edit was the
  root cause). Legacy/current auto names (`Terminal`,
  `Terminal N`, `Terminal: ~`, `bash: ~`, `bash:Documents`) are
  recognised and migrated; a genuine custom name is left alone.
  Ellipsis now works: `.flexlayout__tab_button_content` is
  `display: block; min-width: 0` (FlexLayout base `display: flex`
  prevented `text-overflow`), max-width 188px. Toggle-off leaves
  applied names.
- **#80 — `flt <folder>`.** Already worked; the real gap fixed
  was bare `name:line` arguments (`sub:42`, `Makefile:12` now
  open the stripped path). WSL `flt` path handling and bare
  `flt` (no args) unchanged/unverified.
- **#81 — top-bar glow.** Final state (`518ef11`, user's final
  `app.scss` tweaks): the halo is removed entirely —
  `.top-bar::before` and `@keyframes top-bar-glow-in` gone, glow
  leftovers cleaned — and the `.top-bar__panel` border is a cyclic
  conic gradient (green/blue/white) whose angle animates via
  `@property --top-bar-angle` over 3 s linear infinite (the user
  changed it from 10 s in `b84c7c6`, a 3 s `app.scss` tweak plus a
  whitespace-only blank line, retained byte-identical); panel
  `box-shadow` is tuned (green 0.15, inset highlight 0.145) and the
  `launcher-bar-in` entry animation is 1.5 s with a 15% stage and a
  `box-shadow` end. The global reduced-motion block neutralises
  the rotation, leaving the static conic border. (The review fix
  below had restored the halo animation at that stage; `518ef11`
  supersedes that.)
- **#84 — top-bar close/settings.** The header close X is removed
  and the settings gear (`Settings (Ctrl+,)`, `Open settings`,
  `top-bar__icon-button`) moved to the top-right of
  `.top-bar__head`, out of the lower rail; clicking it still
  closes the bar and opens Settings, and Esc, Ctrl+T, outside
  click and action selection still close the bar. Dead
  `.top-bar__close` CSS, the `X` import, `onClose` and
  `closeTopBar` are removed; a new TopBar test covers the
  header placement and click. The rail now contains only the
  shells row.

- **#3/#81 review fix (fresh agents).** After the user asked for
  fresh context, `s06-w3-tabs`/`s06-w4-topbar` redid #3/#81 from
  scratch (`c662e8f`, `c3999a9`); the earlier #3/#81 fix attempts
  were stopped/discarded. `bb4119b` (`s06-w5-tabs-followup`) then
  added the `fallbackShellId` effect dependency so the naming
  sweep re-runs once the default shell resolves. Visual acceptance
  of #81 is the user's.

Verification (lead, final accepted tree, rerun after the #2 review
revision, after the #3/#81 review fixes, after the #84/user 3 s
tweak, and on the final `518ef11` `app.scss` tweaks): `npm test`
612/612 (42 files); `cargo test --locked` 219 passed, `cargo fmt
--check` clean, `cargo clippy --locked
--all-targets -- -D warnings` clean, `npm run build` exit 0
(deb 9.79 MiB, AppImage 91.99 MiB); built CSS verified for the
#2 busy style, the #81 `@property --top-bar-angle`/conic border
at 3 s with no halo and no `top-bar__close`, and the tab-content
ellipsis rule; the user's `app.scss` 3 s + whitespace line are
still present. Windows: standalone
`foreground.rs` check under `x86_64-pc-windows-msvc` with
`-D warnings` clean (still applies — Rust unchanged since);
full Windows app/CI build not run locally (`tauri-winres` needs
`llvm-rc`) — CI runs on `main` and Windows live paths are user manual;
the current main run is queued. No live app launched.

Residuals: the 500 ms poll may miss short-lived commands; shells
without job control read as idle; Windows is PID-only (#82);
#3 toggle-off keeps applied names; #3 shape fallback if
`homeDir()` fails; a persisted (pre-session) user rename that
exactly matches an auto shape (e.g. `bash: other`) is
indistinguishable from a machine name and may be migrated (live
renames are protected); shell-less tabs use the current
default/first available shell at naming time; #80 WSL/bare-`flt`
unverified. Out-of-scope:
CI on `main` at `c04d31e` (run 52780861798) failed on both OSes at
the Rust dependency audit step (npm/cargo tests, check, fmt and
clippy passed) — an environmental audit gate, not a regression;
captured as #83 (Backlog, S); main CI hits the same step after its
compile/test gates (`Cargo.lock` unchanged). Future:
#85 (Backlog, S, linked from #2) — status bar: remove the PID
copy icon and add right-click copy menus for PID / terminal pwd /
editor path.

Worker performance report:
- **s06-w1-metadata** (tasks 1/4/5/7/11/12/14/15) — grade **B**:
  strong #2 research (corrected the polling premise), clean #3;
  #2 needed one Windows dead-code rework caught by the lead's
  standalone Windows-target check; task lifecycle followed.
- **s06-w2-cli-ui** (tasks 2/3/6/8/9/10/13/16) — grade **A**: found
  and fixed the real #80 bare-`:line` gap, clean #81 and homeDir
  follow-up, flagged the WSL/bare-`flt` questions; task lifecycle
  followed.
  Their later #3/#81 review-fix attempts were stopped/discarded
  when the user asked for fresh context; the grades above cover
  the original work only.
- **s06-w3-tabs** (task-17) — grade **B**: solid #3 fix
  (sticky renames, real-shell names, ellipsis), missed the
  shell-load effect race caught by the lead.
- **s06-w4-topbar** (task-18) — grade **A**: clean #81 redo
  (halo restored, rotating conic border).
- **s06-w5-tabs-followup** (task-19) — grade **A**: clean
  effect-dependency fix (`fallbackShellId`).
- **s06-w6-docs** (task-20) — grade **A** (verified): docs-only
  handover update for the #3/#81 review fixes.
- **s06-w7-topbar** (task-21) — grade **A**: clean #84 (close X
  removed, settings gear to header top-right).
- **s06-w8-docs** (task-22) — grade **A**: docs-only
  handover update for #84 and the user 3 s glow tweak.
- **s06-w9-docs** (task-23) — grade **A**: docs-only
  final handover update for the accepted/merged state and the
  final `518ef11` `app.scss` tweaks.
- Lesson: for `cfg`-gated Rust, run a Windows-target check
  (standalone module check when `llvm-rc` is unavailable) before
  calling it clean.

## 2026-12-30 — CR #59 merged to `main`; #59–#70 closed, manual tests Parked

User accepted the Linux-tested set ("rest of the tests are green");
the six user-only manual checks that cannot be tested right now
(#74 §7.3, #75 §6.3, #76 ConPTY/quake, #77 `cmd` `flt` hook +
clipboard, #78 NSIS, #79 quake fatal / pilot absence / §6.6) were
already Parked on the board and stay Parked — minor, to be dealt with
later. Pre-merge re-verification by lead: `npm test` 564/564,
`cargo test --locked` 208/208, fmt/clippy clean. Merged
`fix/cr-59-remediation` into `main` fast-forward at `0732a22`
(13 commits incl. the `ft` → `flt` rename) and pushed `main`.
No commit carried a `fixes #` trailer, so issues were closed
explicitly: #59, umbrella #60, subtasks #61–#70 → closed, board
Done (with acceptance comments); #71/#72/#73 already Done. #77
title/body corrected `ft` → `flt`; #74–#79 untouched (still
Parked). Docs: HANDOFF rewritten post-merge; post-fixes summary and
`docs/cr59-regression-test-plan.md` gained final-acceptance notes.
Branch kept locally/remotely (not deleted). Residuals unchanged:
<50 ms spreadsheet-close debounce window, §6.6 GTK trim accepted as
platform limitation (Windows half #79), M3/M4/M5 gates parked,
flexlayout-react/@xterm major bumps deferred.

## 2026-12-30 — Internal shortcut alias renamed `ft` → `flt`

Pre-merge blocker on `fix/cr-59-remediation` (uncommitted, awaiting
user test). Every injected shell hook now defines `flt` instead of
`ft`, forwarding `$FLEXTERM_BIN` with `--from-inside` as before:
PowerShell (`function global:flt`, `CWD_HOOK`), cmd (`doskey flt=`,
`CMD_CWD_HOOK`), WSL (`flt()` + `export -f flt`, `WSL_CWD_HOOK`), and
Unix fish (`FLT_FISH_INIT`, was `FT_FISH_INIT`), bash, sh, zsh.
`--from-inside` and `FLEXTERM_BIN`/`FLEXTERM_BIN_WSL` unchanged — only
the typed alias changed. Tests renamed/updated accordingly.
`HANDOFF.md` and the CR #59 test plan (§2.3, Windows `cmd` checklist)
updated to `flt`; historical PROGRESS/CodeReview records left as
written. Gates: `cargo test` 208/208, fmt/clippy clean, `npm run
build` exit 0 (deb 9.80 MiB + AppImage 92.00 MiB). Windows hooks are
still live-unverified — re-test `flt` in cmd/pwsh/WSL on the user
round; Unix hooks need a live check in bash/zsh/fish/sh too (hook
files are regenerated on spawn, so no stale `ft` persists).

## 2026-12-29 — CR #59 FAIL fixes: orchestrated subagent round (branch `fix/cr-59-remediation`)

Lead delegated the regression-round FAILs one by one (9 subagents),
verifying each diff, then ran the full gates + `npm run build`
(exit 0, deb + AppImage). **Uncommitted** — awaiting user test
acceptance before any commit. All fixes on Linux; live checks used
isolated `XDG_CONFIG_HOME`, live config untouched.

- **§7.1** `useModalFocus` accepts Shift+Tab delivered as
  `Unidentified` + `shiftKey` (physical `code === 'Tab'` guard).
  **§7.4** tab dirty ● / external ★ get `role="img"` + `aria-label`
  (glyph `aria-hidden`), title kept for hover.
- **§3.1** `load_layout` returns `{success:false}` for a stored
  non-object (was indistinguishable from absent); renderer already
  keeps no model + banner on error. **§5.4** Electron migration now
  gated on genuine first run (`source == DEFAULTS_SOURCE`, same as
  the previous-Tauri path) and `migrate_from_path` no longer stamps
  when it contributed no keys.
- **§4.4** `TerminalComponent` seeds `lastAckedSeqRef` from loaded
  history (first-registered `historyPromise` handler, `Math.max`),
  gates flushes until the load settles, and makes `ackData`
  monotonic — idle reattach no longer flushes `s=0` and duplicates
  scrollback. +2 regression tests.
- **§1.10** `saveFile` gates on a locally tracked external-change
  flag (single `reportExternalChange` helper): native Overwrite/Cancel
  confirm before writing; cancel/dialog-failure fails safe.
  **§1.8** `requestSaveAs` re-attempts a failed initial read and
  Save As only what the disk holds; still failing → no dialog, no
  empty file.
- **§1.11** Spreadsheet tab close prompts (native confirm) when the
  tab has workbook data — `spreadsheetHasData` pure helper reading
  `spreadsheetStatesRef`; covers close button, Ctrl+W, preset apply;
  quit does not prompt (flush preserves data). Residual: an edit
  <50 ms before close may not yet be in the ref.
- **§2.1/§2.8** Root cause was not the queue/gate: FlexLayout has no
  active tabset on a fresh model, so `addTabToActiveTabSet` silently
  dropped drained tabs after the queue was consumed. New
  `addTabToActiveTabset` falls back to the first tabset via
  `addNode`; all six call sites use it. Also `log::line` now creates
  its dir, so the `startup:` line survives first runs. Verified live
  (debug + release cold start, both files open).
- **§1.1** Reclassified: `xdotool windowclose` is `XDestroyWindow`,
  uninterceptable by design (equivalent to SIGKILL); genuine WM
  close (`wmctrl -i -c` → `WM_DELETE_WINDOW`) fires `CloseRequested`
  and the guard works. No Rust change. **Save choice** added:
  promise-based `DirtyCloseModal` (Save/Discard/Cancel, focus-trapped
  via `useModalFocus`); `saveFile` returns a success boolean; Save
  only closes on success; external-change-only prompt unchanged.
- **§4.6** Splitter drag focus: FlexLayout's drag glass takes focus
  and drops it on release; `useFocusManager` now records the
  pre-drag focused component and refocuses synchronously on release
  (moved past the 5 px threshold only). Live-verified.
  **§4.7** Signal deaths now report `128 + signal` (vendor patch P3:
  `ExitStatus::signal_num()`; `session.rs` maps it).
- **§6.6** Accepted as platform limitation: the trim is hard-coded
  `g_strstrip` in GTK 3/4 `GtkFileChooserWidget` (via
  tauri-plugin-dialog 2.9.0 → rfd 0.18.0 GTK3), no option/backend
  switch preserves it; Windows expected to trim too (Object Manager
  strips 0x20), live-unverified. Backend stays verbatim.

Verification (lead, after all fixes): `npm test` **564/564**,
`cargo test --locked` **208/208**, fmt/clippy clean, `npm run
build` exit 0. Release cold-start smoke: both file args opened,
`startup:` line present. Remaining user-side: tray (§1.2, §6.2 tray
half), screen-reader announcement (§7.3), multi-monitor (§6.3),
Windows live set, dev-mode CSP (§6.8 dev — passed in test round).

## 2026-12-29 — CR #59 regression test round: orchestrated subagent run (branch `fix/cr-59-remediation`)

Lead delegated one fresh subagent per delegatable test in
`docs/cr59-regression-test-plan.md` (baseline + §1.1–1.11, §2.1–2.8,
§3.1–3.3, §4.1–4.7, §5.1–5.9, §6.1–6.2, §6.4–6.10, §7.1–7.8), integrating
results into the plan's Results log. All Linux, isolated
`XDG_CONFIG_HOME`, live config untouched, no source changes, no commits.
Baseline re-verified: 539/539 frontend, 203/203 cargo, fmt/clippy/check
clean, `npm run build` exit 0 with binary+bundles from one build;
`tauri-pilot` works on Linux (Unix socket under `$XDG_RUNTIME_DIR`).

Outcome: **44 PASS · 8 FAIL · 1 split (§6.6) · 1 partial FAIL (§7.1) ·
2 You-only · 1 N/A** — acceptance bar (§1–§7 all PASS on Linux) **not**
met. Findings docs in `docs/CodeReview/`: WM close bypasses the dirty
guard (§1.1/1.4), Save As after failed read writes 0 bytes (§1.8),
Ctrl+S clobbers external changes (§1.10), spreadsheet close discards
workbook data (§1.11), cold-start CLI drain drops args (§2.1/2.8),
corrupt layout silently overwritten on clean quit (§3.1), idle reattach
flushes `seq=0` duplicating scrollback (§4.4), Electron migration runs
on existing config (§5.4), UI Save As dialog trims spaced names (§6.6),
Shift+Tab escapes modals on WebKitGTK (§7.1). Non-blocking: §7.4 tab
dirty dot title-only, §4.6 divider drag steals focus, §4.7 signal death
reports code 1. Remaining user-side: tray (§1.2, §6.2), screen-reader
announcement (§7.3), multi-monitor (§6.3), all Windows live items.

---
## 2026-12-29 — Project-root cleanup (branch `fix/cr-59-remediation`)

Removed all agent leftovers from the repo root: 29 scratch `*.log`
files (build/test/dev logs from this and earlier sessions), the local
NSIS installer (superseded by the run #50 CI artifact), and the root
`target-win/` cargo cache. Kept: `node_modules` (needed to build/test),
harness dirs (`.dsh`, `.dsh-acl-recovery`, `.claude`), and
`src-tauri/target-win/` (build cache under src-tauri, not the root).
HANDOFF now points the live test at the run #50 artifact or a local
rebuild.

---
## 2026-12-29 — CI fully green: run #50 (branch `fix/cr-59-remediation`)

Run #50 (`e56ad2a`) — first fully green run on this branch, on both
`windows-latest` and `ubuntu-24.04`: frontend tests, Rust tests,
`cargo check --all-targets`, rustfmt, **clippy 1.95.0**, **cargo audit**,
npm audit (report only), and the first **build bundles** step on this
branch (Windows NSIS + Linux deb/AppImage; artifacts uploaded). Every
CI gate introduced during CR #59 remediation has now executed at least
once and passed. The Windows compile issue that started this branch is
resolved end-to-end: compile → test → lint → audit → bundle. Remaining
gates are user-side only: live Windows test (installer
`FlexTerm_1.0.0_x64-setup.exe` at the repo root, rebuilt from `e56ad2a`)
and the CR #59 checklist (`docs/cr59-regression-test-plan.md`). Merge /
close #59 / board move stay gated on user acceptance.

---
## 2026-12-29 — Audit gate first run: zbus vuln fixed via lock bump (branch `fix/cr-59-remediation`)

Run #49: clippy/fmt/tests/check all green on both OSes (the
`collapsible_match` fix worked); the newly-enabled **dependency audit**
step then failed on both runners — the first real `cargo audit` run on
the locked graph (488 crates): **zbus 5.19.0, RUSTSEC-2026-0724**
("a message with an unknown header field can cut a program off from
D-Bus", published 2026-12-26, medium 5.5; patched in 5.19.1). The four
warnings (zbus_names/zvariant/zvariant_derive unmaintained,
field-offset yanked) are non-fatal and allowed.

Fix: `cargo update -p zbus --precise 5.19.1` — patch-level, within the
parent's declared range (zbus enters only via the Linux-targeted D-Bus
stack). The update also re-resolved `windows-sys` for 8 packages
(0.61.2/0.101.0 → 0.59.0; tempfile's `getrandom` 0.4.4 → 0.3.4) — all
within manifest-declared ranges (e.g. arboard requires `>=0.52, <0.62`),
none yanked; zbus itself stays on 0.61.2. Verified: local
`cargo check --all-targets --locked` green (Windows compiles
errno/rustix/tempfile/winreg/arboard against 0.59.0) and `cargo audit`
(exit 0, no vulnerabilities) after installing cargo-audit locally —
the audit gate can now be checked without a CI round-trip. Linux
compilation of zbus 5.19.1 is verified by CI's ubuntu build step.

---
## 2026-12-29 — CI green-up round 2: `collapsible_match` in the window-event handler (branch `fix/cr-59-remediation`)

Run #48 (green-up commit `5ea7837`) validated the round-1 fixes — on
both OSes: fmt (now with the rustfmt/clippy components), frontend
tests, Rust tests, and `cargo check` all green — but **clippy failed on
both runners**: the first-ever 1.95.0 clippy execution on this code.
Two errors, identical on both OSes: `clippy::collapsible_match` at
`src/lib.rs:557` and `:567` — the nested `if`s in the
`WindowEvent::Resized|Moved` and `WindowEvent::Destroyed` match arms
can be collapsed into match guards. The local 1.100.1 clippy does not
flag this pattern (lint behavior differs between versions), which is
why the local gate missed it.

Fix: collapse both `if`s into arm guards (`WindowEvent::Destroyed if
app.webview_windows().is_empty() => …`). Semantically identical — the
`_ => {}` catch-all absorbs the guard-false case exactly like the old
inner `if`; the "why" comments moved above the arms.

Verified (local 1.100.1): fmt/check/clippy clean, plus an explicit
`-W clippy::collapsible_match` pass over all targets clean; `cargo test`
159/159. Note: one test run hit transient `PermissionDenied` creating
scratch dirs under `%TEMP%` (56 failures, environment-only — CI's Rust
tests passed on run #48; a rerun with `TEMP` inside the workspace is
fully green). Full `npm run build` green → fresh NSIS installer from
the final tree. Committed + pushed; run #49 is the first candidate for
a fully green CI (1.95 clippy is still unverifiable locally — CI is
the gate).

---
## 2026-12-29 — CI green-up: toolchain components + Windows-only context-menu test (branch `fix/cr-59-remediation`)

Triaged the first CI run on this branch (run #46, checkpoint `c859e4a`,
triggered by the checkpoint push): both matrix jobs failed for reasons
unrelated to the Windows compile fix.

- **ubuntu-24.04 — "Rust format check":** `error: 'cargo-fmt' is not
  installed for the toolchain '1.95.0'`. The CR #59 session added the
  fmt/clippy/audit gates, but `dtolnay/rust-toolchain` installs no
  components by default — the gates errored before checking any code.
  Fix: `components: rustfmt, clippy` on the toolchain step (clippy would
  have hit the same error on the next step).
- **windows-latest — "Frontend tests":** 1 failure of 539 —
  `TerminalComponent.test.jsx` › "does not steal arrow-key focus when
  the explorer gate resolves" (`expected undefined to be false`). The
  test mocked `getTerminalCwd` → `/tmp` and looked up the label
  'Open in File Manager' / 'Open in Explorer'. On a Windows host
  `__APP_PLATFORM__` is `win32`: `/tmp` fails the drive/UNC
  openability gate (item stays disabled), and the real Windows label is
  'Open current path in Explorer' — neither lookup matched. Fix:
  host-platform-aware cwd (`C:\dev\AI` on win32, else `/tmp`) and label
  via `openCurrentPathLabel()`.

Verified: full `npm test` on Windows — 37 files / 539 tests green.
Committed + pushed together with the doc updates; the workflow's
concurrency group cancels the in-progress run, so the next run is the
first with both fixes.

---
## 2026-12-29 — Windows compile fix (branch `fix/cr-59-remediation`, committed as `c405784`)

User reported the app does not compile on Windows (Linux fine).
Reproduced with `cargo check --all-targets --locked` (via a separate
`CARGO_TARGET_DIR`; the DSH sandbox denies access to the existing
`src-tauri/target`). Every failure is in a Windows-only code path —
the Windows side of this branch had never compiled before.

**Compile errors / warnings fixed:**

- `commands/clipboard.rs`: `GlobalFree` imported from
  `Win32::System::Memory`, but in the pinned `windows` crate it lives in
  `Win32::Foundation` (verified in both 0.61.3 and 0.62.2) — E0432. Import
  corrected. Also gated `run_with_timeout` (Linux-only helper) with
  `#[cfg(any(target_os = "linux", test))]`: dead on Windows, which trips
  CI's `clippy -D warnings`; its unit tests still run on Windows.
- `window/quake.rs`: `slide_animated` moved the cloned `Arc<QuakeCtl>`
  into the spawn closure while the spawn-failure branch still referenced
  it (E0382); the clone is now `thread_ctl`, the failure path keeps the
  outer `ctl`.
- `pty/peb_cwd.rs` (Windows-only PEB reader): clippy idioms —
  `length % 2 != 0` → `!length.is_multiple_of(2)`, `chunks_exact(2)` →
  `as_chunks::<2>().0.iter()` (both stable since 1.87/1.88; CI floor is
  1.95).
- `shells.rs`: the Windows-only `CWD_HOOK` doc had an unindented line
  after its bullet list (clippy `doc_lazy_continuation`); it is now a
  separate paragraph.
- `pty/session.rs`: `shell` is `mut` but only mutated by the non-Windows
  hook match (unused_mut warning on Windows); added
  `#[cfg_attr(windows, allow(unused_mut))]`.

**Test fix:** `config::tests::get_custom_shells_drops_reserved_builtin_ids`
hardcoded `bash` as the reserved built-in id, but Windows built-ins are
`cmd`/`powershell`/`wps`/`wsl` — the test now picks the id per platform
(same cfg pattern as `shells.rs::sanitize_custom_drops_reserved_duplicate_and_empty`).
It was the only failing test on Windows; the reserved-id production
logic itself was correct.

**Verification (Windows, Rust 1.100.1):** `cargo fmt --check`,
`cargo check --all-targets --locked`, `cargo clippy --all-targets --locked
-- -D warnings`, `cargo test --locked` (159 passed / 0 failed / 5 ignored,
incl. the Win32 clipboard round-trip tests) all green. Full `npm run build`
exit 0 → `FlexTerm_1.0.0_x64-setup.exe` (6.07 MiB NSIS; kept at the repo
root as an untracked test artifact). 6 files changed; committed and
pushed as `c405784` on the user's explicit instruction. All new idioms
are stable well below the 1.95 CI floor.

---
## 2026-12-28 — CR #59 consolidated remediation (branch `fix/cr-59-remediation`, safety checkpoint committed/pushed, awaiting user test)

Remediation of `docs/CodeReview/CodeReview_2026-12-28_consolidated.md`
(ED/LT/CF/ST/PT/WN/FS/UI/QA findings; committed and pushed as a
safety checkpoint on the branch; issue #59 stays open / board In
Review, merge + close gated by the user's live tests). Durable
context: `docs/CodeReview/CodeReview_2026-12-28_post_fixes_summary.md`.
~120 tracked files modified + untracked files (review pack, 3 jsdom
component suites, `useSettings.test.jsx`, `useModalFocus.js`,
`menuKeyboard.js`, `pilot.json`, `.cargo/audit.toml`). Key fixes: **Editor** — shared dirty guard for
WM/tray/palette quit and preset apply (awaiting layout flush), layout
epoch remount, Save As keeps live buffer, save baseline is the saved
snapshot, save handler gated on initial read, read-only on failed
read, `try/finally` watch reset. **Layout/CLI** — ref-backed sync
tab-ID allocators, CLI drain gated on ready model with per-request
handling, `fromInside` rename + launch marker, layout-load error
returns early (no default overwrite), `--shell` flag precedence,
quoted-path tokenisation, `<dir>:42` uses stripped path. **Config** —
`.bak` never overwritten by an unparseable main, `dirty` restored on
write error, Electron migration gated to genuine first run, `fsync`
before rename, writer-spawn fallback, schema v2 one-shot F23
migration. **Settings/shells** — serialized patches, quake-shortcut
validation/repair, disable-all-shells guard in both save paths,
reserved-ID rejection at load, loading-state guards. **PTY** — dead
`Ready` slot removed on exit, resize recorded only when sent,
disposed terminals never spawn late, replay watermark, legacy
scrollback persisted before localStorage removal. **Window** — GTK
activation via main-thread XID lookup only, bounds scale from the
monitor containing the saved rect, quake spawn-failure recovery.
**Filesystem/security** — writes capped 20 MiB, symlink/non-regular
rejected, same-directory temp + `sync_all` + rename, path trim only
for emptiness, `save_layout` object-only, blocking commands off the
main thread, restrictive CSP, `pilot` capability isolated in
`capabilities/pilot.json` (inert in release; plugin registration is
debug-only).
**UI** — settings echo sequencing + rollback, modal focus restore,
find-box excluded from app shortcuts, palette hints from settings,
keyboard-navigable context menus, `aria-modal`/labels/dirty-dot text.
**QA** — jsdom/`@testing-library/react` component tests (Terminal/
Editor/Spreadsheet), CI gates `cargo fmt --check`, `clippy -D
warnings`, `cargo audit` (allowlist `.cargo/audit.toml`, empty),
`npm audit --omit=dev` report-only. **Comments** — `AGENTS.md`
gained the Code comments rule (why-only, 1–3 sentences / ≤2 lines,
no issue/history prose, prefer clear names); comment lines cut
frontend ~4,565→1,563 and backend ~2,254→~1,625, final leftovers
trimmed (`session`/`job`/`peb_cwd`/`history`/`presets`/`clipboard`,
test labels stripped of issue/phase markers); no remaining history
markers in `src`/`src-tauri/src` comments except legitimate log-epoch
test fixtures. **Verification fixes** — UI-5 `isTypingTarget` exempts
`.xterm`/`.monaco-editor`; ED-5 clears `initialReadFailed` after Save
As; ED-9 snapshots the workbook API ref for the unmount flush; UI-2
rollback replaces state with the normalized backend doc (new
`useSettings.test.jsx`, 5 tests); CommandPalette single
`aria-activedescendant`; ST-2 `registered_shortcut` only after
successful registration; `confirm_app_close` flag only when the
window exists; `has_any_usable_shell` requires a usable shell;
rustfmt applied crate-wide.

Verification (final): `npm test -- --run` **539 passed / 37 files**;
`cargo test --locked` **203 passed**; `cargo fmt --check`,
`clippy --all-targets --locked -- -D warnings`,
`cargo check --all-targets --locked` clean on Rust 1.101.0. Full
`npm run build` **exit 0** — frontend 16.45 s, release binary,
`FlexTerm_1.0.0_amd64.deb` (9.80 MiB) + `FlexTerm_1.0.0_amd64.AppImage`
(92.00 MiB). 1.95.0 toolchain lacks installed clippy/rustfmt, so CI
(Rust 1.95.0) is the first 1.95 fmt/clippy/audit run; the `cargo
audit` gate was not executed locally. Tester checklist:
`docs/cr59-regression-test-plan.md`.

**CSP regression (found in user testing, fixed 2026-12-29).** The new
CSP broke Monaco (overlapping lines, no syntax colours, broken
cursor/typing hit-testing) and context-menu styling: Tauri injects a
style nonce into the inline `<style>` in `index.html`, and once a
nonce is in `style-src`, `'unsafe-inline'` stops applying to style
attributes, blocking runtime `style="…"` (Monaco view-line
positions/theme colours, context-menu positioning). Fix (no JS logic
changed): inline `<style>` rules moved into `src/scss/app.scss` (body
padding/overflow) + `style-src-attr 'unsafe-inline'` added to the CSP;
guarded by `src/platform/csp.test.js` (no inline `<style>`/`<script>`
in `index.html`; CSP must keep `style-src-attr`). Rebuilt exit 0
(above); user relaunched and confirmed editors + context menu fixed;
X11 screenshot verified syntax colours, line layout, and context menu
on the release build — release editor/context-menu rendering now
live-verified on Linux. Live checks still open: dirty-guard prompts,
quake/bounds, Linux activation, CSP in dev mode (`npm run dev`), all
Windows-only paths.

---
## 2026-12-28 — Scrollbars: terminal flush + focused-only, editor matched (uncommitted, awaiting acceptance)

Terminal scrollbar was inset by `--terminal-inset` despite the `-inset`
offsets: `xterm.css` ships in the lazy `TerminalComponent` chunk, loads
after `index.css`, and declares `.xterm .xterm-viewport` at equal
specificity, so its `right: 0` won. POV redesign had also dropped the
focused-only rule from `f4b1bdb`. Fix (`src/scss/app.scss`): prefix the
viewport rule with `.terminal-container` (higher specificity), set
top/right/bottom offsets to pure `calc(0px - var(--terminal-inset))` so
the viewport — and the scrollbar in it — is flush with the module's
right border and spans the full height, unify thumb/track on the shared
`--scrollbar-*` tokens (borderless), and hide the gutter via
`:not(:focus-within)` (scrolling unchanged). Editor (`EditorComponent.jsx`
+ `app.scss`): Monaco slider colours now exactly the terminal tokens
(`#ffffff1c` / `#ffffff33`, `scrollbar.background`/`shadow` transparent),
7px sizes + `arrowSize: 0` + `useShadows: false`; CSS pins the pill
radius / borderless track+thumb Monaco's base CSS leaves square.
Verification: `npm run build:react` + full `npm run build` exit 0 (deb
9.70 MiB + AppImage 91.93 MiB), compiled CSS inspected; `npm test`
467 passed. Not live-checked visually (pilot is debug-only, CDP notes
are WebView2/Windows).

Follow-up (user live test): a 1px border still appeared around the
editor scrollbar after clicking. Root cause was not the scrollbar: the
decorations overview-ruler canvas (same 7px strip) strokes a border
when `overviewRulerBorder` defaults to `true`, painted on focus/click.
Fixed with `overviewRulerBorder: false` in `EditorComponent` options.
Verified live via tauri-pilot on the running dev instance: pixel
sampling at the ruler's left edge went from `(28,28,29)`/`(50,50,51)`
to plain background `(11,11,12)` on both visible editors after
focus+reveal; decorations/cursor ticks still draw.

Follow-up 2 (user live test): the active terminal's focus outline was
partially behind the terminal — extending the viewport by the full
`--terminal-inset` made it paint over the 1px outline on top/right/
bottom (left was clear, offset 0). Restored the `+ --focus-outline-width`
clearance on top/right/bottom offsets: viewport now stops 1px short so
the outline shows and the scrollbar abuts it (visible only while
focused anyway). Verified live: viewport rect now 1px inside the
container on all three sides.

---
## 2026-12-28 — Open files from the terminal: CLI + Ctrl+click + `ft` (merged to `main` as `f4935eb`)

Three surfaces, one funnel (`App.jsx` `openFilePathInEditor`, now with
`{line}` support; `EditorComponent` reveals the line once Monaco is ready):

- **CLI:** new `src-tauri/src/cli.rs` — pure `parse_cli_args` (positional
  file → editor, directory → terminal, by stat; `--editor`/`-e`,
  `--terminal`/`-t`/`--cwd`/`-C`, `--shell`/`-s`, `--flag=value`,
  `:line`/`:line:col` stripping with drive-colon guard, relative paths
  resolved against the launching cwd, `.` segments normalised). Requests
  queue in a process-global `OnceLock` (the single-instance callback runs
  before `AppState` exists); second launches forward via the existing
  single-instance plugin and ping `flexterm-open-requests`, first launches
  queue from `setup` argv. `App.jsx` drains via `take_pending_opens_cmd`
  on mount and on the event; `addNewTerminal(shellId, explicitCwd)` takes
  an explicit cwd. Requests show/focus the window (never toggle-hide).
- **Ctrl+click:** `src/platform/terminalFileLinks.js` (pure, 9 tests) +
  a custom `registerLinkProvider` in `TerminalComponent` for plain-text
  paths and a `linkHandler` (`allowNonHttpProtocols`) for OSC 8
  `file://` links (`rg --hyperlink`); both Ctrl/Cmd-gated, resolved
  against the source terminal's live `getTerminalCwd`. Context-menu
  "Open selection in editor" is the fallback. No backend change.
- **`ft` shortcut:** `FLEXTERM_BIN` (absolute `current_exe`) set on every
  spawn in `pty/session.rs`. Windows built-ins get `ft` inside the
  existing cwd hooks (pwsh/wps function, cmd `doskey`, WSL bash function
  via `FLEXTERM_BIN_WSL` + `windows_path_to_wsl`). Unix built-ins:
  bash `--rcfile` (sources real `.bashrc`), fish `--init-command`,
  sh `$ENV`, zsh `ZDOTDIR` redirect (symlinked startup files + wrapper
  `.zshrc`); only when args are empty (a `bash -c` invocation runs
  verbatim — caught by the `sinks_swapped_mid_spawn` test). Custom
  shells get the env var only. User accepted global definition too, so
  no rc-file installer was built.

Placement follow-up (same branch): tabs opened *from inside FlexTerm*
(Ctrl+click / context-menu selection, and CLI typed in a FlexTerm-spawned
shell) go to the **next tabset** after the source tabset, cyclically, via
`src/platform/nextTabset.js` + `App.jsx` `addTabToNextTabset`
(`ADD_NODE` CENTER into the next tabset; RIGHT off the only tabset to
split a new one). With a single tabset a new one is created. CLI opens
typed in any *other* terminal land in the active / last-active tabset:
the single-instance callback stamps `from_inside` when the launch
inherits the `FLEXTERM_BIN` spawn marker. Ctrl+O / drag-drop /
launch-panel opens keep active-tabset behaviour. 7 new tests,
including real-Model checks that CENTER lands in the target tabset and
RIGHT creates a second tabset.

Verification: `npm test -- --run` 467 passed / 31 files; `cargo test`
179 passed (168 + 7 CLI + 4 shells); `npm run build` exit 0 (deb 9.70 MiB
+ AppImage 91.94 MiB). Live smoke: bash `--rcfile` and sh `$ENV` hooks
fire `ft` correctly. **Not yet live-checked:** Ctrl+click, CLI forwarding,
`ft` inside a real FlexTerm terminal, fish/zsh hooks (not installed here),
all Windows hooks (cfg(windows) is compile-unchecked on Linux). Merged
with `--no-ff` as `f4935eb` on user acceptance. No board issue was
attached. A stray unrelated `src/scss/status-bar.scss` one-liner
(`--ink-1` → `--line`) was left uncommitted on purpose.

## 2026-12-28 — POV Quiet Studio merged to `main`

Merged `pov/visual-redesign-deepseek2` (4 commits: `7d785ee`,
`0b60ce9`, `de21d99`, `cb3b875`) into `main` as merge commit `052ec98`
(`--no-ff`, no conflicts). The two fixes HANDOFF still listed as
uncommitted (active-tab-pill hairline, oh-my-posh user-bin PATH) were in
fact already in `cb3b875`. Verified on the merged tree before pushing:
`npm test -- --run` 451 passed / 29 files, `cargo test` 168 passed,
`npm run build` exit 0 (deb 9.69 MiB + AppImage 91.90 MiB). Windows
transparent-window runtime check still outstanding. The feature branch
is left in place on origin; no board item was attached to it.

## 2026-12-28 — Active tab pill looked 1px low (tab-strip hairline)

**Symptom:** active tab pill appeared to have more margin above than below,
only on the active tab.

**Root cause:** the pill box was already centred (live tauri-pilot
measurement: 26px pill at top 4 / bottom 30 in a 34px strip, children
centred on 17). The asymmetry was the strip's bottom hairline: an
`inset 0 -1px 0` box-shadow painted over the strip's last pixel row, so
the visible dark gap below the filled active pill was 3px against 4px
above. Unselected pills are transparent, so only the active one showed
the box. Confirmed in the user's screenshot pixels (pill rows 4–29,
hairline row 33).

**Fix (uncommitted, `src/scss/flex_theme.scss` only):** `.flexlayout__tabset_tabbar_outer`
now uses a real `border-bottom: 1px solid var(--line)` instead of the
inset shadow + `border-bottom: 0`. The hairline sits inside the 34px
box, so the tab container (33px) centres the pill at 3.5px / 3.5px.
Live re-measure confirmed outer 34px / container 33px / pill top 3.5.
`npm run build` (deb + AppImage) passed. Awaiting user acceptance.
Follow-up (same file): tab pill height 26px → 25px (`tab_top_mixin` +
`.flexlayout__tab_button`; now exact 4px/4px gaps in the 33px container)
and `.flexlayout__splitter` dropped its local `--line: rgba(255,255,255,0.02)`
override so its `background: var(--line)` uses the shared hairline.
Verified in compiled CSS via `build:react`. Further user-directed tweaks
(same files): shared `--line` set to `#0F0F10` (was translucent white, so
all hairlines — strip border, splitter gutter, chrome edges — now use the
near-black value), and `.flexlayout__tab_button` border-radius 8px → 5px
and transition 120ms → 850ms (mirrored in `tab_top_mixin`). The
`.flexlayout__tab_button--selected` gradient/border/shadow rule was
already in effect; its source formatting was normalized to the
user-specified form (compiled output unchanged).

## 2026-12-28 — oh-my-posh `command not found` in FlexTerm terminals (Linux)

**Symptom:** `oh-my-posh: command not found` at shell start, FlexTerm only;
system terminals fine.

**Root cause:** `oh-my-posh` lives in `~/.local/bin`, a dir only
`~/.profile` adds to `PATH`. FlexTerm spawns interactive **non-login**
shells (issue #27, no `-l`), and the app inherits the desktop-session
`PATH` (no `~/.local/bin`), so `~/.bashrc`'s
`eval "$(oh-my-posh init bash …)"` failed. System terminals spawn login
shells, so `~/.profile` ran first. Reproduced with
`env PATH=<system-only> bash -i -c …` (error twice) vs login/augmented
PATH (resolves, version 33.4.4).

**Fix (uncommitted, on `pov/visual-redesign-deepseek2`):** Unix `spawn()`
prepends existing `$HOME/.local/bin` then `$HOME/bin` to the child's
`PATH` — the order `~/.profile` leaves them in — only when present and
not already there, before `shell.env` (profiles can still override).
New pure helper `with_user_bin_dirs` + `augment_user_bin_path` in
`src-tauri/src/shells.rs` with 2 unit tests. No login-shell semantics
change. Verification: `cargo test` 168 passed; `npm run build` (deb +
AppImage) succeeded. Live-app check with the rebuilt binary still
pending user acceptance.

## 2026-12-28 — POV Quiet Studio: launch panel + spreadsheet + transparent shell

Branch `pov/visual-redesign-deepseek2` on top of `7d785ee` (the earlier
command-deck cut). This pass is a user-directed visual prototype. The user
accepted the handover and asked for it to be committed and the branch
published; it is committed and pushed to `origin`.

**Launch panel.** Removed the command pill and command deck and restored the
top bar's actual job: a hidden-by-default, 600 × ~144 px floating launch
panel opened with `Ctrl+T`. Cards for Terminal / Editor / Spreadsheet, shell
chips, Settings and close; click/drag creation, focus restore, outside/focus
dismissal and `T/E/S/D/P/O` chords are wired in `App.jsx`. The palette entry
is **Toggle launch panel**. `CommandLauncher.jsx` and the old command-deck
chrome were removed. Docs and `01`–`06` captures were refreshed for the
returned panel.

**Spreadsheet theme and toolbar.** The default sheet now follows Quiet
Studio: native ink-dark cells, header rail and empty grid (cell field
`#303032`), hairline grid lines, Geist 11 pt default cell font and Geist
Mono 10 px header labels. Restored a compact 34 px formatting strip
(undo/redo, number format, font size, bold/italic/underline, font/fill
colour, border, merge, horizontal alignment; alignment folds into More at the
606 px pane). Fixed bottom-bar contrast: zoom percentage/controls, sheet
tabs and add-sheet icons. Selected/hover header overlays are translucent so
canvas labels stay readable; freeze handles are a hairline. The formula
bar/name box remains hidden (avoids the restored-sheet `A1:NaN` artifact).

**Colour-formatting research and fix.** Root cause: a global rule on
`.fortune-sheet-canvas` applied
`invert(1) hue-rotate(180deg) contrast(0.67) brightness(1.18) grayscale(1)`
to the whole rendered sheet. Cell data stored colours correctly, but
`grayscale(1)` destroyed hue and the remaining filter chain shifted
luminance: red fills arrived gray/white. Removing grayscale alone was not
enough (pure red `#ff0000` still measured ~`rgb(251, 165, 166)`; white became
dark gray). No global filter can both provide the dark default grid and
preserve arbitrary chosen colours.

Replaced the filter with native dark rendering in
`SpreadsheetComponent.jsx`: `defaultStyle` sets the dark default grid/grid
lines; `beforeRenderCell` fills default-white cells dark and styles default
text; `afterRenderColumnHeaderCell`/`afterRenderRowHeaderCell` repaint the
dark index rail. Explicit `bg`/`fc` is untouched. FortuneSheet freezes cells
under Immer, so the hook cannot add a missing `fc`; default text is instead
themed through a scoped `fillText` shim that only swaps default black during
a cell render, and defaults to the right light/dark contrast for the
effective fill. `afterRenderCell` clears the per-canvas override. The fill/
font colour popup's custom section is themed with the rest of the sheet;
palette swatches remain true colours.

**Verification.** `npm test -- --run` 451 passed / 29 files;
`cargo test --manifest-path src-tauri/Cargo.toml` 166 passed;
`npm run build:unpackaged` passed and produced
`src-tauri/target/release/flexterm`; no new bundle artifacts. Live dev checks
in the isolated `/tmp` config used Tauri Pilot + X11 `import`; toolbar red
fill stored `bg: '#f00f00'` and rendered exactly `rgb(240, 15, 0)`, typed text
on it auto-selected dark, and text on the unstyled grid stayed light. Also
checked no CSS filter remains, header labels on selected columns/rows, the
More menu at 606 px, bottom-bar contrast and the themed picker. The user's
live config was untouched.

**Final shell polish (same pass).** `.workspace-frame` is flush to the top
and sides: `margin: 0 0 8px`, `border-radius: 0 0 8px 8px`, and its own fill
and border are removed. `html`/`body`/`#root` and `.app` are transparent. The
window builder now uses `transparent(true)` and no opaque window/webview
background; Windows also gets `no_redirection_bitmap(true)` to prevent the
known transparent-window white flash. The shadow was reduced from
`0 22px 60px` to `0 2px 4px` so it fits inside the 8 px bottom inset.
Linux live check: workspace rect `[0, 0, 2560, 712]`, Tauri window depth 32,
desktop visible through the bottom inset/rounded corners in a root capture;
the unused `tauri::window::Color` import was removed. `npm run
build:unpackaged` was rerun after the shadow tweak and passed; the final
binary contains the small shadow. Windows runtime transparency remains for
the user's Windows check.

**Not exercised / residual.** Header-label scaling at non-100 % zoom and
canvas colours drawn by features such as conditional formatting or charts
were not tested. The formula bar/name box is still a follow-up. The POV
screenshot set in `docs/pov-screenshots/` predates the final flush/transparent
shell; `docs/pov-visual-redesign.md` §4/§11 records the authoritative
geometry.

---
## 2026-12-27 — S02 config & shell options: #53/#56/#34/#57 (accepted and merged)

Session S02 on branch `session/s02-config-shell-options` (cut from
`main` `8ca8cc5`, which already has S01/#55 and #58 merged): `8c7839f`
feat(#34) disable built-in/detected shells, `6eb712a` chore(#57)
`build:unpackaged`, `05db0b6` feat(#53/#56) fresh-install defaults +
opt-in scrollback history, `eae5d53` fix(#56) HST focus follow-up,
`2454437` feat(#56) checkbox setting + context-menu toggle (rework
after the first handover, on the user's #56 feedback), `edba851`
feat(#56) context-menu action labels (second user-feedback rework),
plus docs commits. **Accepted by the user 2026-12-27 after tests were
green and merged into `main` via `--no-ff` with `fixes #34 #53 #56 #57`;
session branch deleted; issues closed; board Done.** The issues went
In progress → In review at each handover (#56 back to In review after
each rework). #53/#56 decisions recorded as exact comments on the
issues, including the rework decisions on #56 (latest:
https://github.com/chm-dev/FlexTerm/issues/56#issuecomment-8124142340).

**#34 — disable shells.** New setting `disabledShells` (missing =
all enabled). One centralized, order-preserving backend filter feeds
pickers and shell actions, and spawn resolution skips disabled shells
(disabled/default/stale falls back to an enabled one). Settings
Shell-section checkboxes toggle membership; running terminals are
untouched. Backend last-shell guard rejects disabling every detected
built-in unless a usable custom profile remains; the UI is more
conservative and cannot uncheck the last built-in even when a custom
shell exists. Windows compile-audited only.

**#57 — unpackaged build.** `npm run build:unpackaged` =
`tauri build --no-bundle`; verified release binary produced with zero
new bundle artifacts.

**#53 — fresh-install defaults.** Default layout is a 50/50
Terminal/Editor row; the fresh-install editor tab seeds a plaintext
help buffer; generic new editor tabs open empty (JS welcome snippet
removed). Existing saved layouts untouched.

**#56 — opt-in terminal history.** Global `saveHistoryAuto` (default
false in Rust + renderer; Settings shows it as a checkbox, label
"Terminal saves history automatically"); per-terminal tab config
`saveHistory`, inherited from the global at creation; legacy/restored
tabs without the flag normalize to OFF. HST status-bar module for
focused terminals only, before the current path: green filled light
ON / hollow bordered light OFF, clickable button with a subtle
vertical separator. The per-terminal toggle is also in the terminal right-click
context menu as a plain item with dynamic action labels —
`Enable scrollback saving` when OFF, `Disable scrollback saving`
when ON (no checkmark) — same App handler as HST, so HST/menu/
settings stay in sync. Toggling OFF deletes the terminal's history
file; ON captures the current buffer; no load/save when OFF.
Follow-up `eae5d53`: `onMouseDown` prevention keeps terminal focus
on HST mouse click. Rework `2454437` (user feedback after the first
handover): global setting changed from an Enabled/Disabled select
to a checkbox, and the context-menu toggle was added (JS/JSX/SCSS
only). Rework `edba851` (second user-feedback rework): the
context-menu item switched from checkmark/checkbox semantics to
the action labels above, via the tested `contextMenuHistoryLabel`
helper; dead CSS removed.

**Verification (lead-run, final after the second rework).**
`npm test` **451 passed / 29 files** (one new
`contextMenuHistoryLabel` test); full `npm run build` ✓ (deb
9.46 MiB, AppImage 91.69 MiB); `cargo test` **166 passed** and
`cargo check --all-targets` clean (unchanged — the rework touched
only JS/JSX/SCSS); `build:unpackaged` verified earlier. **No live
app was launched; live config untouched. No Windows runtime**
(Windows compile-audited only).

**Residuals / open risks.** (1) #34: UI's conservative last-built-in
guard vs backend's usable-custom allowance — UI will not let the user
reach the state the backend would allow. (2) #56 history toggle/state
machine was unit-tested only in the lead's verification; the user's
acceptance confirmed the live tests are green. (3) A save already in flight
when toggling OFF could theoretically land after the delete, though
future flushes are gated OFF. HST focus behaviour fixed by
`onMouseDown` prevention.

**Worker performance report.** `s02-w1-setup` (task-1): stopped by
the user before it acted, in the earlier model-route mismatch (the
worker ran on the fallback route while the user required glimmer);
claimed task-1 but made no repo/board changes; lead released the
task; grade **F** by the rubric (stopped — not a work-quality
failure). `s02-w1-setup2` (tasks 1, 6, 13): set up branch, exact decision
comments on #53/#56, moved all four issues to In progress; also
handled the merge/close/push/branch delete (task-13); all
claimed/completed, no rework; grade **A**. Lesson: an isolated
setup task with verbatim comment text made branch/board state cheap
to verify. `s02-w2-shell-build` (task-2): implemented #34 + #57;
claimed/completed; tests passed; clear report; no rework; grade
**A**. Lesson: put the shell-filter at one backend choke point so
pickers/actions all follow. `s02-w3-defaults-history` (tasks 3, 4, 8, 10): implemented #53 +
#56, the HST focus follow-up, the user-requested #56 rework
(task-8, checkbox setting + context-menu toggle, implemented
cleanly), and the action-label rework (task-10, implemented
cleanly); all claimed/completed; one lead-found HST mouse-click
focus gap required a follow-up commit; grade **B** (for the earlier
HST focus follow-up). Lesson: check focus side effects of new
status-bar controls before handover. `s02-w4-docs` (tasks 5, 7, 9, 11, 12): handover docs, In-review
accuracy fix, the two rework handovers, and this acceptance
documentation; all claimed/completed; grade **A**.

---
## 2026-12-27 — #58 PTY output flood: Channel fetch queue hang (fix on branch, handed over)

Adhoc single-issue session on branch `fix/58-pty-output-flood` (from
`main` `4c48a6c`), board Backlog → In progress → In review. **Accepted
by the user 2026-12-27** (live exit-under-flood test: tab closed, exit
toast shown) and merged into `main` via `--no-ff` with `fixes #58`;
branch deleted, issue closed, board Done. Delegated one subagent at a
time:
read-only investigator → implementation → adversarial reviewer
(approve-with-fixes) → fix-up; lead verified independently.

**Root cause (verified in Tauri 2.13.1 source).** PTY coalescer sent
64 KiB base64 batches in `Channel<String>`; any payload whose JSON form
is ≥ 8192 bytes (`MAX_JSON_DIRECT_EXECUTE_THRESHOLD`,
`tauri-2.13.1/src/ipc/channel.rs:36`) goes through the unbounded
`__TAURI_CHANNEL__|fetch` queue, and `Channel::send` is fire-and-forget,
so a sustained flood (2M lines) piled up pending fetches and hung the
UI. Exact raw cap with a seq prefix: 6000 B → 8000 b64 chars + 20-digit
seq + `:` + 2 quotes = 8023 < 8192.

**Fix.** (a) `MAX_BATCH` 64 KiB → 6000; `flush()` slices per chunk
(replay recorded per slice, so reattach replay is below threshold by
construction). (b) Bounded ack credit window: new `DataGate`
(Mutex+Condvar, `HashSet` pending, `CREDIT_WINDOW = 16` ≈ 96 KiB);
wire payload `"<seq>:<base64>"` with a process-global `AtomicU64` seq
(unique across sessions, so stale acks after id reuse are no-ops by
construction); renderer acks via new `pty_data_ack(terminal_id, seq)`
command after `terminal.write`'s parse callback. Exit flush and
reattach replay bypass the window; `close()` wakes a blocked coalescer;
reader sets a draining flag before dropping `chunk_tx` so a blocked
coalescer finishes the batch as Bypass and `emit_exit` cannot stall on
acks. Reviewer findings fixed: exit-wake on reader disconnect,
acquire-before-replay-record (reattach duplicate), global seqs.

**Verification (lead-run).** `cargo test` **159 passed** (baseline
150 + 9); `cargo check --all-targets` clean; `npm test` **425 passed /
27 files** (baseline 421/27); `npm run build:react` ✓; full
`npm run build` ✓ (deb 9.46 MiB, AppImage 91.67 MiB). **Live flood
(release binary, isolated `/tmp/flexterm-prof-58-fix` config, WebKit
inspector probes, `yes flexterm-study-line | head -n 2000000`):**
`channelFetch` **0** throughout (10,140 `pty_data_ack` calls); rAF over
23.3 s of flood: 61.7 fps, p95 20 ms, max 26 ms, zero frames >33 ms;
post-flood marker write succeeded; clean quit via `windowControl`,
live config untouched. Exit-under-flood verified at gate/flush unit
level only (shell input queue prevents a live `exit` mid-pipeline);
Windows/ConPTY paths compile-audited only (gate code has no `#[cfg]`
gates; `llvm-rc` absent on this host).

**Residual (accepted, reviewer nits).** `ackTerminalData` swallows
invoke rejections (a lost ack shrinks the window by one; 16 losses =
deadlock until close/reattach — by the documented no-timeout design);
`cargo fmt --check` dirty repo-wide pre-existing.

---
## 2026-12-27 — S01 / #55 push-based cwd + file-mtime tracking (accepted and merged)

Session S01 on branch `session/s01-push-cwd-mtime` (cut from `main`
`0b7e70c`): `b5f2807` feat(tauri) backend push, `2148a1e` docs decision
record, `68b0557` fix backend stale mtime observation + cwd post-poll
guard, `99d4b99` feat(renderer) push subscriptions, `64e473f` fix
(renderer) focus refresh, watch cleanup leak, failed-save pending,
plus this docs commit. **Accepted by the user 2026-12-27 and merged
into `main` via `--no-ff` with `fixes #55`; session branch deleted;
board Done.** Acceptance testing found a pre-existing PTY output
transport issue under a 2M-line flood (Tauri Channel fetch backlog) —
filed separately as issue **#58 (Backlog)**, NOT part of #55.

**Decision — backend watcher for all shells (not hooks/OSC 7 on Unix).**
A per-terminal watcher polls the *same* source as `Terminal::cwd`
(`/proc/<pid>/cwd` Unix; PEB/OSC 7 Windows) at 500 ms, change-only
event `terminal-cwd-changed {terminalId, cwd}` (`cwd` always a string;
failed read never emits; first successful poll emits the initial value;
≤1/tick; `closing` + `Manager::is_current(id, generation, pid)` guards;
emitted from the watcher thread via `AppHandle`, not the PTY hot path).
Measured 2026-12-27 in `/tmp`: `readlink /proc/self/cwd` 2.3 µs/op,
`stat` 1.7 µs/op — 8 terminals @2/s ≈ 37 µs/s (~0.004% of one core).
Hooks rejected (rc/startup interference, custom-shell misses, no gain);
no inotify (the 3 s poll has the exact semantics; atomic-save/network-fs
hazards). No prompt hooks injected on Unix (#27 intact);
`get_terminal_cwd`/`get_file_mtime` remain for one-shots.

**File mtime.** Backend `FileMtimeWatcher` registry (refcounted per
trimmed path, 3 s poll, change-only `file-mtime-changed {path, mtimeMs}`;
stat failure/unknown never emits; first successful stat only baselines;
generation-guarded against stale observations across
resubscribe/own-save). `watch_file_mtime(path)` → `{success,
mtimeMs:number|null}` (non-null = initial baseline);
`unwatch_file_mtime(path)` → `{success:true}`, idempotent.
`write_text_file` refreshes the watcher baseline on success.

**Renderer.** StatusBar 500 ms cwd interval removed: subscribes once to
`terminal-cwd-changed` (focused-terminal gate, `platform/cwdTracking.js`),
keeps one-shot `get_terminal_cwd` for initial focus and click re-read;
`focusRevision` in `App.jsx` for `SET_ACTIVE_TABSET` (alt+arrow / click
into component) so the bar refreshes without a layout save.
EditorComponent 3 s mtime interval removed: subscribes to
`file-mtime-changed` before watch, uses the watch return as baseline,
stashes/replays events around baseline/save, own Save re-baselines with
paired watch/unwatch, cleanup only unwatches an established
subscription (late watch resolution releases its own ref); failed Save
replays pending against the unchanged baseline. Helpers:
`fileChangeDetection.js` / `cwdTracking.js` / `statusBar.js`;
`electronAPICompat` exposes watch/unwatch and listen wrappers.

**Lead-verification fixes.** (a) `FileMtimeWatcher` stale poll
observation after unsubscribe/resubscribe (generation/epoch guard +
deterministic test); (b) cwd watcher re-checks `closing`/`is_current`
after poll before emit; (c) StatusBar focus refresh on
`SET_ACTIVE_TABSET`; (d) Editor watch cleanup refcount leak / late
watch; (e) failed-save pending mtime state.

**Verification (lead-run).** `cargo test` **150 passed, 0 failed**;
`cargo check --all-targets` clean; `npm test` **421 passed / 27 files**
(actual main baseline 384/26 — the session prompt's 358/25 was stale;
all pre-existing tests preserved); `npm run build:react` ✓; full
`npm run build` ✓ (vite + release Rust + deb 9.44 MiB + AppImage
91.65 MiB).

**Live #52 profile re-run** (2026-12-27 ~13:00–13:06; isolated
`/tmp/flexterm-prof-s01-before|after`, release binary before vs after,
shared-basic 4T+3E+1S, idle/active/settle 20 s each,
`WEBKIT_DISABLE_DMABUF_RENDERER=1` — llama-server held ~22 GiB VRAM;
X11, 2560×720; raw logs `/tmp/flexterm-s01-profile/logs/s01-before|after`
and `experiments/tauri-profile/logs` [ignored/untracked]):

- **Idle req/min 179.98 → 0.00** (before: `get_terminal_cwd` 39 +
  `get_file_mtime` 21 per 20 s ≈ 117 + 63/min; after: no delta — 100%
  reduction vs the ≥90% / ~0–10 target). Settle: 182.99 → 0.00.
- **Active:** before 4238.59/min incl. `write_terminal` 1384,
  `save_terminal_history` 7, cwd 40, mtime 21; after 2345.61/min =
  `write_terminal` 1384 + history 8 only (typing unchanged; no
  cwd/mtime IPC). Active per-minute rates are **not** apples-to-apples
  (raf span 20.55 s before vs 35.61 s after — typing wait variance);
  report the raw deltas and idle rate, not the active ratio.
- **CPU (% of one core):** idle 0.48+2.28=2.76% → 0.43+2.09=2.52%;
  settle 0.52+2.19=2.71% → 0.48+2.04=2.52%; active 9.03+25.48+0.19=
  34.70% → 9.17+26.09+0.14=35.40% (≈ same).
- **rAF:** idle 62.2 fps, p95 17 ms, max 17 ms both; settle identical
  p95 (max 20 before); active p95 17 ms both (max 193 before, 241
  after; 8 frames >33 ms both); effectiveFps 71.6 before / 67.4 after
  (span/typing variance) — no frame-time regression. Visual snapshot:
  components rendered, status bar `/home/chm` with folder icon.
- **#52 stop rule: no further perf work after this without a new
  measured issue.**

**Worker performance report.** The specified worker route
`gllimmer-turbo/muse-glimmer-1.5-30b` was rejected by the platform
subagent model-selection setting; workers ran on the available parent
route `dsh-opencode-go/deepseek-v4.1-flash`. Agent Teams tools were
initially unavailable; the user enabled them mid-session and tasks 1–5
were tracked on the shared board.

- **s01-w1-backend** (task-1 + task-3): backend implemented + follow-up
  race fix; task-1 reassigned then completed, task-3 completed;
  escalated decision + contract + evidence proactively. **Grade B** —
  solid; one lead-found stale-observation race and cwd close/emit window
  needed follow-up. Lesson: measure/specify cross-thread entry identity
  and close windows up front.
- **s01-w2-renderer** (task-2 + task-4): renderer implemented +
  follow-up fixes; both claimed/completed; flagged the alt+arrow caveat
  and baseline-count discrepancy. **Grade C** — solid core push wiring,
  but three lead-found regressions/gaps (`SET_ACTIVE_TABSET` focus
  refresh, watch cleanup refcount race, failed-save pending) required a
  follow-up commit. Lesson: when removing a poll, enumerate every thing
  the poll masked (focus-only actions, failed-save state) and test
  lifecycle interleavings.
- **s01-w3-docs** (task-5): handover docs written; task-5
  claimed/completed; no rework, clear report. **Grade A** — accurate
  first-pass consolidation of decision, contract, verification/profile
  numbers and constraints. Lesson: consolidating the superseded
  in-progress entry kept one final record.

---
## 2026-12-26 (latest) — #23 Linux port + #43 acceptance tests accepted; merged to `main`; board Done

**User accepted the Linux-port handover (#23) and the acceptance checklist
(#43)**, moving both **In Review → Done/closed** on the board. That closes the
last open #23 exit criterion — the Windows build from `feature/linux-port`
(#43 §G). All #23 subtasks are Done (#25–#30, #32–#36, #42).

**Merge.** `feature/linux-port` (code `9a4a5dd` + `bc3af6c`, docs through
`6f269ff`, plus this acceptance commit) merged into `main` and pushed. The
merge touched only `HANDOFF.md` / `PROGRESS.md`; `main`'s single divergent
docs commit (`9f3dd26`, 2026-12-24) carried a stale parallel narrative (repo
rename addendum, #22 GitHub-Pages capture, the old #23-research capture) whose
events are already in git history and on the board, so this branch's continuous
record won the conflict.

**State.** Linux port complete and merged; Windows x64 parity accepted. Next
per the board: **#55** (Tauri perf: push-based cwd + file-mtime tracking, M,
P1) then **#53** (fresh-install defaults, S).

---
## 2026-12-26 (later) — #42 follow-up: DOM dragleave guard; accepted

**The first #42 handover was not enough.** User testing: drops worked only at
random (nearly never right after launch, ~60–70% later), the placement state
vanished after a short hover, and every *successful* drop logged
`TypeError: this._rootElement.removeEventListener` from
`_onDragCancel ← _onDragLeave`. Root cause: WebKitGTK also emits DOM drag
events for an OS file drag. FlexLayout's glass pane still had its HTML5
`dragenter`/`dragover`/`dragleave` listeners, and
`addTabWithDragAndDrop(undefined, …)` never seeds `_dragDepth`: a DOM
`dragleave` on the glass ran `_onDragLeave` → `_onDragCancel` and silently
cancelled the mirrored drag before Tauri's `drag-drop`; when Tauri's drop won
first, the delayed `dragleave` ran after `hideGlass()` cleared `_rootElement`
and threw. Reproduced in Xephyr by dispatching a DOM `dragleave` 300 ms into
the drag: without the guard the drop was lost; diagnostic logs showed a
continuous `_dragDepth = 0`, no Tauri `drag-leave`, and drops landing after
the guard.

**Fix (commit `bc3af6c`).** New `suppressGlassDomDrag(dragDrop)` in
`src/platform/fileDrag.js`: removes FlexLayout's three DOM drag listeners from
the glass for the native mirror and installs a pass-through guard that only
`preventDefault`s dragenter/dragover/drop (no navigation) — it never cancels.
Called from the App `startDrag` adapter right after
`addTabWithDragAndDrop`. Three tests added; `npm test` **384 / 26 files**.

**Acceptance.** User manually tested the clean final build in Xephyr: slow and
fast drops, anywhere in the layout, every time — no timeout, no errors.
`npm run build` OK. Board: **#42 Done/closed**; #23 stays In Review (assigned
chm-dev, all subtasks now Done); #43 In Review — the Windows build from
`feature/linux-port` (§G) is the only remaining #23 exit criterion. Test
Xephyr session stopped afterwards.

---
## 2026-12-26 — #33/#35/#42 fixed; Linux port handed over (In Review)

**All open #23 subtasks completed** on `feature/linux-port`, code commit
`9a4a5dd` (this docs update follows):

- **#33 dropdowns.** `color-scheme: dark` on `:root`, a
  `<meta name="color-scheme" content="dark">`, and global
  `select`/`option`/`optgroup` dark styling. The closed select is now
  dark/readable on WebKitGTK; the open list follows the desktop GTK theme
  (verified dark with `GTK_THEME=Adwaita-dark`, white with dark text on
  the default light theme). No custom dropdown.
- **#35 native spinners.** `FontSizeInput` is now `type="text"` +
  `inputMode="numeric"`; the WebKitGTK number spinners are gone and typed
  entry still parses/clamps on commit.
- **#42 flaky native file drop.** Root causes confirmed: the old
  `handleFileDragEnter` awaited `readTextFile` before starting the mirrored
  FlexLayout drag (fast drops lost); `addTabWithDragAndDrop(undefined)`
  starts at `_startX/_startY = 0` with `_dragging = false` (a drop with no
  threshold-crossing move takes the cancel path); and unguarded
  `_onDragCancel`/`dragleave` dereferenced `_rootElement` after
  `hideGlass()`. New `src/platform/fileDrag.js` controller (+23 tests) and
  thin App.jsx adapters: synchronous drag start on `drag-enter` with a
  language-only optimistic editor state, a parallel validation read, a
  primed drop (threshold-crossing move, exact move, mouseup), guarded
  cancel via public `isActive()`, and per-session phases so late reads never
  touch a newer drag. `content` is deliberately not seeded (the editor's
  mount read owns it). Fixed test count: **381 passed / 26 files**.

**Verification.** `cargo test` 141 passed; `npm test` 381/26; `npm run
build` OK (deb 9.42 MiB, AppImage 91.65 MiB). Live in nested Xephyr/metacity
(release binary, isolated `/tmp` config): Settings closed dropdowns are dark
and readable, the font-size field shows no native spinners, the shell list
is readable (dark when GTK is dark); Nemo→layout file drops succeeded
**9/9** with fast and slow moves, each opening the correct file (plus
earlier single-file runs). Counter-check: `GTK_THEME=Adwaita-dark` made the
popup dark, confirming the popup follows the desktop GTK theme.

**Glimmer run (xhigh, `muse-glimmer-1.5-30b`).** #33 first pass: correct
CSS/`color-scheme` diagnosis and minimal fix, verified by tests/build.
Its follow-up added `window_builder.theme(Some(Dark))` to make the popup
dark; the lead reverted that hunk after a live check showed the popup is
drawn by WebKitWebProcess from the desktop GTK theme — the UI-process
`gtk-application-prefer-dark-theme` did not reach it. #42: deep, correct
root-cause confirmation (all three hypotheses, correcting the optimistic
`content` idea), clean controller + tests, no lead code fixes. #35 was
done by the lead (trivial).

**Board.** #23, #33, #35, #42 **In Review**; #23 assigned `chm-dev`. #43
remains Parked (#43 §G Windows build + user acceptance); #31 (post-v1)
untouched. Remaining before merging to `main`: user acceptance and the
Windows build from `feature/linux-port`. Test processes stopped; only
`/tmp` configs and `/tmp/flexterm-dnd-test` remain (safe to delete).

---
## 2026-12-25 (late) — Finish Linux port first; #55 CWD back to Backlog; new Parked column

User changed course: finish the **Linux port first** (#23 In progress), fix
the remaining minor Linux bugs, and do the CWD/file-mtime performance work
(#55) **after** the port. **#55 is back in Backlog**; **#43 acceptance tests
are temporarily Parked** (Windows build/run remains open under #43). Known
Backlog loose ends: #42 DnD race, #33 Linux dropdowns, #35 native spinners,
#53 fresh-install defaults; the board is authoritative.

Board workflow clarified: **`In review` stays** (handed over, awaiting user
test). **`Parked` is a new separate column** used only for short-term
reordering — not a gate, not a long-term state; return items to
Backlog/In progress when resumed. Docs updated: `AGENTS.md` § Board workflow,
`HANDOFF.md`, `DECISION.md` plan update. #44 remains accepted (stay on Tauri;
research branch unmerged as evidence). No code changed.

---
## 2026-12-25 (late) — #44 accepted; resume Linux port; new perf issue #55

User **accepted the #44 recommendation** (stay on Tauri, no Electron return)
and asked to record it. After the handover they reviewed the GTK 3 WebKitGTK
~60 fps cap (WebKit bugs 199376 / 330539 explain Tauri's 62 fps vs Electron's
144 fps) and Electron's Wayland-native support, and chose not to reopen —
Wayland stays out of scope. `DECISION.md` updated with the acceptance;
**#44 and #45–#52 closed Done**; **#23 and #43 moved In progress** (user will
build Windows from `feature/linux-port` to confirm usable); research branch
`research/electron-return-44` remains **unmerged** as evidence.

Created **#55** (`enhancement`, `linux`; Backlog, Size M, P1): *Tauri perf:
push-based cwd and file-mtime tracking (remove polling IPC)*. Baseline
171–180 req/min idle (cwd 117/min focused terminal only; mtime 54–63/min for
three file-backed editors); design in research branch `47-ipc.md` /
`52-performance.md`; estimate 1.5–2.5 dev-days, target ≥90 % fewer steady-state
requests. Order after Windows check: #55, then #42 DnD race fix.

---
## 2026-12-25 (late) — #44 research decision: NO-GO / stay Tauri; handover docs

**Delivered.** `feature/linux-port` @ `c273890`: `docs/research/electron-return/FINAL_REPORT.md`,
`DECISION.md`, `comments/44.md`; #44 synthesis comment posted
(https://github.com/chm-dev/FlexTerm/issues/44#issuecomment-8077487147); board
#44 + #45–#52 **In review**, #23/#43 Blocked awaiting the decision. Research
branch `research/electron-return-44` @ `dd530c9` (pushed, **UNMERGED**): the
#45–#52 sub-docs + clean-GPU corrections, README, comments and raw evidence
`experiments/electron-return/**`, `experiments/tauri-profile/**`; #45–#52 issue
comments posted. This handover edit is verified/committed by the lead (reference
by name until its hash exists).

**Decision: NO-GO — stay on Tauri (approach 3).** Zero materiality triggers
(performance/rendering, correctness, DnD, IPC, hotkeys/system, memory, bundle);
the effort test also fails: fresh Electron shell **21–30 dev-days** (4–6 wks,
3.5–5k LOC) vs Tauri fix path **≈4–5 dev-days** (#42 DnD ≤2 + IPC push
1.5–2.5 + GPU check) → ~3–4× over the ≤1.5× bar; revive-manyTerm2 **23–32**.
Electron DnD 25/25 valid but Tauri fix ≤2 dev-days; IPC push Tauri 1.5–2.5
dev-days, ≥94 % fewer requests; memory tie-breaker only (README erratum: the
"Tauri >1.5 GiB while Electron <1 GiB" clause is an Electron-*advantage*
condition, not a downside). Plan: (1) user-session GPU-contention check;
(2) #42 DnD race fix; (3) IPC push refactor; (4) fix the stale `docs/linux.md`
shortcut line (fatal only on Windows); then stop perf/rendering work. User
accepts/overrides first; research branch stays unmerged.

**Verification evidence (lead-verified).** PSS recomputed from raw JSONL:
Electron 446.0/475.2 idle, 621.6 active; Tauri 415.8/442.1 idle, 1303.7/1705.2
active; clean-GPU n=1 Electron 438.3/644.6, 466.0/597.8 and Tauri
462.1/1346.6, 503.6/2393.8 (WebKitWebProcess 1859.4 stressed active). DnD
ledger 25 valid/25 success on nested Xephyr + 1/1 host. 8T spawn/exit stdout +
typed-echo + screenshot; hotkey logs (Alt+`, --toggle, --hidden, conflict
WARN+force-visible, height/bounds); clean-GPU frames Tauri 61.98/62.24 fps
p95 17 ms, Electron 144 fps p95 7 ms; Tauri default WebKit env now 62 fps (old
zero-rAF withdrawn); clean Tauri active memory spike reproduces and is larger;
old GPU-loaded collapses/performance numbers withdrawn; a task-id
misattribution (clean-GPU Electron vs Tauri) was corrected.

**Remaining risks / known edges.** Clean-GPU frames are single-run (no
medians); clean memory n=1 vs 3-rep medians; Tauri active typing did not land
(output-only; Electron's did); 2M-line/terminal flood is extreme, window-end
sample, no post-settle; DnD 25 trials on nested Xephyr (+1 host), Windows/
WebView2 untested; Electron unpackaged/no installer; Windows/ConPTY +
packaged/`asarUnpack` + Wayland untested; tray menu not clicked; new-shortcut
map state blocked by the then-stuck pointer grab; decision awaits user
acceptance; research branch unmerged.

**Glimmer performance review + model actions + lead corrections.**
- glimmer (default): #51/#46 — strong primary-source/npm evidence, honest
  uncertainties (node-pty ABI, unmeasured sizes), corrected stale issue counts.
  Mistake: #46 miscounted shim methods as 33 defined/32 used; actual 32/31 —
  lead caught it via parse, sent back, fixed.
- glimmer-xhigh (xhigh): #51 addendum/#42 scoping/#49 threshold — deep code
  reading, flagged the missing 8T log. Mistake: wrote "lead spot-checked 8T"
  without evidence, corrected to pending after lead catch; later verified and
  updated. #42 scope 1.5–2 days conditional, line refs verified.
- Model action / GPU confound: the local Muse-Glimmer 30B llama-server held
  17.7 GiB VRAM during all early measurements and caused GPU-contention
  artifacts (Tauri default zero-rAF/no-paint, Electron shared-layout ~1 Hz
  rAF, old p95 26 ms, …). The user identified it; the lead halted synthesis and
  had DeepSeek agents repeat on a clean GPU after the user unloaded Glimmer
  and said not to use it in the meantime. All confounded findings were
  withdrawn/annotated; Glimmer was not used after the unload.
- Lead corrections: #46 method counts; #51 8T overclaim; clean-GPU corrections
  to 52/48/45 docs; task-11/13 attribution; README memory-threshold erratum
  (memory stays tie-breaker only); independent raw re-checks.

**Cleanup.** Stuck X11 pointer grab from DnD automation cleared; clipboard was
overwritten by the #50 round-trip test (last test value `restored-by-test`; no
user config touched — isolated /tmp configs); experiments only on the research
branch.

---
## 2026-12-25 (later) — Board gate: #44 research In progress, everything else Blocked

User moved all In progress tasks to Blocked and put the Electron
migration research (#44) In progress. Board now: #44 In progress;
#23 and #43 Blocked (plus pre-existing #6, #17 Blocked); everything
else Backlog/Done. **Decision first:** research the Electron-return
go/no-go (#44, sub-issues #45–#51, pick up #46 first) before any
other effort — #42, #33/#35/#34, #53 and the #43 Windows build (§G)
stay parked until the decision lands. HANDOFF updated to match.

---
## 2026-12-25 (later) — #43 clean-machine check: user reports deb + AppImage good

User confirms the `.deb` and AppImage were checked on a clean machine
(§F) and are good. **#43 remaining: Windows build (§G) only.**

---
## 2026-12-25 (later) — fresh-install defaults PASS; default-config change → backlog #53

With all three config dirs absent (old dirs moved aside, migrated
config backed up), the user launched the installed `flexterm`: clean
from defaults (`config: loaded from defaults`, zero migration lines,
`config.json` = bounds only 2560×720). Old dirs restored afterwards;
the fresh config itself awaits the user quitting the instance before
the pre-fresh backup is restored. User flagged the default config
needs a change at some point (minor, not now) — captured as
**#53** (Backlog, `enhancement`); what exactly should change is TBD
by the user when picked up.

---
## 2026-12-25 (later) — #43 §B clean-startup / migration PASS

Lead backed up the live config to
`~/flexterm-backups/com.flexterm.app-cleanstart-20261225-1912/`
(verified identical), snapshotted 444 checksums of the two old
migration-source dirs, removed `~/.config/com.flexterm.app`, and the
user launched the installed `flexterm` from bash. Result: old
last-used layout opened; `app.log` shows `config: migrated previous
Tauri config from …` + `config: migrated terminal history from …`,
`migratedFrom: com.example.flexclaude-terminal`, 6 history files,
old dirs byte-identical (md5 diff clean). **§B: PASS.** Backup kept
for revert; remaining on #43: clean-machine (Ubuntu 24.04/Mint 22.3)
and Windows build (§G) only.

---
## 2026-12-25 (later) — #43 §A deb accepted; #42 investigated, root cause found, fix deferred

User installed the CI `.deb` via apt and confirmed all works
("dpkg -l proves it"); independently verified: `ii flex-term 1.0.0`,
`dpkg -V` clean, all files present, installed binary caps at
`GLIBC_2.39`, instance running. **§A deb: PASS.** Remaining on #43:
AppImage live launch, clean-machine (Ubuntu 24.04/Mint 22.3 — no
container runtime on this host), Windows build (§G). User reports
installed app feels snappier — unmeasured, likely bias/external; no
claim recorded.

**#42 investigation (no fix — user: own board task, addressed
separately).** Console logs downloaded from the issue attachments.
Root cause is a race in `src/App.jsx` `handleFileDragEnter`: it
`await`s `readTextFile` IPC before setting `fileDragRef.active` and
calling `addTabWithDragAndDrop`. During the await, `handleFileDragOver`
/ `handleFileDragDrop` early-return, so any drop released before the
read resolves is lost — hence ~1 in 10–15 (only slow drops win). Even
after the drag starts, `DragDrop.startDrag(undefined)` leaves
`_dragging=false` until a synthesized `mousemove` >5px from origin;
a `mouseup` before any `mousemove` takes the cancel path with no
`dropInfo`, so no `addNode`. The `TypeError: this._rootElement…` is
flexlayout-react 0.7.15: `_onDragCancel`/`_onMouseUp` dereference
`_rootElement` unconditionally while `hideGlass()` sets it `undefined`
— double-cancel / post-drop DOM `dragleave` throws. `App.jsx`
`handleFileDragLeave` also calls private `_onDragCancel` unguarded.
`[TAURI] Couldn't find callback id` warnings on drag-enter over a
terminal are secondary/unpinpointed (suspect effect re-registration
on `editorCounter` churn). Proposed fix for the #42 task: start the
mirrored drag synchronously on drag-enter (optimistic editor state,
initial `mousemove` at enter position), read the file in parallel and
cancel+toast on failure; on `drag-drop` synthesize `mousemove` then
`mouseup`; guard `_onDragCancel` with `isActive()`; functional
counter update. No code changed.

---
## 2026-12-25 (later) — #43 live CI-binary launch verified

After the user killed their local instance, the lead launched the CI
deb-extracted binary directly: clean startup (empty stderr, `tray:
created (linux-ksni)`), main window `FlexTerm` 2560×936,
`WM_CLASS=flexterm`, `com.flexterm.app.SingleInstance` + tray
`StatusNotifierItem` on the bus. `--toggle` hid (focus lost) and
re-showed (focus restored) the window, process staying alive both
times; `windowclose` quit it cleanly; a fresh `--toggle` with no
instance started visible. Config restored from the pre-launch backup
(only the append-only `app.log` retains the test lines). Still user-only:
`sudo apt install` of the `.deb` + menu/visual checks, AppImage launch,
clean-machine check, Windows build.

---
## 2026-12-25 — #43 post-push verification (CI artifacts inspected; sudo/visual steps handed to user)

User asked for help on #43, doing sudo commands and visual confirmation
themselves; lead did everything non-sudo/non-visual. **CI artifacts
downloaded** (`gh run download 51791206245` → `/tmp/flexterm-ci-43/`,
sha256 recorded: deb `990cf828…`, AppImage `a4e2d117…`, NSIS
`ac74c083…`): deb control `Package: flex-term`, `Depends:
libayatana-appindicator3-1, libwebkit2gtk-4.1-0, libgtk-3-0`; desktop
entry `desktop-file-validate` exit 0, `Keywords=terminal;shell;quake;
drop-down;console;`, `Actions=Toggle` → `flexterm --toggle`,
`StartupWMClass=flexterm`, 512×512 icon present. **glibc bound
verified**: `objdump -T` max `GLIBC_2.39` on both the CI deb binary and
the CI AppImage binary (local Mint 27 binary also 2.39). AppImage
extracted (`--appimage-extract`): bundles `libwebkit2gtk-4.1`,
`libjavascriptcoregtk-4.1`, `libgtk-3`, `libsoup-3.0` + WebKit
processes, `ldd` resolves them inside the AppDir — `docs/linux.md`
claims confirmed. NSIS (`FlexTerm_1.0.0_x64-setup.exe`, 5,931 KiB —
name confirmed, not an assumption) lists only `flexterm.exe` +
`$PLUGINSDIR`: no updater, as parked. Binary brand sweep: the only
`flexclaude` hit is the migration source dir names in `config.rs`
(intentional); "Welcome to FlexTerm Editor" is in the frontend bundle
(`EditorComponent.jsx:68`), not plain Rust strings.
**Wayland refusal PASS** on the CI deb-extracted binary:
`XDG_SESSION_TYPE=wayland` → exit 1, exact stderr message, `FATAL:`
line in `app.log`.
**Live CI-binary launch NOT done**: a local-build instance (PID 3555,
started 16:16 via `~/Desktop/Link to flexterm` symlink → `WM_CLASS`
"Link to flexterm") was already running — `pgrep -a flexterm` missed
it (matches `comm`, truncated to 15 chars) until `pgrep -f` / `/proc`
scan. The CI binary correctly hit single-instance ("second launch …
→ focusing main window") and exited; the lead did not stop the user's
instance. Read-only window check: main window "FlexTerm" 2560×936,
`_NET_WM_STATE_SKIP_PAGER/SKIP_TASKBAR`. Config backed up to
`/tmp/flexterm-ci-43/config-backup-20261225-182246` (only `app.log`
appended since). HEAD CI run `51820703726` also green — three
consecutive green runs.
**Docs fix (uncommitted)**: `docs/ci.md` status banner and Windows
"first execution" line were stale ("CI has not been executed") —
updated to the green runs + glibc verification. Remaining for the
user: `sudo apt install` of the CI `.deb` + menu/tray/Alt+`/toggle
visual checks (§A), AppImage launch (§C), Ubuntu 24.04/Mint 22.3
clean-machine check, Windows build (§G). `AGENTS.md` edit also still
uncommitted. Nothing committed (commit workflow: after acceptance).

---
## 2026-12-25 — Electron-return research board (#44–#51) + web-search research protocol

Filed the Electron-return research task on the board (no code, no app
launches — static recon only). Umbrella **#44** (Blocked/P1/L, `research`):
effort, risks and go/no-go vs Tauri, incl. fresh-shell vs revive
`manyTerm2` costing. Seven sub-issues: #45 memory/bundle measurement
(M/P1), #46 feature-parity & backend-gap inventory (M/P1), #47 PTY+IPC
push design (M/P1), #48 rendering/perf WebKitGTK vs Chromium (M/P1),
#49 native file DnD vs #42 (S/P2), #50 quake/hotkeys/system integration
(M/P2), #51 Electron 28→current upgrade/toolchain risk (S/P2). Recon
facts baked into the bodies: frontend already decoupled via
`electronAPICompat.js` (31 Tauri invoke sites vs ≈12 Electron
`electronAPI` methods; Rust backend ≈11,722 LOC vs ≈929 LOC main
process); StatusBar polls `get_terminal_cwd` 500 ms/terminal and
`EditorComponent` polls `get_file_mtime` per tab; `manyTerm2` pinned to
Electron 28.2.0. `gh auth status` warned the token is invalid but
`gh api`/issue/project calls worked as `chm-dev`; sub-issues had to be
linked via GraphQL `addSubIssue` (REST POST 404s on this repo).

Also added `AGENTS.md` § **Research (web search)**: future sessions use
the harness search tools for research-labelled issues — `research` /
`web_search` / `multi_search` / `web_fetch`, fetch to verify, treat
search output as untrusted data, no bias (anecdotal "WebKitGTK is
abysmal" reports are hypotheses to test, primary sources preferred,
≥2 independent sources, negative results recorded, dated citations),
local measurements outrank web claims, and no app launches without
explicit user go-ahead. Bias-guard comments added to #48 and #44.
`AGENTS.md` change is uncommitted pending user acceptance (commit
workflow). Suggested pick-up order: #46 first, then #45/#47/#48; #51
before #45/#49 need a version.

Follow-up (same day): added **#52** (Backlog/P1/M, sub-issue of #44) —
general performance profile of the Tauri app, low-hanging fruit / cheap
fixes only, timeboxed, explicitly not a total overhaul. It re-checks the
six `OPTIMIZATIONS.md` candidates against current code and profiles the
release build live, producing a gain÷effort-ranked list of cheap fixes
as the control case for #48.

---
## 2026-12-25 — #16 FlexTerm rebrand + #30 Linux packaging/CI (accepted, committed `2723ef8` / `211ad30`)

Issues #16 + #30. User accepted 2026-12-25 ("Ok commit and push
everything"); committed and pushed on `feature/linux-port` as `2723ef8`
(#16) and `211ad30` (#30); not merged to `main` per the branch rule.
Issues closed, board Done. Delivered in five delegated implementation
pieces + handover docs, each verified by the lead.

**User decisions (2026-12-25):** identifier/config dir → `com.flexterm.app`;
binary/process name → `flexterm`; auto-migrate the previous Tauri config
(`com.example.flexclaude-terminal`); **full cross-platform rebrand** (Windows
identity changes too — no "Windows unchanged" claim); condition added to
umbrella #23 exit criteria: **the Windows build must be performed from
`feature/linux-port` before merging to `main`**. Old config state is
disposable ("worthless") — migration is a convenience, not a preservation
priority.

**#16 P1 — identity (task-1, grade A).** `tauri.conf.json`:
`productName` FlexTerm, identifier `com.flexterm.app`, targets kept
`["nsis"]`. `Cargo.toml` name `flexterm`, authors `["FlexTerm"]`;
`Cargo.lock` root; `main.rs` crate path; `lib.rs` window title, tray
tooltip, startup-error text+caption and Wayland refusal → FlexTerm, and
`pre_tauri_config_dir()` → `com.flexterm.app`. `package.json` /
`package-lock.json` name `flexterm`.

**#16 P2 — config migration (task-3, grade A-).** `src-tauri/src/config.rs`:
on a genuine first run (no readable new `config.json`/`.bak`; an `app.log`
alone counts) copies the whole previous-Tauri document (bounds/layout/
settings/presets/shells/terminalCwds) and `terminal-history/*.json` (only
if the new history dir is absent/empty, never overwriting), sets
`migratedFrom: "com.example.flexclaude-terminal"`, and falls back to the
existing Electron migration (`flexclaude-terminal`, layout/shells only)
if the previous Tauri config is absent/corrupt. Never overwrites an
existing new config. Path resolution for Windows `%APPDATA%` and Unix
XDG/HOME via pure injectable helpers; wakes the writer so migration is
durable. 9 new tests. Decision (lead): history copy stays **independent**
of config parse success — a corrupt old config must not strand scrollback.
Lead correction, re-verified: a duplicate/misleading
`config: migrated layout/shells from <old Tauri path>` log line was fixed
by moving the Electron log inside the Electron branch.

**#16 P3 — renderer strings (task-2, grade A).** `index.html` title,
`EditorComponent.jsx` WELCOME_CONTENT ("Welcome to FlexTerm Editor"),
`src/scss/app.scss` header comment, `vite.config.js` comment
(`flexterm.exe`). Internal identifiers deliberately kept (tests
unchanged): `flexclaude.editor.*` command ids and `flexclaudeFileBacked`
context key.

Live-verified (#16): window title `FlexTerm`;
`WM_CLASS(STRING) = "flexterm", "Flexterm"` (instance, class); process
`flexterm`; D-Bus `com.flexterm.app.SingleInstance`; fresh
`~/.config/com.flexterm.app` got the old config + 6 history files; old
dir `~/.config/com.example.flexclaude-terminal` byte-identical
(md5 `e4c275a9…`); `--toggle` hides/shows a single process.

**#30 P1 — Linux packaging (task-4, grade A-).** New
`src-tauri/tauri.linux.conf.json`: targets `["deb", "appimage"]`,
Linux-only `bundle.icon` incl. new `icons/512x512.png` (copy of the 512
icon), `bundle.linux.deb.desktopTemplate: "linux/flexterm.desktop"`.
New `src-tauri/linux/flexterm.desktop` (Handlebars: Name/Type/Comment/
Exec/Icon/Terminal=false, `Categories=System;TerminalEmulator;`,
`Keywords=terminal;shell;quake;drop-down;console;`,
`StartupWMClass=flexterm`, `Actions=Toggle;`, `[Desktop Action Toggle]`
`Exec={{exec}} --toggle`, `Name=Toggle`). New `docs/linux.md` (install/
uninstall, artifacts, host deps, toggle/keybinding, single-instance/
Alt+`, tray/GNOME, updater parked, prereqs, rebuild). Main
`tauri.conf.json` untouched by packaging (only the #16 rename). Verified:
`.desktop` generated as `FlexTerm.desktop`, `desktop-file-validate` exit
0; deb control `Package flex-term`, `Depends libayatana-appindicator3-1,
libwebkit2gtk-4.1-0, libgtk-3-0`; AppImage carries a byte-identical
desktop entry; console `gtk-launch FlexTerm` (temp XDG_DATA_HOME/PATH
with the deb's extracted desktop+icons+binary) opened the 2560×720
window and `flexterm --toggle` hid/showed it; AppImage runs directly.
Artifacts: `FlexTerm_1.0.0_amd64.deb` ≈9.42 MiB,
`FlexTerm_1.0.0_amd64.AppImage` ≈91.65 MiB,
`src-tauri/target/release/flexterm`.
**Finding correcting #30's assumption:** the AppImage DOES bundle
WebKitGTK/GTK: `usr/lib/libwebkit2gtk-4.1.so.0`,
`libjavascriptcoregtk-4.1.so.0`, `libgtk-3.so.0`, `libsoup-3.0.so.0`,
`libayatana-appindicator3.so.1`, `webkit2gtk-4.1/{WebKitWebProcess,
WebKitNetworkProcess}`; it still needs host base libs (glibc, X11/XCB,
GL/EGL/GBM/DRM, fontconfig/freetype/harfbuzz/fribidi/wayland-client,
…) and FUSE 2 (`libfuse2`/`libfuse2t64`) to mount, or
`--appimage-extract-and-run`. The worker's first `docs/linux.md` repeated
the old "does not bundle WebKitGTK / host needs `libwebkit2gtk-4.1-0`"
claim — the lead caught it against the extracted AppImage; the worker
rewrote the section and corrected the lead's host-lib list (graphite2 is
bundled).

**#30 P2 — CI (task-5, grade A-).** New `.github/workflows/ci.yml`:
triggers push (all branches)/pull_request/workflow_dispatch,
`permissions: contents: read`, concurrency `cancel-in-progress`, one
`build-and-test` job, `fail-fast: false`, matrix `windows-latest` +
`ubuntu-24.04` (explicit pin for the glibc 2.39 baseline); steps:
`checkout@v7`, `setup-node@v7` (Node 24, npm cache),
`dtolnay/rust-toolchain@master` + `toolchain: "1.95.0"`,
`Swatinem/rust-cache@v2` + `workspaces: src-tauri -> target`, version
prints, Linux apt deps (build-essential pkg-config libwebkit2gtk-4.1-dev
libxkbcommon-dev libsoup-3.0-dev libayatana-appindicator3-dev libxdo-dev
libssl-dev librsvg2-dev patchelf; `libfuse2` deliberately omitted —
only needed to *run* an AppImage), `npm ci`, `npm test`,
`cargo test --locked`, `cargo check --all-targets --locked`,
`npm run build`, `upload-artifact@v7` per OS (`flexterm-linux-ubuntu-24.04`
deb+AppImage, `flexterm-windows-nsis` nsis/*.exe,
`if-no-files-found: error`). `Cargo.toml` gains `rust-version = "1.95"`
(Tauri 2.13.1 MSRV is 1.92). New `docs/ci.md` (triggers/matrix/steps/
artifacts, Rust pin layers, glibc baseline = Ubuntu 24.04+/Mint 22.3+
(incl. Mint 27/Ubuntu 26.04), not Ubuntu 22.04/Mint 21; how to lower;
local builds vs CI; truthful status; updater parked). No root
`rust-toolchain.toml` (would force every local build; CI pins 1.95.0,
Cargo enforces the floor). Lead corrections, fixed: (a) `rust-cache`
needed `workspaces: src-tauri -> target` (default `. -> target` would
cache a nonexistent target and `cargo metadata` at root fails); (b)
action refs bumped from node20-era v4 to v7 (node24; Node 20 retired
from Actions runners 2026-09-23). The worker also corrected the lead's
glibc inference: the local Mint 27 build has `objdump -T` max
`GLIBC_2.39`, so the floor cannot be inferred from host glibc (docs now
say verify with `objdump`). **CI had not been executed at acceptance**
(no commit/push allowed before); the post-acceptance runs are recorded
below.

**Evidence totals.** `cargo test` (from `src-tauri`): **141 passed**
(P1 132 → P2 +9); also **141 passed under Rust 1.95.0** (lead:
`CARGO_TARGET_DIR=/tmp/lead-rust195 cargo +1.95.0 test --manifest-path
src-tauri/Cargo.toml --locked`, exit 0; temp dir cleaned). `npm test`:
**358 passed, 25 files**. `cargo check --all-targets`: clean.
`npm run build` (lead): exit 0, both bundles. Windows compile audit
(scratch copy with only `tauri_build::build()` skipped):
`cargo check --target x86_64-pc-windows-msvc --all-targets` exit 0;
only warnings are scratch-only unused `tauri-build` and the pre-existing
Windows `run_with_timeout` never-used. Direct cross-check stops at
`tauri-winres` `llvm-rc` (expected on a Linux host). Windows was never
built/linked/tested.

**Environment:** Linux Mint 27 (Ubuntu 26.04), glibc 2.43
(`ldd --version`); default Rust 1.101.0 + **1.95.0 now installed** in
rustup for CI parity; Node v27.0.0-alpha locally (CI uses Node 24);
`xdotool 3.20160805.1` now installed as a dev-only verification tool
(workers kept lacking it; user arranged the install). Verification
safety lesson: never select/close windows by title — Nemo and velocitty
windows on this machine are titled "FlexTerm"; identify the app's window
by PID (`xdotool search --pid` / `_NET_WM_PID`; main window is the
2560×720 one). The lead accidentally closed a velocitty window this way
once.

**Known edges:** CI unrun / Windows unverified (see above). Pre-existing
(first-run log lines): in `setup()` the `startup:` and `job:`
`log::line` calls run before `Config::load` creates the config dir, so on
a genuinely fresh config dir (e.g. first launch under the new
identifier) those two lines fail and print `app.log unwritable
(<dir>/app.log): No such file or directory` to stderr; migration/
everything else still works and the log starts at `config: loaded from
defaults`. Recorded as a known edge (candidate cleanup), not a
regression. AppImage host deps/FUSE 2 as above; AppImage build downloads
its `linuxdeploy`/`AppRun` tools. Updater parked. Internal ids keep the old prefix (above). Old
config state disposable.

**Next:** watch the first CI run (incl. the first Windows tests + NSIS),
check the CI-built artifacts, run the Windows build from this branch (user
condition in #23), finish #43's remaining items (CI artifacts, clean
machine, local Windows build); then #42 (native file drop) when the user
chooses, then #33/#35, #34. Merge to `main` only when the user asks.

**Follow-up (2026-12-25, later):** during acceptance testing the user found
**#42** — native file drag-and-drop from Nemo onto the layout is flaky
(~1 in 10–15 works; console callback warnings on drag-enter, and
`TypeError: … this._rootElement.removeEventListener` only on the success
path). Reproduced on AppImage, `npm run dev` and the static release binary
(not checked on the .deb); independent of #16/#30. Logs attached to the
issue; no code research done in the reporting session. The full user
acceptance checklist is **#43** (assigned chm-dev, board In progress) —
next session should remind the user of its remaining items (CI artifacts,
clean machine, local Windows build) and point there. #16/#30 were accepted
and committed; #43's remaining items still apply.

**CI follow-up (2026-12-25, later):** first push run 51788966625 —
ubuntu-24.04 green; windows-latest failed at `npm test` on
`explorerPath.test.js` (`fileManagerName(undefined)` invokes the default =
running platform, i.e. "Explorer" on Windows; the non-string-platform list
wrongly included `undefined`) → fixed in `f0b7d1c`. Second run 51790251323
— ubuntu-24.04 green; windows-latest passed frontend tests then failed
`cargo test` in `commands::clipboard::windows_tests::
round_trips_text_through_the_win32_clipboard` (both Windows clipboard
tests open the process-wide clipboard; run in parallel they close each
other's handle — "Thread does not have a clipboard open") → serialized
with a static mutex in `60d5786`. Third run 51791206245 — **green on both
OSes**; artifacts `flexterm-linux-ubuntu-24.04` (97,803,821 bytes) and
`flexterm-windows-nsis` (6,055,447 bytes). The collected
`docs/redesign_inspirations/` images were committed separately as
`aa061c1` (not part of #16/#30). #43 remains open for the artifact /
clean-machine / local Windows checks.

## 2026-12-25 — xterm WebGL on Linux: dev gate diagnosed, opt-in added (committed `e42c264`)

User report: "xterm.js is not using webgl in linux builds. Neither dev build
nor release build." Diagnosis — **not an engine problem**:

- **Dev**: deliberate gate, `ENABLE_WEBGL = !import.meta.env.DEV`
  (`TerminalComponent.jsx`), so tauri-pilot screenshots/accessibility can see
  terminal content (WebGL canvas has `preserveDrawingBuffer:false` → blank
  captures). Nothing to fix there by default.
- **Engine**: standalone WebKitGTK 2.52 probe (Python gi) and the real app
  with the gate temporarily forced on both create **WebGL 2.0** contexts
  (NVIDIA 620.73.04, X11/Cinnamon). wry 0.58.2 already sets
  `settings.set_enable_webgl(true)`. In the forced dev run, pilot `eval`
  showed a live 495×648 WebGL2 canvas in `.xterm-screen` and no
  `.xterm-rows` DOM — WebGL genuinely rendering.
- **Release**: the production bundle constant-folds the gate away
  (`!DEV` → unconditional `new WebglAddon()` + `loadAddon`), same code path
  as the verified dev run. No release-specific blocker found; the user
  confirmed via devtools in the probe instance that the terminal canvas is
  present.

Fix (user decision: keep DOM default in dev, add an opt-in): `--webgl` CLI
flag or `FLEXTERM_WEBGL=1`/`true`/`yes` env var, parsed in `lib.rs` setup
(next to `--hidden`), forwarded as `window.__FLEXTERM_WEBGL__ = true` via
`WebviewWindowBuilder::initialization_script` (runs before any app script);
`ENABLE_WEBGL = !import.meta.env.DEV || window.__FLEXTERM_WEBGL__ === true`.
Startup log now records `webgl=<bool>`. Release builds are unaffected
(gate folds to `true` regardless; verified in the built chunk).

Verified live with tauri-pilot: `FLEXTERM_WEBGL=1 npm run dev` → log
`webgl=true`, `__FLEXTERM_WEBGL__=true`, one WebGL2 canvas, no DOM rows;
plain `npm run dev` → `webgl=false`, DOM rows present (36), no WebGL canvas.
`npm test` 358 passed; `npm run build` exit 0 (release binary + 9.41 MiB
.deb). Config backup restored after the live checks. Committed on
`feature/linux-port` as `e42c264` (user accepted 2026-12-25; no board
issue — not in the backlog).

## 2026-12-25 — #29 Linux clipboard + file-manager commands (accepted, committed `3bc4106`)

**Issue #29** "Linux: clipboard (read+write) and file-manager commands" (size S).
Delivered in 3 delegated pieces + this docs piece; the lead verified each piece
live. User accepted 2026-12-25 ("Tests are green"); committed and pushed on
`feature/linux-port` as `3bc4106` (not merged to `main` per the branch rule);
#29 closed, board **Done**. Delegated workflow: P1–P3 by subagents
(gllimmer-turbo / muse-glimmer-1.5-30b, effort xhigh), lead verified each.

**P1 — Linux clipboard** (`commands/clipboard.rs`; Linux-only `arboard 3.7`,
`default-features=false` — X11 backend, no image/Wayland data-control; `Cargo.lock`;
`lib.rs` registration; `electronAPICompat.js`, `TerminalComponent.jsx`,
`electronAPICompat.test.js`):
- `read_clipboard_text` via arboard through one process-wide `Clipboard`
  (`OnceLock<Mutex<Option<Clipboard>>>`) so X11 selection ownership survives
  command calls; each op runs on a detached worker thread bounded by a 3 s
  `recv_timeout` (never blocks the IPC caller / GTK main thread); arboard's own
  ~4 s read timeout bounds the detached worker. Timeout → `{success:false,
  error:"clipboard operation timed out after 3000 ms"}`. Arboard errors mapped
  to the Windows wording where meaning matches (`ContentNotAvailable` →
  "clipboard is empty or contains no text"). Windows read path untouched.
- New `write_clipboard_text(text)`: Linux via the same arboard handle; Windows
  Win32 `SetClipboardData` (compile-verified only); non-Windows/non-Linux stubs
  return unsupported.
- Renderer copy (`copySelection`) is now native-first
  (`window.electronAPI.writeClipboardText`), falling back to
  `navigator.clipboard.writeText` only when the native command fails/throws —
  so Windows copy also uses the native command first with web fallback.
- Verified (lead): `cargo check --all-targets` clean; `cargo test` 123 → 127;
  `npm test` 350 → 352. Live (X11 dev build + tauri-pilot, config backed
  up/restored): `xsel` → IPC read; IPC write → `xsel -ob` shows the text
  (static owner); in-app `ctrl+v` paste executed the clipboard command; in-app
  `ctrl+shift+c` copy put the selected terminal row on the X clipboard with no
  fallback warning in pilot logs; unresponsive X clipboard owner (`/tmp/dead-owner`
  C probe) → timeout in 3.012 s, app still responsive, read recovered after
  owner exit.
- Known edges: on timeout the detached worker holds the clipboard mutex until
  arboard finishes (~4 s), so a quick second read can queue; clipboard contents
  are owned by the app while it runs (no manager fallback when the app quits);
  Windows copy native-first path is compile-verified only;
  `navigator.clipboard.writeText` WebKitGTK grant not directly probed
  (native-first makes it moot).

**P2 — Linux file-manager commands** (`commands/files.rs`; Linux-only
`zbus = "5.19"`, already locked via tauri — no new packages; commands already
registered):
- Reveal `org.freedesktop.FileManager1.ShowItems` and open-dir `ShowFolders`
  over the session bus via zbus blocking API; 5 s bounded detached worker;
  fallback `xdg-open` (reveal falls back to opening the parent directory;
  open-dir falls back to `xdg-open <dir>`); if both fail → `{success:false,
  error}` naming both. `file://` URIs percent-encode raw bytes
  (spaces/non-ASCII/specials), paths canonicalised; guards unchanged; Windows
  `ShellExecuteW` paths untouched; non-Windows/non-Linux stubs re-gated.
- Deliberate escape hatch: env var `FLEXTERM_FILEMANAGER_FORCE_XDG_OPEN`
  (non-empty and not `0`) forces the `xdg-open` fallback (used to verify the
  fallback live; also a manual workaround).
- Verified (lead): `cargo test` 127 → 132 (+5: URI encoding, parent/call args,
  force-fallback/backend selection, combined error, timeout);
  `cargo check --all-targets` clean; live (dev + tauri-pilot):
  `open_path_in_explorer /tmp/flexterm-p2-lead` → `{success:true}`, new Nemo
  window `flexterm-p2-lead`; `reveal_file_in_explorer
  '/tmp/flexterm-p2-lead/Ü dir with space/répört file.txt'` → `{success:true}`,
  Nemo `Ü dir with space` with `répört file.txt` selected (screenshot; status
  bar "selected (18 bytes)"); guards (`… is not a directory`, `cannot stat …`);
  fallback exercised live with the env var. Worker also verified the `xdg-open`
  fallback live.
- Known edges: without FileManager1 (or no session bus) reveal silently
  degrades to opening the parent folder without selecting the item (no user
  indication); `xdg-open` is spawn-only, so a missing handler (not missing
  binary) is not detected; a 5 s D-Bus timeout can still complete later and open
  a second window after the fallback opened one; `run_with_timeout` is duplicated
  in `files.rs` and `clipboard.rs` (small cleanup candidate).

**P3 — platform-appropriate labels** (`platform/explorerPath.js` + tests,
`TerminalComponent.jsx`, `StatusBar.jsx`, `EditorComponent.jsx`):
- New pure helpers `fileManagerName(platform)`, `openCurrentPathLabel(platform)`,
  `revealFileLabel(filePath, platform)` using the existing `currentPlatform()` /
  `__APP_PLATFORM__` mechanism. Windows keeps the exact prior strings (`Open
  current path in Explorer`, `Reveal <path> in Explorer`); Linux/other
  non-Windows now shows `Open in File Manager` (terminal context menu +
  status-bar folder icon title/aria-label) and `Reveal <path> in File Manager`
  (editor F15 tooltip). `Open File location` was already neutral and is
  unchanged. Gating/callbacks/command names untouched.
- Verified (lead): `npm test` 352 → 358 (+6 helper tests); live snapshot:
  status-bar button "Open in File Manager", terminal context menu item "Open in
  File Manager", zero "Explorer" occurrences in `document.body.innerText` /
  snapshot. Editor tooltip verified by unit tests + code only (not live).

**Build / cross-platform:** lead ran the full `npm run build` (Tauri release):
exit 0 → release binary + `FlexClaude Terminal_1.0.0_amd64.deb` (9.41 MiB).
Final totals after P3: `cargo test` **132 passed**, `npm test` **358 passed**,
`cargo check --all-targets` clean. Windows pre-check
(`cargo check --target x86_64-pc-windows-msvc`) still stops at the documented
missing `llvm-rc` (tauri-winres build script); a P1 scratch copy with only that
step skipped passed `--all-targets`. Linux-only deps are target-gated. Windows
read path untouched; copy is now native-first via the new Win32 write
(compile-audited only, no Windows run here; P2's Windows diff is comments/stub
gating only).

## 2026-12-25 — Storage cleanup + dev profile `debug = 0` (ad-hoc, not a board issue)

**Audit:** workspace was 13 GiB, almost all `src-tauri/target/` (debug
9.95 GiB, release 2.02 GiB, `x86_64-pc-windows-msvc` check-only 0.22 GiB);
`build/` was only 18 MB. Debug bloat was stale hash dirs — 41
`flexclaude-terminal` variants (8 each of lib/bin/test-lib/test-bin, from
check/build/test runs and the pre/post-`linux-ksni` feature change) plus
15 zero-byte `.rmeta` files from interrupted builds — plus 1.34 GiB of
incremental sessions. No `[profile]` sections existed, so dev used the
default `debug = 2` (full debuginfo: 336 MB debug exe, 80–100 MB plugin
build scripts).

**Tier 1 + 2 (accepted, executed):** `cargo clean -p flexclaude-terminal`
for both profiles, then removed `target/x86_64-pc-windows-msvc`, `build/`,
`src-tauri/gen/schemas`, `node_modules/.vite`. Frees ~5.7 GiB. Note:
`cargo clean -p`'s dry-run did not list the top-level exes, but the real
clean removed them — the release `.deb` and all dependency artifacts were
preserved. `cargo check --all-targets` passed afterwards (3 s, deps cached).

**`debug = 1` vs `debug = 0` measurement** (serde dependency family,
isolated target dirs, `opt-level = 0` throughout): debug=0 **35 MB**,
debug=1 **56 MB**, debug=2 **56 MB** — 1 ≈ 2 (line tables dominate
DWARF; variable info adds little at opt-level 0), and 0 saves ~35–45% of
the debug cache. This corrected the earlier estimate that `debug = 1`
would shrink several-fold; that shrinkage comes from release's
`opt-level = 3` + `debug = false` combined. **Decision:** `[profile.dev]
debug = 0` in `src-tauri/Cargo.toml`, then `cargo clean --profile debug`
(the profile change invalidates every debug fingerprint, so the cache was
dead weight anyway). Release cache + `.deb` deliberately kept: the dev
profile change does not affect release fingerprints.

**Caveats:** first debug build after this clean is cold (all ~344 crates);
`RUST_BACKTRACE` / native `gdb` lose file:line and local variables
(function names remain) — use `--config profile.dev.debug=1` for a
one-off native debugging session, no file edit needed. tauri-pilot and
CDP debugging are unaffected (pilot is gated on `debug_assertions`, not
on debuginfo). Verified: isolated `serde` build with the new config
finishes as plain `[unoptimized]` (no `+ debuginfo`) with a ~3.9 MB
`serde_core` `.rlib`.

## 2026-12-25 (Linux port) — #36 Linux instant quake toggle, slide delay removed (accepted, committed `570bcd3`)

**User request:** after #28, are there timeouts before the app is hidden/shown?
If so, remove them for the Linux build. **Audit:** `window/quake.rs` `slide()`
ran 9 frames × 16.667 ms sleeps (~150 ms); hide happened only after the loop
(window stayed visible ~150 ms too long); show called `show()` immediately
but the bounds save came after the loop. The 250 ms `TOGGLE_DEBOUNCE_MS` is a
between-toggle debounce and was kept; `activate.rs` XID retry sleeps
(20×20 ms) are focus-only and kept. (The original #36 scope was the Muffin
slide clamp found under #28; the user re-scoped it to removing the delay.)

**Implementation (only `src-tauri/src/window/quake.rs`, committed on
`feature/linux-port` as `570bcd3`, board #36 Done):** `quake_geometry_for()` extracted
from the slide. `slide()` now dispatches: Linux `instant()`, non-Linux
`slide_animated()` keeps the original 9-frame slide bytes-for-bytes (park,
`animating`/generation, post-slide bounds save). Linux `instant()` bumps
`generation` on every toggle; show = `set_size(target)`/`set_position(target)`
(never park) → `show()` → `set_focus()` → spawn a `quake-activate` worker to
send EWMH activation (synchronous `activate()`'s XID retries blocked the main
loop that must process the pending map); hide = `hide()` + `config.flush()`
immediately. `animating` is never set on Linux; bounds persist via the run
loop's `Resized`/`Moved` saves. The geometry-unavailable/maximized fallback
`plain()` also defers activation on Linux and now takes `ctl`; Windows
`plain()` unchanged.

**First-show focus regression and fix:** first verification pass found the
first show left root `_NET_ACTIVE_WINDOW` on the previous app, with
`_NET_WM_STATE_DEMANDS_ATTENTION` and `WARN: activate: no X11 window id after
retries` (the window id was not yet available synchronously). Fixed with the
deferred worker + generation guard (stale workers abort on a newer toggle)
and re-verified.

**Live verification (release build, isolated temp configs; no app left
running, user config untouched):**
- Old build hide latency: 171.3 / 162.7 / 163.1 ms; show 20.7–26.1 ms.
- New build hide latency: 10.3 / 13.2 / 14.5 / 14.9 ms (one fast 6.1 ms);
  show ~19–26 ms. Lead's independent check: hide 27 ms with polling overhead.
- First-show focus after fix: window mapped 50.5 ms, `_NET_ACTIVE_WINDOW` =
  window at 64.1 ms, `_NET_WM_STATE` = SKIP_PAGER, SKIP_TASKBAR, FOCUSED
  (no DEMANDS_ATTENTION), `app.log` zero WARN lines.
- First Activate after show+focus hides immediately; show → wait 350 ms →
  hide still unmapped 1.5 s later and root active window is not the app (no
  stale worker re-focus); normal cycles focus fine.
- Bounds: fresh temp config gets `bounds {"x":0,"y":0,"width":2560,"height":720,"scaleFactor":1.0}`
  after show and hide; geometry 2560×720+0+0; persists.
- **Quake height-floor observation (pre-existing):** with an edited temp
  config, edge/height are applied, but heights below ~42% floor at 600 px
  (30% → 600, 40% → 600, 50% → 720, 60% → 864). The old slide called the same
  `set_size`, so this is not a #36 regression; not fixed by #36.

**Tests/build:** `cargo check --all-targets` clean; `cargo test` **123
passed**; `npm run build` exit 0 → release binary + deb (~9.35 MiB);
`cargo fmt --check`: changed file clean (pre-existing diffs elsewhere
untouched). **Delegation trail:** audit + instant path (muse-glimmer xhigh),
live verification old-vs-new (muse-glimmer), focus-fix (muse-glimmer),
re-verification (muse-glimmer); lead independently re-ran tests and the
first-show focus/hide check (first show active window = app, no WARN,
hide 27 ms, bounds 2560×720+0+0). Windows slide unchanged (not built here;
cfg-gated).

**Outcome:** accepted by the user 2026-12-25; committed and pushed on
`feature/linux-port` as `570bcd3` (not merged to `main` per the branch rule);
#36 closed, board **Done**. Next: #29 → #30.

---
## 2026-12-25 (Linux port) — #28 Wayland refusal + linux-ksni tray + X11 verification (accepted, committed `920d5c6`)

**Delegation:** #28 picked up on a new evaluation branch
`feature/linux-port-muse-glimmer`, created from `feature/linux-port` (HEAD
`e9d3397`), so the user can judge a small model (muse-glimmer, effort xhigh)
doing the work.
Work was done one piece at a time by muse-glimmer subagents — Wayland gate,
ksni tray, X11 live verification, tray live verification, docs — with the
lead verifying each piece (lead re-ran tests/check, reproduced the Wayland
refusal and the Muffin slide clamp, and physically clicked the tray icon).
User accepted 2026-12-25; merged back into `feature/linux-port` (fast-forward)
and committed as `920d5c6`; the evaluation branch was deleted.

**What changed (3 code files):**
- `src-tauri/src/lib.rs` — Linux-only Wayland refusal at the very top of
  `run()`, before the Tauri builder: if `XDG_SESSION_TYPE` trims/case-insensitively
  equals `wayland`, print a clear stderr message (FlexClaude Terminal/FlexTerm
  does not support Wayland sessions yet; log into/run an X11 (Xorg) session),
  best-effort `FATAL: refusing to start in a Wayland session; X11 (Xorg) is
  required` into `app.log` (via `pre_tauri_config_dir()`: `$XDG_CONFIG_HOME`
  absolute non-empty else `$HOME/.config` + `com.example.flexclaude-terminal`),
  then `exit(1)`. Pure `wayland_session(Option<&str>)` with 2 unit tests
  (wayland variants; x11/tty/empty/None). X11 / unset / empty unchanged;
  Windows cfg'd out.
- `src-tauri/src/lib.rs` — tray startup log now `tray: created (linux-ksni)`;
  the `show_menu_on_left_click(false)` comment now says that flag is
  libappindicator semantics and under ksni the desktop's StatusNotifier host
  decides left click (Activate emits `TrayIconEvent::Click` Left/Up) vs menu;
  the "Show / Hide Window" menu item stays as the guaranteed path. Menu/click
  handlers unchanged.
- `src-tauri/Cargo.toml` — under `[target.'cfg(target_os = "linux")'.dependencies]`
  added `tauri = { version = "2.13.1", features = ["linux-ksni"] }` (declared
  only there, not on the main tauri entry, so Windows never enables it; Cargo
  unions features per target). `src-tauri/Cargo.lock` adds `ksni 0.3.9` +
  transitive `arc-swap`, `crossbeam-queue`, `pastey`, `task-local`; no version
  bumps. Windows not built here (no toolchain); ksni is target-gated.

**Tests/build:** `cargo check --all-targets` clean (0 warnings); `cargo test`
**123 passed** (2 new Wayland tests over 121); `npm run build` exit 0 →
release binary + `FlexClaude Terminal_1.0.0_amd64.deb` (9.33 MiB). User config
never used in tests (fresh temp `XDG_CONFIG_HOME`).

**Live verification (release binary, isolated temp config; no app left
running; user config untouched):**
- Wayland refusal: `XDG_SESSION_TYPE=wayland` → exit 1, stderr message,
  `FATAL: ...` in `app.log`, no window.
- Tray (ksni): app registers `org.kde.StatusNotifierItem-<pid>-1` /
  `/StatusNotifierItem` with `org.kde.StatusNotifierWatcher` (xapp-sn-watcher);
  panel icon visible (the blue `>` glyph of `icons/32x32.png` — easy to mistake
  for an overflow chevron, but it is the app's icon). A real XTEST left-click
  on that panel icon toggled the quake window hidden→shown→hidden and the
  shown window became `_NET_ACTIVE_WINDOW`; D-Bus `Activate(0,0)` gave the same
  toggle; D-BusMenu `GetLayout` on `/MenuBar`: ids 1 = "Show / Hide Window",
  2 = "Settings", 3 = "Quit"; Show/Hide and Quit events worked, Quit exited
  cleanly and deregistered the SNI item. (`show_menu_on_left_click(false)` is
  ignored by ksni; the host decides.)
- Hidden start / `--toggle`: `--hidden` starts unmapped (a 10×10 InputOnly
  placeholder exists; the real 2560×720 window is realized on first show); a
  second launch with `--toggle` shows it at default quake bounds; `--toggle`
  again hides it; bounds `{x:0,y:0,width:2560,height:720,scaleFactor:1.0}`
  persisted in config after show and after hide; clean quit + relaunch
  `--hidden` + `--toggle` landed at the saved bounds. Defaults: edge top,
  height 50%, monitor 2560×1440.
- Frameless/behaviour: `_MOTIF_WM_HINTS` decorations 0, no
  `_NET_FRAME_EXTENTS`, `_NET_WM_STATE_SKIP_TASKBAR`+`SKIP_PAGER`, fixed
  WM_NORMAL_HINTS, no `data-tauri-drag-region`/`startDragging` in `src/`;
  `.decorations(false)` / `.skip_taskbar(true)` / `.resizable(false)` in
  `src-tauri/src/lib.rs` (~L395-409).

**Slide animation finding (important):** `window::quake::slide` calls
`set_position` 9×/150 ms, but **Muffin clamps managed windows to the work
area**, so Y stayed 0 throughout show and hide (sampled with `xwininfo`
~10–25 ms; hide still unmaps after the loop, so the ~150 ms delay remains).
Control Xlib tests: a managed window asked for y=-200/-720 lands at y=0 and
y=1440 at the work-area bottom; same for dock/utility/notification/desktop
types; only an override-redirect window can move off-screen. So the #28
assumption "`set_position` works on X11" does not hold on Muffin (matches the
Electron slide not working for the user). Per user decision (2026-12-25:
minor, mid priority — don't implement now; defer or abandon) this is
**deferred to new issue #36** ("Linux: quake slide animation is clamped by
Muffin on X11 (slide does not animate)"), labels enhancement+linux, Backlog,
Size M, linked as a sub-issue of #23. #28 still delivers the working toggle;
#28 exit criteria no longer block on the slide. **Do not claim the slide
works.**

**Outcome:** accepted by the user 2026-12-25; committed and pushed on
`feature/linux-port` as `920d5c6` (merged from the evaluation branch
`feature/linux-port-muse-glimmer`, deleted; not merged to `main` per the
branch rule); #28 closed, board **Done**. Next: #29 clipboard/file-manager →
#30 packaging (needs rebrand #16); #33/#35 Linux UI bugs; #34 TBD; #36 slide
deferred. Known edges updated: powerline prompt glyphs rendering as
missing-font boxes in xterm is **expected** (the user's prompt and default
font settings, user-confirmed 2026-12-25), not a bug. GNOME still needs an
AppIndicator/KStatusNotifier extension for the tray (non-fatal by design).

---
## 2026-12-25 (Linux port) — backlog additions from the #27 retest; Windows-target pre-check

**Backlog (user requests; all captured on the board as Backlog):** **#33** Bug: Linux dropdowns are white with white text (`bug`, `linux`); **#34** Feature: allow disabling default detected shells (`enhancement`, general); **#35** Bug: Linux font size setting draws native number spinners (`bug`, `linux`). #33 and #35 were then linked as sub-issues of the Linux umbrella **#23** (they were the only `bug`+`linux` issues); #34 stays standalone. A comment on **#29** records that Linux file-manager entry points — "Open current path in Explorer" (`open_path_in_explorer`) and the editor's F15 "Open File location" (`reveal_file_in_explorer`) — plus platform-appropriate label wording ("Open in File Manager" / "Open Location") are already in #29's scope; no duplicate task.

**Windows-build pre-check (no Windows toolchain):** added the `x86_64-pc-windows-msvc` Rust target on the Linux box. From `src-tauri/`, `cargo check --target x86_64-pc-windows-msvc` compiles all Windows dependencies (tauri/wry/tao, portable-pty, plugins) and then stops in the app build script: `tauri-build` → `tauri-winres` looks for `llvm-rc`, which is not installed (and not part of the rustup llvm-tools component). A temporary copy of the tree with **only** the Windows icon/manifest resource step skipped (local env-gated `tauri-winres` override) passed `cargo check --target x86_64-pc-windows-msvc` and `--all-targets` (tests included) with no errors or warnings. No linker/resource-embedding step was exercised; the repo was untouched and the scratch copy removed. Windows build/test still to do — the target-gated dependencies mean the Windows dependency graph is unchanged. `llvm-tools` was added to the Linux toolchain (not needed for the successful check; `llvm-rc` is absent).

---
## 2026-12-25 (Linux port) — #27 shell detection, /proc cwd, POSIX path gates, Electron config migration (accepted, committed `8381baa`)

**Picked up #27** (board Backlog → In progress; branch `feature/linux-port`; work committed as `8381baa` after user acceptance). Delegated: `rust27` (`shells.rs`, `pty/peb_cwd.rs`, `pty/session.rs`, `commands/terminal.rs`, `config.rs`) and `frontend27` (`App.jsx`, `tabNaming`, `explorerPath` + tests, Vite/Vitest platform define) with disjoint scopes; read-only adversarial reviewer, 2 rounds; lead verified, built and live-tested the release app.

**What changed:**
- `shells.rs` — platform split, Windows byte-identical (cmd/powershell/wps/wsl, `where`, OSC 7 hooks, reserved ids). Unix: defaults `[bash, zsh, fish, sh]` (Electron `DEFAULT_SHELLS_UNIX`); `$SHELL` detected and put first — reuses a default definition only when that bare executable is on PATH, otherwise uses the exact `$SHELL` path (off-PATH `$SHELL` not replaced by an unresolvable bare name); `/etc/shells` extras appended after defaults (comments, blanks, relative entries, `nologin`/`false`, non-executables and duplicate ids filtered); existence = PATH scan for regular file with an execute bit (no `which` subprocess); `get()` default = detected `$SHELL` basename if available else first available (then first existing custom); reserved custom ids = defaults + every exposed built-in; `available_with_custom` never emits duplicate ids; `with_cwd_hook` is a no-op on Unix (OSC 7 hooks are Windows-only); `resolve_executable()` for the `SHELL` env. On this box available = `bash, sh, rbash, dash`; `$SHELL=/bin/bash` → default bash.
- `pty/peb_cwd.rs` — Unix `query_process_cwd` reads `/proc/<pid>/cwd`; non-UTF-8 → `None`; trailing ` (deleted)` stripped only when the literal path does not exist (a real directory named `x (deleted)` is preserved); every Unix shell is `/proc`-eligible. Windows PEB untouched.
- `pty/session.rs` — Unix inherited cwd goes straight to `cmd.cwd` (WSL `/`-skip is Windows-only); Unix sets `SHELL` to the selected shell's resolved absolute path before `shell.env` overrides; `TERM=xterm-256color` / `COLORTERM=truecolor` unchanged; `Terminal::cwd` docs updated (Windows PEB/OSC 7, Unix `/proc` with tracker fallback).
- `commands/terminal.rs` — `spawn_cwd_is_valid` on Unix = absolute existing directory; Windows WSL logic unchanged.
- `config.rs` — Electron migration source on Unix = `$XDG_CONFIG_HOME/flexclaude-terminal/config.json` when XDG is non-empty **and absolute**, else `$HOME/.config/flexclaude-terminal/config.json` (absolute HOME only); Windows `%APPDATA%` unchanged. Pure `migrate_from_path`: copies present `layout`/`shells` only, never bounds, preserves unrelated target keys, sets `migratedFrom`; logs `config: migrated layout/shells from <path>`; first-run migration marks dirty and wakes the writer so marker/layout persist without `flush`. **Hardened `flush()`/writer** (from review): both acquire `write_lock` before claiming `dirty` (lock order `write_lock → doc`), so a completed `flush()` guarantees all pending changes are on disk and waits out an in-flight writer write; writer drains and exits on channel disconnect. Tests are hermetic (`load_with_source` injection; seeded tests pre-seed the marker; final reads wait on content predicates, not a stale seed file).
- Renderer — `App.jsx` default-layout terminal no longer hardcodes `shellId: 'cmd'` (backend default; settings.defaultShell still overrides); `tabNaming.js` `SHELL_TAB_NAMES` += bash/zsh/fish/sh; `explorerPath.js` platform-aware `isExplorerOpenablePath(cwd, platform = currentPlatform())`: win32 accepts drive/UNC only (WSL POSIX stays hidden), non-Windows accepts absolute POSIX paths only (incl. `/`), relative/other-OS shapes rejected; `currentPlatform()` = Vite define `__APP_PLATFORM__ = process.platform` (vite + vitest configs) → `process.platform` → navigator; StatusBar/TerminalComponent comments updated, disabled tooltip is now "not available in the file manager" (visible label still "Explorer"). Decision/risk: `__APP_PLATFORM__` is the build host's OS, so bundle each OS natively (CI #30 matrix); a cross-OS-built renderer would mis-gate Windows drive paths vs POSIX.

**Tests:** 22 new Rust tests (99 → **121 passed**, 0 failed; full suite ×3 by implementer/reviewer/lead, isolated settings test 20/20; no leaked processes) covering Unix defaults/order, /etc/shells filter, PATH exec-bit scan, detected-shell ordering & off-PATH path, default selection, reserved ids, dedupe, no hooks, /proc cwd (+ deleted suffix + real `x (deleted)` dir), Linux spawn cwd/SHELL env/interactive `cd` via `/proc`/HOME default, cwd gates, migration merge/path resolution/first-run persistence. Frontend 9 new tests (341 → **350 passed**): Linux tab names, platform matrix for explorer gate. `cargo check --all-targets` clean; `npm run build` success → release binary + `FlexClaude Terminal_1.0.0_amd64.deb` (8.59 MiB).

**Review (read-only, 2 rounds):** round 1 — no production Blocker/Major; Blocker(test-only): `config::tests::settings_round_trip…` failed 10/10 isolated because the writer claimed `dirty` before `write_lock` and `flush()` returned early, so `wait_for_file` read the pre-seeded marker file (latent real race: exit flush could race an in-flight writer write) → fixed by claiming dirty under `write_lock` in both paths; minors: relative `XDG_CONFIG_HOME` accepted (fixed), `/proc` cwd deleted-suffix/non-UTF-8 fidelity (fixed), off-PATH `$SHELL` default substitution (fixed); nits accepted: Vite build-host platform assumption (documented; build per OS), Linux file-manager command still stub until #29, Windows cfg-audited only. Round 2: **PASS**, no new findings.

**Live verification (release binary, X11, configs backed up/restored):**
- Launch migrated the user's Electron config: log `config: migrated layout/shells from /home/chm/.config/flexclaude-terminal/config.json`; Tauri config got `migratedFrom: "flexclaude-terminal"`, 5 terminal tabs with `shellId: "bash"`, existing bounds/settings preserved; `.bak` kept. bash spawned (no "No valid shell configuration found"); prompt rendered.
- XTEST into the focused terminal: `touch /tmp/ft27live` created the file. `cd /tmp` → child `/proc/<pid>/cwd` = `/tmp`; status bar showed folder icon + `/tmp`. Ctrl+Shift+D split → new bash child with `/proc/<pid>/cwd` = `/tmp`; typing `touch ft27split` created `/tmp/ft27split`. Closing the window (wmctrl) left no bash children; config `terminalCwds` = `{terminal-4: /tmp, terminal-1774778216461: /tmp}`. Relaunch spawned both bash processes with cwd `/tmp` and did not re-migrate (marker persisted).
- Rebuilt after the review fixes and re-verified migration, bash spawn, close cleanup on the final binary (a second XTEST Return was flaky from desktop focus; the typed line echoed in the terminal — earlier full input/split/restart test stands). After tests: config.json/.bak restored to pre-test (`cmd`, no marker), terminal-history created during tests removed, Electron config untouched, no app/test/sleep processes left.

**Known edges:** Linux folder icon now appears for POSIX cwds, but clicking "Open current path in Explorer" / reveal-in-file-manager still returns the Windows-only stub error until **#29** (menu label still says Explorer). zsh/fish absent here; `/etc/shells` extras are dash/rbash. User's powerline prompt glyphs render as missing-font boxes in xterm (pre-existing font issue). `available()` is cached per process (`OnceLock`).

**Outcome:** user retested on Mint 27/X11 2026-12-25 — "All tests passed" (terminals spawn bash/sh/dash/rbash, `cd` status bar, split/new-tab cwd inheritance, restart retention, cleanup). Committed and pushed on `feature/linux-port` as `8381baa` (not merged to `main` per the branch rule); #27 closed, board **Done**; docs (`HANDOFF.md`, `PROGRESS.md`, `AGENTS.md`) included. Before committing, two backlog items from the acceptance test were captured on the board: **#33** Bug: Linux dropdowns are white with white text (`bug`, `linux`) and **#34** Feature: allow disabling default detected shells (`enhancement`) — both Backlog. Next: #28/#29 → #30 (schedule #33 with the Linux UI work).

---
## 2026-12-25 (Linux port) — #26 Unix PTY lifecycle + SessionReaper (accepted, committed 91e0f6d)

**Picked up #26** (board Backlog → In progress; branch `feature/linux-port`; work committed on the branch as `91e0f6d` after user acceptance). Lead investigated + coordinated; implementation delegated to two subagents with disjoint write scopes (`job.rs`/`lib.rs`/`state.rs`/`Cargo.*` vs `pty/session.rs`) against a fixed Job API, plus a read-only adversarial reviewer (two rounds). Lead verified the final tree independently.

**What changed:**
- `job.rs`: Unix `Job` is now the cooperative **SessionReaper**, replacing the inert stub (`#[cfg(not(windows))]`, `Arc<Shared>`-backed registry `session id (= setsid shell pid) -> /proc starttime`). `assign(pid)` verifies the pid is its own session leader and records the starttime (field 22); `kill_session(sid)` no-ops when unregistered, checks the pid-reuse guard (`/proc/<sid>/stat` exists with a different starttime → skip the whole session), scans `/proc/[0-9]*/stat` (parses after the LAST `)` so comm with spaces/parens is safe; field 6 == sid → `libc::kill(pid, SIGKILL)`, ignoring ESRCH/EPERM, never self/init), and does a **bounded 4-pass rescan** to catch a fork between scan and kill. Entries are removed only by `kill_all()` at app exit — natural shell exit and tab close keep them so background leftovers are swept at quit; the registry mutex is never held across scans/kills. `libc = "0.2"` added under `[target.'cfg(unix)'.dependencies]` (already locked at 0.2.191; Cargo.lock diff is one root-deps line). Windows `Job` unchanged.
- `lib.rs` / `state.rs`: exit paths `WindowEvent::Destroyed` (no windows) and `RunEvent::ExitRequested` do cwd capture → `terminals.close_all()` → `Job::kill_all()` → config flush; `RunEvent::Exit` also calls `close_all()` + sweep as last chance. Startup log: `job: Unix session reaper ready (cooperative /proc SIGKILL)`; Windows log/behaviour unchanged.
- `pty/session.rs`: Unix reader no longer uses portable-pty's blocking reader. It polls a `F_DUPFD_CLOEXEC` dup of the master fd plus a `UnixStream::pair` wakeup socket; the owner writes the wake when it stops (waiter's `ChildExited` after `wait()` **and** exit_code store, `Close`, or tx disconnect). **Master EOF/EIO only stops reading the master**; the wake is the exit trigger, so `exit_code` is always stored before the coalescer's exit event (fixes a pre-existing race where ~295/300 natural exits carried `None`). With the master still open at wake (a survivor holds the slave), the reader drains buffered output for at most **75 ms / 256 KiB**, then stops; a flooding survivor can no longer block the exit event. Survivors are not killed on shell exit. `Terminal::close` on Unix kills its own session via the reaper; portable-pty's SIGHUP killer is only a fallback when registration failed / no job. OSC 7 scanner, replay/reattach, base64 contract and coalescer unchanged; Windows reader/close paths unchanged (cfg-split).
- `TERM=xterm-256color`, `COLORTERM=truecolor` set before `shell.env` overrides. **Decision:** shells are interactive non-login (`-l` not added), matching Electron Linux `args: []`; the Linux shell list/detection is #27.

**Tests (+15 over the 84 baseline; 99 total, 0 failed):**
- `job.rs` (7): stat parsing incl. spaces/parens; assign rejects unreadable/non-session-leader pids; unregistered kill no-op; assign + `kill_session` kills shell and background job and keeps the entry; natural shell exit + `kill_all` sweeps the orphan and clears the registry; other sessions untouched; recycled-pid guard (simulated starttime mismatch) skips the whole session.
- `pty/session.rs` Unix (8): background job holding the tty → exit event fires, last output precedes exit, survivor still alive, `kill_all` reaps the session; SIGSTOPped job → `close` kills it; orphan swept by `kill_all`; `setsid` daemon survives `kill_session`/`kill_all` (test kills it); TERM/COLORTERM propagated; close without a job falls back to the portable-pty killer; flooding background job does not block the exit event; natural exit reports `Some(7)` with output `EXITING_7` before exit. Natural-exit tests also assert `Some(0)`.

**Verification (this machine, Linux Mint 27, X11):** `cargo check --all-targets` clean (0 warnings); `cargo test` **99 passed** (implementers ×3, reviewer, lead ×2; targeted reruns 3–5×); no leaked `sleep`/flooder/`setsid` processes; `npm run build` → release binary + `FlexClaude Terminal_1.0.0_amd64.deb` (8.57 MiB); release binary `--hidden` smoke-test starts alive, logs the reaper-ready line and creates the tray (user config backed up/restored; no app left running). Windows **not compiled** here (no Windows target installed) — manual cfg audit: Windows `Job` and Windows reader/close paths unchanged; all new symbols Unix-gated.

**Review (read-only subagent, 2 rounds):** round 1 verdict PASS with no blockers; findings: (Major) exit_code lost via the EIO race (fixed in a follow-up — above), (Minor) fork between scan and kill (fixed with bounded rescan), `RunEvent::Exit` skipped `close_all` (fixed), flooder-test memory growth (accepted, test-only), `/proc` tests gated `cfg(not(windows))` not Linux-only (accepted; targets are Linux+Windows), stale session module header (fixed). Round 2: PASS on all three follow-ups, no new blockers/majors.

**Documented cooperative limits:** cannot kill `setsid`/daemonized programs, cannot signal another user's process (`sudo` child; EPERM ignored), no sweep on app crash/force-kill (post-v1 systemd scope #31); a tree forking through all 4 passes can leave a child for the next sweep; post-wake output beyond the 75 ms / 256 KiB budget is dropped when a survivor floods the tty (exit event still fires). No live UI test of terminals yet — panes cannot spawn until #27.

**Outcome:** accepted by the user 2026-12-25 ("nothing to test for me then" — #26 is Rust-side; app end-to-end test comes with #27). Committed and pushed on `feature/linux-port` as `91e0f6d` (not merged to `main` per the branch rule); issue #26 closed and board **#26 Done**. Next: **#27** picked up in the same session/context.

---
## 2026-12-25 (Linux port) — Mint 27 upgrade, board restructure, Alt+` focus fix

**System upgrade:** Linux Mint 27 / Ubuntu 26.04. The dist-upgrade removed all the C `-dev` packages. After the user reinstalled them (`build-essential pkg-config libwebkit2gtk-4.1-dev libxkbcommon-dev libsoup-3.0-dev libayatana-appindicator3-dev libxdo-dev libssl-dev librsvg2-dev patchelf`), `cargo check --all-targets`, `cargo test` (84 passed), `npm run build` and app startup all pass. (`soup-3.0`'s pkg-config name is `libsoup-3.0`.) The old `/tmp` appindicator workaround is gone; plain `npm run build` works now.

**Board restructure (user request):** #23 was the research item; it is now **"Linux port: full implementation"** (umbrella, labels `linux` + `enhancement`, In progress) with goal, sub-issue order, verified baseline, exit criteria and build prerequisites. The research deliverable moved to a new sub-issue **#32 "Research: Linux version of the app (single-codebase audit)"** — original research scope as body, the audit comment and the first-run Alt+` comment copied over, originals deleted from #23; #32 is linked as a sub-issue of #23 and closed (board: Done). The #23 audit comments are therefore now on #32.

**User test findings:** build/tests/startup OK; terminal panes fail with "No valid shell configuration found" — expected, that is #27. Alt+` showed the window but did not focus it; the tray Show/Hide was dead whenever the app was unfocused; Cinnamon's `<Alt>Above_Tab` was also dead while the app ran (the app's X grab owns Alt+`).

**Alt+` focus fix (qwen4 WIP, investigated and finished by a DeepSeek subagent):**
- Root cause: Mint 27's Muffin focus-stealing prevention denies tao's `set_focus` (`gtk_window_present_with_time(GDK_CURRENT_TIME)`); the window maps unfocused, gets `_NET_WM_STATE_DEMANDS_ATTENTION`, `WindowEvent::Focused` never fires, `state.focused` stays false, so later presses only retry the denied focus.
- Fix: new Linux-only `src-tauri/src/window/activate.rs` sends an EWMH `_NET_ACTIVE_WINDOW` ClientMessage to root with the **target XID in the event's window field** (not root), format 32, data `[2,0,0,0,0]` (pager source, CurrentTime), mask `0x180000`. Critical second layer: x11rb `send_event` + `flush` is fire-and-forget; closing the connection immediately lost the activation (2/8 in controlled tests) — a `GetInputFocus` round-trip after flush made it reliable (8/8). Wired into `window::quake::toggle` (visible-unfocused branch, slide show, after slide, plain fallback), the single-instance restore path and startup show (worker thread — the XID retry must not sleep on the main loop). Linux-only deps `gtk`/`gdkx11` 0.19 and `x11rb` 0.13 (all already in Cargo.lock; only three edges added to the app package).
- Verified: `cargo check --all-targets` clean, `cargo test` 84 passed, `npm run build` success (binary + deb), live on X11: hidden→show focuses (FOCUSED, no DEMANDS_ATTENTION), next press hides; visible/unfocused→focus then hides; `--toggle` toggles; normal startup focuses. No app left running; user config restored.
- Files (committed with the post-reboot layer as `be450a2`): `Cargo.toml`, `Cargo.lock`, `lib.rs`, `window/mod.rs`, `window/quake.rs`, new `window/activate.rs`. Windows paths unchanged (Linux-only deps/logic); Windows build not run here.

**Post-reboot retest (user: "hotkey only shows or focuses, never hides"; tray Show/Hide always works) — DeepSeek follow-up:**
- Reproduced from the user's real key presses via temporary focus/toggle/activation logging in the dev binary (XTest-only testing had missed it). Logs showed the window could be the X11 active window (`_NET_ACTIVE_WINDOW` = app) while `state.focused` was still false: after the EWMH activation at :44 the GTK `WindowEvent::Focused(true)` arrived at :47 (seconds late while the main loop was busy); presses in that gap took "visible but unfocused → focus" again. Also the end-of-slide second `activate()` made Muffin bounce focus (FocusOut + FocusIn) on an already-active window, and the animation thread cleared `animating` / activated / hid after its frame loop without re-checking the generation.
- Fix in `window/activate.rs` + `window/quake.rs`: (a) new `is_active(window)` reads `_NET_ACTIVE_WINDOW` from root X11 and the toggle decides hide vs focus from it on Linux (falling back to `state.focused`; non-Linux unchanged); (b) end-of-slide `activate()` only when the window is not already active; (c) generation re-check before clearing `animating` and before the post-loop activate/save/hide. Hypothesis ruled out: Cinnamon `<Alt>Above_Tab`/switch-group — with the app running the app's grab blocks the switcher (verified with screenshots and by triggering the switcher via XTest with the app stopped); focus changes in the user's session came from the user working in other windows (Strata/System Monitor/Vivaldi).
- Verified live on X11 (release binary + dev): hidden→show+focus, next press hides; visible/unfocused→focus, next press hides, including `state_focused=false` with `x_active=true` → hide; repeated cycles; `cargo test` 84 passed, `cargo check --all-targets` clean, `npm run build` succeeded (release binary + deb).
- **Accepted by the user after retest ("All works"); committed and pushed on `feature/linux-port` as `be450a2`.** #25 moved to Done and closed on the board (not merged to `main` per the branch rule); the Alt+` portion of #28 is delivered by this commit, #28 stays open for tray click / Wayland / bounds. Docs (`HANDOFF.md`, `PROGRESS.md`) committed with it.

**Environment note:** the earlier "Could not create GBM EGL display: EGL_NOT_INITIALIZED" was a **pending NVIDIA driver update**, not the app: the running kernel module was 595.112.07 while `nvidia-driver-620-open` (userspace 620.73.04) was installed; `nvidia-smi` failed with "Driver/library version mismatch". After the user's reboot the loaded module and userspace are both 620.73.04, `nvidia-smi` works, and the app starts without `WEBKIT_DISABLE_DMABUF_RENDERER`.

**Next:** #26 (Unix PTY lifecycle + SessionReaper), then #27 → (#28, #29) → #30.

---
## 2026-12-25 (Linux port) — #25 compile gate + shortcut reachability implemented (awaiting acceptance)

**Branch:** `feature/linux-port` — one branch for the whole Linux port at the user's request, so `main` stays free of Linux work (a Windows session on `main` never sees Linux next steps). The #23 audit docs were committed on this branch (`f288d1c`); `main` is unchanged at `f6545db`. At the user's request before a reboot, #25's code, docs and `tauri.linux.conf.json` were committed on the branch too; **#25 stays In review** pending the user's post-reboot test. The pre-existing `package.json` `allowScripts` change was committed separately.

**What changed (implementation by a qwen4 subagent, reviewed + verified here):**
- `job.rs`: Windows Job Object code kept byte-identical under `cfg(windows)`. Added an inert Unix `Job` stub (`create()` → Ok, `assign(pid)` no-op) until #26; the startup log says "inert Unix stub" instead of claiming KILL_ON_JOB_CLOSE.
- `pty/session.rs`: spawn's job assignment is cfg-split (Windows raw-handle path unchanged). Tests ported to bash: kill test (`bash -c "sleep 60"`), channel-swap test (`sleep 2; echo RACED`); the ConPTY reader-EOF test is Windows-gated and a Unix counterpart (`reader_ends_after_the_shell_exits_while_the_master_is_alive`) was added; the ignored `f16_live_*` cmd/WSL tests are Windows-gated.
- `lib.rs`: shortcut registration failure is **non-fatal on Linux** — WARN + `force_visible` (overrides `--hidden`); Windows keeps the fatal alert + exit(1). `--toggle` in the single-instance callback args now routes through `toggle_main_window` → `quake::toggle`; other second launches keep unminimize+show+focus. `#[allow(unused_mut)]` on `force_visible` for the Windows cfg arm.
- `pty/peb_cwd.rs`, `commands/files.rs`: pure Windows-path helpers compiled under `cfg(any(windows, test))`; the Windows backslash-path assertions moved into a `cfg(windows)` block, platform-neutral assertions kept. `shells.rs`: `CREATE_NO_WINDOW` cfg(windows).
- New `src-tauri/tauri.linux.conf.json`: `{"bundle":{"targets":["deb"]}}`; `tauri.conf.json` untouched (Windows keeps nsis).

**Verification (this machine, X11/Cinnamon, `DISPLAY=:0`):**
- `cargo check --all-targets` clean (0 warnings); `cargo test` **84 passed**; `tauri-plugin-pilot` builds on Linux.
- `npm run build` → release binary + `src-tauri/target/release/bundle/deb/FlexClaude Terminal_1.0.0_amd64.deb` (8.54 MiB).
- Live smoke: window 2560×720 renders (Monaco editors + flexlayout tabs); terminal pane shows the spawn-failure overlay "No valid shell configuration found" — expected, Linux shells are #27.
- Alt+`: with the key free, the Tauri X grab receives it and toggles (Map State IsViewable ↔ IsUnMapped, no WM-switcher interception); with another X client holding Alt+`, registration returns `HotKey already registered` and a `--hidden` launch still force-shows the window (WARN logged). Second launch `./flexclaude-terminal --toggle` toggled the window via the single-instance callback (D-Bus; args logged include argv[0]).
- Windows build **not** run here (no cross-compiler); Windows paths preserved by inspection — run `cargo build`/`cargo test` on Windows before merging.

**Build prerequisite discovered here:** Tauri CLI's Linux bundle step runs `pkg-config` for `ayatana-appindicator3-0.1` and panics "Can't detect any appindicator library" if `libayatana-appindicator3-dev` is missing. It is not installed on this box and sudo needs a password, so the build was verified by extracting the dev package's `.pc` files (plus `libayatana-indicator3-dev`, `libdbusmenu-glib-dev`, `libayatana-ido3-dev`) under `/tmp/flexterm-deps` and running `PKG_CONFIG_PATH=<root>/usr/lib/x86_64-linux-gnu/pkgconfig:<root>/usr/share/pkgconfig npm run build`. Installing `libayatana-appindicator3-dev` (apt pulls the three .pc deps) makes plain `npm run build` work. The other audit deps (`libxdo-dev`, `libssl-dev`, `librsvg2-dev`, `patchelf`) were not needed for cargo check/test/release or the deb bundle.

**#32 record (moved from #23):** first-run Alt+` behaviour — reported on #23, now in #32: Electron holding the key → registration fails, app stays reachable (WARN + force-show); key free → Tauri grab wins and toggles; no WM-switcher interception observed.

**Outcome:** #25 committed on `feature/linux-port` (not merged to `main`), In review pending the user's post-reboot test. Next is #26.

---
## 2026-12-24 (Linux port) — Linux compatibility audit (#23) handed over; sub-issues captured

Completed the **Linux single-codebase audit** for issue **#23** (Backlog → In progress at start, → **In review** on handover). Method: source reading + a critical review by a DeepSeek subagent (`deepseek-v4.1-flash`), its claims verified against code and this machine, over-reaches corrected. The audit was later moved to the research sub-issue **#32**; full findings/decisions live there (and #23 is now the implementation umbrella).

**Verdict:** the crate does **not** compile on Linux today; the hard part is the **Unix PTY lifecycle**, not the compile gate. ~10–20 focused working days for X11-first / degraded-Wayland; **#26 is the true unknown**.

**Key findings (verified; detail in #32):** ungated Windows-only `job.rs`/`state.rs`/`session.rs`/`lib.rs` block compilation; `tauri-plugin-pilot` 0.8.2 needs **Rust ≥ 1.95** (box has 1.93.1) — hard blocker; the PTY reader holds a **dup of the master**, so a background job holding the tty yields **no exit event** (dead tab + leaked reader), and portable-pty's Unix kill is **SIGHUP-to-shell only**; three **POSIX cwd gates** block every Linux path; `config.rs` migration **no-ops on Linux** (needs `%APPDATA%`) though `~/.config/flexclaude-terminal/config.json` holds real data; tray needs Tauri **`linux-ksni`**; `App.jsx` hard-codes `shellId:'cmd'`.

**Decisions (user):** X11-first, **Wayland deferred** (cheap refusal gate; full Wayland post-v1). Keep **`Alt+\``** with **non-fatal + force-show** on registration failure. Cooperative **Unix `SessionReaper`** (session-group SIGKILL, pid-reuse guards, wakeup-pipe reader exit, app-exit sweep); **no systemd wrapper in v1**. cwd = **`/proc/<pid>/cwd`**. **deb primary** packaging; Ubuntu 24.04 CI; **rebrand #16 before packaging**. TERM `xterm-256color`.

**Board work:** created `linux` label (my call, reversible, flagged). Created sub-issues **#25–#30** (compile gate+reachability M · PTY/reaper M · shells//proc-cwd/migration M · X11 UX+tray+Wayland M · clipboard+files S · packaging+CI M) + post-v1 follow-up **#31** (systemd scope, M, unscheduled); all **Backlog + sized**; **#25–#30 linked as sub-issues of #23**. Order #25→#26→#27→(#28,#29)→#30 (#30 also needs #16).

**Outcome:** #23 handed over (In review). Docs updated; **nothing committed** (commit-after-acceptance). Pre-existing uncommitted `package.json` `allowScripts` change left as-is. **Development to run from dedicated clear sessions starting with #25** — not started here.

---
## 2026-12-24 (board + docs) — GitHub Projects board migration; docs de-bloated

Migrated the whole backlog to a **GitHub Projects board** ("FlexTerminal
project", project #3, private) at
https://github.com/users/chm-dev/projects/3, backed by issues in
`chm-dev/FlexClaude2_Tauri`. Created 15 issues (#1–#15): Bug 13 + Features
1–14, all added to the board, sized (XS/S/M/L = complexity), Status=Backlog
except **#6** (Feature 5, Monaco hotkeys) = **Blocked** on a user decision.
Labels: `bug` on #1; `enhancement` on all features; `research` on #2 (F1) and
#7 (F6). Board fields: **Status** (Backlog/Ready/In progress/Blocked/In review/
Done) drives the workflow; **Size** = complexity grade; Priority/Estimate/dates
unused.

Workflow folded into `AGENTS.md` § "Board workflow": no PRs (direct merges to
`main` after user tests); execution mode by Size (XS→main, S→shared
`batch/<slug>` branch handed over in bulk, M→dedicated branch one at a time,
L→dedicated branch iterative and **can be rejected before merge**); lifecycle
Backlog→In progress→In review→Done with Blocked for gates; commit only after
user acceptance. Issues automation (auto-add) skipped per user.

Docs de-bloated for lean initial ingestion: `BACKLOG.md` reduced to a pointer
to the board; `HANDOFF.md` slimmed to a minimal health snapshot (task state
lives on the board); `AGENTS.md` gained the Board workflow + Deferred & parked
sections and an updated Documents table (added `OPTIMIZATIONS.md`); the known
rough edges moved out of always-ingested docs into this file; `PROGRESS.md`
condensed from ~4,978 lines to a lean searchable reference. Nothing committed
yet — awaiting user acceptance.

---
## 2026-12-24 (backlog addendum 3) — Features 13–14: top-bar auto-hide + keyboard navigation
Docs only. Captured #13 top-bar auto-hide (default 4 s, configurable) and #14 top-bar keyboard navigation (Tab/arrows/Enter).

---
## 2026-12-24 (backlog addendum 2) — Feature 12: bookmarks/favorites captured
Docs only. Captured #12: bookmark terminal paths + editor files via a shared Bookmarks/Favorites component (star add, view/edit, `1:`–`0:` quick slots, Recents).

---
## 2026-12-24 (backlog addendum) — Bug 13 + features 8–11 captured
Docs only. Captured bug 13 (resizing the layout loses focus) + features #8–#11.

---
## 2026-12-24 (merge) — `fix/backlog-bugs` fast-forwarded into `main`
`fix/backlog-bugs` fast-forwarded into `main` (to `9473b89`) and pushed.

---
## 2026-12-24 (acceptance) — Bugs 11 & 12 accepted and committed
Bugs 11 & 12 accepted and committed (`30316b1`, `796054f`); 341 tests pass.

---
## 2026-12-24 (docs) — Docs cleanup + new feature backlog (surface research only)
AGENTS.md trimmed 168→116 lines; DEBUGGING.md created; feature backlog #3–#7 captured.

---
## 2026-12-24 (follow-up) — Bugs 11 & 12: undo-after-launch clears editor; status-bar dirty dot sticks
Fixed undo-after-launch clearing the editor (Monaco 4.7.0 undo bug, editorLoading.js) and the status-bar dirty dot sticking.

---
## 2026-12-24 — Backlog bugs 6–10: focus on maximize, split guard, file-backed editor language
Fixed backlog bugs 6–10: focus-on-maximize, split guard, file-backed editor language.

---
## 2026-12-23 — Terminal scrollbar: variable-driven inset, focus-outline clearance, focused-only
Terminal scrollbar made variable-driven inset with focus-outline clearance, focused-only; bug 2 accepted.

---
## 2026-12-23 — Bug 2 terminal padding rework: unpadded xterm host
Bug 2 (terminal padding) reworked — FitAddon root cause, unpadded xterm host.

---
## 2026-12-23 — User re-test: bug 2 (terminal padding) still broken; bugs 1/3/4/5 accepted
User re-tested: bug 2 (terminal padding) still broken; bugs 1/3/4/5 accepted.

---
## 2026-12-23 — Backlog bug verification (bugs 1–5 vs current code)
Verified backlog bugs 1–5 against current code; 255 tests pass.

---
## 2026-12-23 — Bugs/features backlog created (`BACKLOG.md`)
Created `BACKLOG.md` to hold the bugs/features backlog.

---
## 2026-12-23 — Open-in-Explorer live re-check + porting plan archived
Live re-check of open-in-Explorer; porting plan archived.

---
## 2026-12-23 — Terminal cwd retained across app restarts (F24)
Terminal cwd retained across app restarts (F24); cargo 85 / npm 243 tests.

---
## 2026-12-23 — Status bar: editor file path, folder icon, dirty dot
Status bar shows editor file path, folder icon, and dirty dot.

---
## 2026-12-23 — Status-bar pwd displays Windows paths with backslashes
Status-bar pwd displays Windows paths with backslashes (display-only, platform-neutral).

---
## 2026-12-22 (23:56) — Open-in-Explorer opened Documents: forward-slash paths
Open-in-Explorer opened Documents for forward-slash paths — Explorer's parser ignores quoted forward-slash params. Fixed by normalising `/`→`\`.

---
## 2026-12-22 — Open current path in Explorer (terminal context menu + status bar)
Added "Open current path in Explorer" (terminal context menu + status-bar folder icon).

---
## 2026-12-22 — PEB cwd fallback for cmd and bash.exe (Clink-proof)
PEB cwd fallback for cmd and bash.exe (Clink-proof).

---
## 2026-12-22 — F17 first slice: one-line status bar with focused terminal's pwd
F17 first slice — one-line status bar with the focused terminal's pwd.

---
## 2026-12-22 — cmd status-bar blank: confirmed Clink under ConPTY (not the bar)
cmd status-bar blank confirmed as Clink under ConPTY (not the bar).

---
## 2026-12-22 — git-bash pwd tracing: none today; PEB poll is the viable route
git-bash pwd tracing — none today; PEB poll is the viable route.

---
## 2026-12-22 — Old pwd-tracing implementation found and assessed (no code change)
Assessed the old manyterm pwd-tracing (pid-cwd/PEB); not viable as a replacement, viable as a cmd-only fallback. No code change.

---
## 2026-12-22 — Floating top-bar buttons aligned on one height
Floating top-bar buttons aligned on one height.

---
## 2026-12-20 — In-memory editors no longer show the dirty dot after a restart
In-memory editors no longer show the dirty dot after a restart; 230 tests.

---
## 2026-12-20 — Floating rounded center top bar (branch `feat/floating-topbar`)
Floating rounded center top bar (branch `feat/floating-topbar`); 227 tests.

---
## 2026-12-19 — Optimization audit recorded (proposal only, nothing implemented)
Optimization audit recorded (proposal only); 6 ranked candidates in OPTIMIZATIONS.md.

---
## 2026-12-19 — Optimizations #1–#5 implemented (proposal in `OPTIMIZATIONS.md`)
Implemented optimizations #1–#5 (per-id terminal-data dispatch, OSC 7 fast path, spreadsheet dedupe cache, coalescer ownership).

---
## 2026-12-18 — Quit added to the command palette
Quit added to the command palette.

---
## 2026-12-18 — Launch focus no longer lost when the only component is an editor
Launch focus no longer lost when the only component is an editor (rAF poll, 5 s budget).

---
## 2026-12-18 — Closing the last tab of a tabset no longer loses focus
Closing the last tab of a tabset no longer loses focus (fallback to nearest surviving sibling tabset).

---
## 2026-12-18 — Removed leftover diagnostics from the right-click-exit investigation
Removed leftover diagnostics from the right-click-exit investigation.

---
## 2026-12-18 — Positional native file drop: drop zones + splits via FlexLayout's drag engine
Positional native file drop — drop zones + splits via FlexLayout's drag engine.

---
## 2026-12-18 — Native Tauri drag-and-drop: dropped files get a real path ("Open File location")
Native Tauri drag-and-drop — dropped files get a real path ("Open File location"); removed the HTML5 file-drop path.

---
## 2026-12-18 — File-drop editor: dirty ●, close-confirm and Save now work for dropped files
File-drop editor: dirty ●, close-confirm and Save now work for dropped files (seed baseline post-mount, open dirty gate).

---
## 2026-12-18 — File-drop editor: sidestep the empty `text/uri-list` — read the file's bytes from the FileList
File-drop editor: sidestep the empty `text/uri-list` — read the file's bytes from the FileList; 206 tests.

---
## 2026-12-18 — File-drop editor: dragging a text file from Explorer opens it in an editor tab
Dragging a text file from Explorer opens it in an editor tab.

---
## 2026-12-18 — Top-bar focus restore: closing the bar returns focus to the component in use
Top-bar focus restore — closing the bar returns focus to the component in use (focusin tracking, isReady-flip fix).

---
## 2026-12-17 — Editor right-click context menu gains the fab-menu options
Editor right-click context menu gains the fab-menu options.

---
## 2026-12-17 — Editor tabs show an unsaved-changes star + prompt before closing
Editor tabs show an unsaved-changes star (blue ●) + prompt before closing; file-backed only.

---
## 2026-12-17 — App launch now focuses the first visible component
App launch now focuses the first visible component.

---
## 2026-12-17 — Clicking a tab now focuses the component inside it
Clicking a tab now focuses the component inside it.

---
## 2026-12-17 — Closing a tab now focuses the tab revealed in its place
Closing a tab now focuses the tab revealed in its place (closeFocus.js, capture before delete); 122 tests.

---
## 2026-12-17 — Ctrl+Tab now focuses the component on the target tab
Ctrl+Tab now focuses the component on the target tab.

---
## 2026-12-17 — Bug fixes: new-tab targeting after keyboard focus (A) + top-bar close after chord (B)
Bug fixes — new-tab targeting after keyboard focus (A: sync active tabset with focus) + top-bar close after chord (B).

---
## 2026-12-17 — F20: chord-style shortcuts while the top bar is focused
F20 — chord-style shortcuts while the top bar is focused.

---
## 2026-12-17 — F23: tab navigation within the focused layout part (tabset)
F23 — tab navigation within the focused layout part (tabset).

---
## 2026-12-17 — F16: pwd (cwd) tracing across all known shells
F16 — pwd (cwd) tracing across all known shells (OSC 7 hooks + PEB fallback).

---
## 2026-12-17 — F14: modified-file protection in the editor (external-change detection)
F14 — modified-file protection in the editor (external-change detection via mtime polling).

---
## 2026-12-17 — Batch 2, part 2: F15 (Open File location) + F18 feasibility
Batch 2 part 2 — F15 (Open File location) + F18 feasibility; cargo 70.

---
## 2026-12-17 — Batch 2, part 1: F13 + F19 + F21 + F22 (renderer only)
Batch 2 part 1 — F13 (rename disabled for file-backed) + F19 (SPLIT button removed) + F21 (focus once initialized) + F22 (layout-derived numbering).

---
## 2026-12-17 — feature backlog for next dev sessions (docs only)
Feature backlog for next dev sessions (docs only).

---
## 2026-12-14 — terminal 3px inset + flexlayout panel-bg fix
Terminal 3px inset + flexlayout panel-bg fix.

---
## 2026-12-14 — theme: unified panel chrome (`--panel-bg`), top bar bg
Theme — unified panel chrome (`--panel-bg`), top bar bg.

---
## 2026-12-14 — terminal wrapper padding zeroed
Terminal wrapper padding zeroed.

---
## 2026-12-14 — top bar: minimize/maximize buttons removed, cog 2x
Top bar — minimize/maximize buttons removed, cog 2x.

---
## 2026-12-14 — quake-height shortcut default direction inverted
Quake-height shortcut default direction inverted.

---
## 2026-12-14 — Shortcut cleanup + quake-height resize + unified tab naming
Shortcut cleanup + quake-height resize + unified tab naming.

---
## 2026-12-14 — Editor Save/Open fix (`4815283`) + split shell inheritance (`ba9f29e`)
Editor Save/Open fix (`4815283`) + split shell inheritance (`ba9f29e`).

---
## 2026-12-14 — `npm run build` failure: corrupt 0-byte release artifact (no code change)
`npm run build` failure — corrupt 0-byte release artifact (time .rmeta); fixed with `cargo clean -p time --profile release`. No code change.

---
## 2026-12-14 — Batch 2 complete: F1, F3–F12, user features, deps, P2/P4–P10
Batch 2 complete — F1, F3–F12, user features, deps, P2/P4–P10. Roadmap finished; one commit each.

---
## 2026-12-14 — Batch 1 implemented: F2, P1, P3, F6 (one commit each)
Batch 1 implemented — F2, P1, P3, F6 (one commit each).

---
## 2026-12-14 — Post-M6 roadmap agreed; branch created; HANDOFF rewritten
Post-M6 roadmap agreed; branch created; HANDOFF rewritten.

---
## 2026-12-14 — Spreadsheet canvas: black → mid-gray background
Spreadsheet canvas — black → mid-gray background.

---
## 2026-12-13 — M6 cutover: Electron-era leftovers deleted (staged, uncommitted)
M6 cutover — Electron-era leftovers deleted (staged, uncommitted).

---
## 2026-12-13 — Settings bugfixes: font-size input sync + default-shell drag path (uncommitted)
Settings bugfixes — font-size input sync (FontSizeInput) + default-shell drag path; live-verified.

---
Release builds rendered editor tabs as "Error rendering component" with
`SyntaxError: Unexpected token '<'`: an interrupted build left a 0-byte entry
in tauri-codegen's content-hashed brotli asset cache, which its exists-guard
never rewrites — so the chunk failed to decompress and Tauri served the
index.html fallback for a .js URL. `src-tauri/build.rs` now self-heals by
deleting 0-byte cache entries before codegen; release build rebuilt and
verified (editors + terminal live, `cargo test` 34/34).

---
## 2026-12-13 — After-M6 backlog implemented: quake slide, settings, shortcut rebinding (uncommitted)
After-M6 backlog implemented — quake slide, settings, shortcut rebinding; cargo 34/34; design decisions recorded as D23 (settings) and D24.

---
## 2026-12-13 — Parity dropped (D22): five improvements, all live-verified (uncommitted)
Parity dropped (D22) — five improvements, all live-verified.

---
## 2026-12-13 — M3: Quake hardening and lifecycle — complete (uncommitted)
M3 — Quake hardening and lifecycle complete. Durable decision: shortcut
registration failure is now **fatal** (alert + exit 1 before the window is
built), superseding plan §2.4 / M3.5; `--hidden` start.

---
## 2026-12-12 — Scrollback: v3 plain-text restore, 800-line cap, finalized
Scrollback — v3 plain-text restore, 800-line cap, finalized.

---
## 2026-12-12 — Scrollback: restore ordering + dead-space elimination
Scrollback — restore ordering + dead-space elimination.

---
## 2026-12-12 — Scrollback: wipe fixes, colored storage (v2), literal-SGR fossil bug
Scrollback — wipe fixes, colored storage (v2), literal-SGR fossil bug (root cause: `0m` terminated the CSI).

---
## 2026-12-12 — Terminal scrollback persistence across restarts
Terminal scrollback persistence across restarts (localStorage, alive terminals only).

---
## 2026-12-12 — M2: IPC completeness (accepted)
M2 — IPC completeness (accepted); cargo 8/8.

---
## 2026-12-12 — M1 acceptance evidence
M1 acceptance evidence.

---
## 2026-12-12 — Window made immovable & unresizable
Window made immovable & unresizable — removed drag regions, Win+Up blocked via subclass.

---
## 2026-12-12 — Terminal search (Monaco-style find widget)
Terminal search — Monaco-style find widget (Ctrl+F, @xterm/addon-search 0.15.0).

---
## 2026-12-12 — Self-contained builds verified
Self-contained builds verified (~12.5 MB exe + NSIS installer); custom-protocol feature.

---
## 2026-12-10 (evening) — Performance: the PTY data path
Performance — PTY data path fixed: coalescer flushes immediately (no idle
gate), base64 `Channel<String>` transport decoded with `Uint8Array.fromBase64`.

---
## 2026-12-10 — tauri-pilot wired up
tauri-pilot wired up (debug-only named pipe; CLI drives the app: snapshot, click, fill, drag, eval, ipc, logs, assert, mcp).

---
## 2026-12-10 — Before you test: one hotkey conflict
Before you test — one hotkey conflict: the Electron app owns Alt+`.

---
## Findings worth keeping
- **Vite must not watch `src-tauri/target`.** Add it to
  `server.fs.allow`/`watch.ignored`. Otherwise every Rust build's artifact
  writes trigger a Vite rescan of the whole target tree; a release build makes
  Vite's watcher die on `EBUSY`/`ENOSPC` and the dev server stops serving HMR
  (page keeps the stale bundle). Symptom: edits "don't take effect" until you
  restart `npm run dev`.
- **`data-tauri-drag-region` needs no Rust code.** Tauri's core webview
  injection handles it; the only Rust side is the
  `core:window:allow-start-dragging` capability permission.
  `-webkit-app-region: drag` is unreliable on Windows WebView2 — use the data
  attribute.
- **Dropping the master is what gives the reader its EOF.** ConPTY does not
  signal shell exit on its own. Sequence that works: waiter thread `wait()` →
  drop master → drain reader to EOF → send exit. Last output can arrive after
  `wait()` returns.
- **Tauri does not end the process when the last window is destroyed on
  Windows.** The runloop keeps going; a window close leaves the app running.
  Call `app.process_exit()` (or `std::process::exit`) when the last window
  closes.
- **A hard `Stop-Process` on the app leaves no orphans.** Unlike a graceful
  close, killing the process tree directly cleans up child conhost/ConPTY
  processes.
- **The dev server only survives a crashed rebuild if Vite ignores
  `src-tauri/target`.** Same root cause as the first bullet.
- **`custom-protocol` is not a default feature of tauri 2.13.** Without it,
  `tauri-macros` treats every build as dev, embeds no frontend, and navigates
  to `build.devUrl` → blank window when Vite is not running. Build shippable
  binaries with `npm run build` or `cargo build --release --features
  tauri/custom-protocol` (the feature lives on the `tauri` package; bare
  `--features custom-protocol` fails). Never hardcode it in Cargo.toml.
- **Command argument names are camelCase on the JS side by default.** Tauri
  converts Rust `snake_case` command args to camelCase in the JS invoke.
- **`app.windows` in `tauri.conf.json` is `#[serde(default)]`.** An empty or
  missing `app.windows` array is valid; windows can be created at runtime.

---
## Decisions taken since the plan was written
1. **The port is complete; the app has moved beyond the Electron source.** New
   features are designed here, not ported. (Plan §0/§1.)
2. **Alt+Shift+` (reset bounds) is dropped from scope entirely.**
3. **Opaque window, no acrylic or Mica** — carried from before, so
   `transparent:false`, `shadow:false`, `backgroundColor:#1a181a`. If the
   missing drop shadow bothers you, `.shadow(false)` in `lib.rs` is the one
   line to delete.
4. **Terminal scrollback persists across restarts via localStorage**, for
   *alive* terminals only — the entry is removed when the tab is closed.
   Renderer-only, no Rust changes. *(Superseded 2026-12-12: the
   `--- previous session ---` marker was removed at the user's request and the
   v2 colored-run storage retired — v3 is plain text capped at 800 lines; see
   the top entry.)*
5. **Alt+Space → system menu is left working** (see "Window made immovable"
   above for the full rationale).

Two implementation decisions I took, both recorded in the plan:

* `create_terminal` is **synchronous**, not `#[tauri::command(async)]` as
  plan §2.3 suggested. Electron resolves `create-terminal` only after the spawn
  succeeds, and the renderer awaits it before writing to the terminal; making
  it async would race the first write.
* The PTY reader thread owns the **exit sequence** (waiter → drop master →
  drain → exit), per the portable-pty pitfall, not the command handler.

---
## Git history notes
* Before M2, everything was committed and the tree was clean; `NEXT_SESSION_PROMPT.md`
  was the only untracked file.
* The port lives on `main`; feature work used `batch/<slug>` and `fix/<slug>`
  branches merged back after user acceptance.
* Commits are the user's (AGENTS.md).

---
## Known rough edges (caveats, as of 2026-12-24)

Expected behavior that can look like bugs — mostly historical; verify against
current code before treating any of these as a defect.

- **F24 (cwd retention):** `taskkill /F` never runs exit handlers, so that
  session's cwds aren't captured; only each tabset's selected tab is mounted, so
  unselected tabs restore in home until selected once.
- **F16 (pwd tracing):** pwsh/wps/WSL via OSC 7; cmd and `bash.exe` custom
  shells via the PEB fallback; non-bash custom shells report no cwd.
- **File-backed editor:** language resolved at tab mount (changing language
  never touches the buffer); restored tabs show "Loading <file>…" during the
  initial disk read.
- **Status bar:** follows the active tabset's selected component (not DOM focus
  in modals/top bar); dirty dot is editor-only.
- **File drop:** multi-file drop opens only the first path; positional drop
  leans on FlexLayout internals (`DragDrop.instance._onDragCancel()`).
- **tauri-pilot:** `ipc save_settings`/`save_shells` don't update the running
  app's React state — backend changes need a restart.
- **Top bar / window:** top bar hidden by default (Ctrl+T), floats over the tab
  row; window immovable by design; a restored terminal's viewport is blank by
  design.
- **User config:** defaultShell powershell, font 14, openCommandPalette f1.
- **Dev loop:** launch only via `npm run dev`; killing the app exits `tauri dev`
  (expected); debounced saves lose ≤ ~250 ms on abrupt kill (accepted).
