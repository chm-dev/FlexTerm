# CR #59 §2.1 — cold-start CLI drain dropped both file requests (release)

Result: **FAIL**. From an external terminal, a cold launch of the release
binary with two existing files opened neither file. The app stayed alive
and showed only the default Terminal + welcome Editor tabs.

## Repro

```bash
pgrep -a flexterm            # empty
printf 'CR59-2.1 FILE A ...\n' > /tmp/cr59-2.1-a.txt
printf 'CR59-2.1 FILE B ...\n' > /tmp/cr59-2.1-b.txt
XDG_CONFIG_HOME=/tmp/cr59-2-1/config \
  src-tauri/target/release/flexterm /tmp/cr59-2.1-a.txt /tmp/cr59-2.1-b.txt
# (background, stdout/stderr -> /tmp/cr59-2-1.log), wait >= 14 s
```

Branch `fix/cr-59-remediation`, binary `src-tauri/target/release/flexterm`
(26,123,976 bytes, 2026-12-29 13:03). Isolated `XDG_CONFIG_HOME`; live
`~/.config/com.flexterm.app` untouched.

## Evidence

- Process survived the whole run (PID 159478, `pgrep -a flexterm` showed
  the launch command line); no crash, no FlexLayout throw observable
  (release build: no pilot/devtools, so console errors could not be
  inspected — evidence is screenshot + persisted config + logs).
- Screenshot at ~6 s and again at ~14 s (`/tmp/cr59-2-1-shot.png`,
  `/tmp/cr59-2-1-shot2.png`; crops `/tmp/cr59-2-1-crop{,2}.png` —
  byte-identical hashes, i.e. zero UI change between shots): exactly
  two tabs — `Terminal` (idle shell prompt) and one `Editor` showing
  the built-in welcome text ("FlexTerm is a flexible terminal
  workspace…"). No `cr59-2.1-a.txt` / `cr59-2.1-b.txt` tab, no second
  editor tabset. So the second request was not merely aborted — the
  first was never opened either.
- Persisted state after a graceful `xdotool windowclose` attempt
  (window stayed up) and after SIGTERM to the test PID: exit clean,
  `pgrep -a flexterm` empty. Isolated
  `/tmp/cr59-2-1/config/com.flexterm.app/config.json` contained only
  `bounds` — no `layout`, no `filePath` for either test file.
  `/tmp/cr59-2-1.log` (stdout/stderr) only had two early
  `app.log unwritable (...: No such file or directory)` lines.
  `app.log` had only three lines (`config: loaded from defaults`,
  `config: loaded from …`, `tray: created (linux-ksni)`) — notably no
  `startup: hidden=…, args=[…]` line from `lib.rs` setup, suggesting
  early logging raced config-dir creation and/or the startup log
  path never flushed (secondary observation, not proven).

## Suspected root cause (unproven — needs a debug/pilot repro)

Static reading did not show an obvious drop: `lib.rs` setup queues
`parse_cli_args(argv)` into the process-global pending queue
(`cli.rs::queue_open_requests`); the renderer drains on mount, on the
`flexterm-open-requests` event, and on first `settingsReady && model`
(`App.jsx` ~L1254–1315), and the readiness gate returns *before*
calling `takePendingOpens`, so an early drain should not consume the
queue. Hypotheses, in order:

1. `openFilePathInEditor` throws/rejects for both files and the
   per-request `catch` only `console.warn`s ("CLI: open request
   failed, continuing:") — invisible in a release build. This would
   also explain "no error in log".
2. The readiness re-drain effect never fires because
   `settingsReady`/`model` transition is missed (e.g. `cliReadyRef`
   reset loop), leaving the mount/event drains gated out.
3. `parse_cli_args` returned no requests for this argv (e.g. argv[0]/
   cwd handling) — but then the `startup:` log line should show the
   argv; that line is missing from `app.log`, so this cannot be ruled
   in or out from release evidence.

A debug-build repro with `tauri-pilot logs --level error` / `eval`
on the drain state would discriminate 1 vs 2 vs 3. Not attempted here:
§2.1 was specified for the release binary; prior subagents already
reported cold-start drain quirks under `npm run dev` (files not
opening, duplicate tab sets), so a debug variant is the natural
follow-up, not a fix.
