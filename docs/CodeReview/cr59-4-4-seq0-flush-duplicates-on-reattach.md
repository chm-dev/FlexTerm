# CR #59 §4.4 — Scrollback duplicates on reattach after an idle flush writes `seq: 0`

- **Verdict:** FAIL (§4.4: "no duplicated or skipped chunk at the watermark boundary")
- **Date:** 2026-12-29
- **Branch:** `fix/cr-59-remediation`
- **Tested by:** test-4-4 subagent, debug build (`npm run dev`), isolated
  `XDG_CONFIG_HOME=/tmp/cr59-4-4/config` (live config untouched).
  App PID 188806, pilot 0.8.2, URL `http://localhost:5173/`.
- **History storage found:** backend file
  `$XDG_CONFIG_HOME/com.flexterm.app/terminal-history/terminal-1.json`
  (`src-tauri/src/history.rs`, `commands/history.rs`), envelope
  `{t, v: 3, s: <seq>, lines: [...]}`. No `localStorage` `scrollback:*`
  keys were present at any point (legacy migration path not exercised).
- **Reload path used:** `tauri-pilot navigate http://localhost:5173/`
  (page reload; renderer remounts, `TerminalComponent` re-loads history
  and calls `create_terminal` with `sinceMs`/`sinceSeq`).

## What passed

1. Produced `seq 1 200 | sed 's/^/CR59-4.4-LINE-/ '` via
   `ipc write_terminal`. After the 5 s flush, the history file held
   215 lines, `s=25`, CR59 lines **1–200, 200 unique, no missing,
   no duplicates**.
2. Shift+PageUp in the live terminal reached `CR59-4.4-LINE-1` in the
   `.xterm-rows` DOM (scrollback present pre-reload).
3. First reload (watermark `s=25`): log `Scrollback restored for
   terminal: terminal-1 lines= 215`. A PageDown sweep of the restored
   buffer covered 1–25 / 25–58 / 58–91 / 91–124 / 124–157 / 157–190 /
   190–200 — contiguous, each viewport internally sequential with
   count = range length, single-line overlaps at page boundaries.
   Post-reload flush: still 200 unique, no duplicates. **The flushed
   watermark case passes.**

## Repro (the failure)

1. Produce 200 lines, wait for a flush (`s=25`, 200 unique). Reload.
   Verify 1–200 restored (passes, above).
2. Produce `seq 201 220 …` and `seq 221 230 …`, reloading after each
   batch. The 221–230 reload flushed the file at `s=39`, 260 lines,
   1–230 unique. So far so good.
3. **Idle reload:** reload again with **no new terminal output**.
   The new mount restores 260 lines, but its first 5 s flush writes
   the file with **`s=0`**, still 260 lines, 1–230 unique
   (observed at 14:34:53 local; `seq` went 39 → 0 with no intervening
   output).
4. Reload once more (watermark now `s=0`). Restore log again says
   `lines= 260`, but the backend then replays the whole retained
   replay buffer on top of the restored scrollback.
5. The next flush persists **518 lines, `s=76`, CR59 count 460,
   unique 230 — every line 1–230 duplicated exactly twice** (first
   copy lines 1–260, second copy starting at the `CR59-4.4-PROBE`
   preamble again). A PageDown sweep of the live `.xterm-rows` DOM
   confirms it in the buffer itself: steps 0–7 cover 1–230, step 8
   restarts at `CR59-4.4-LINE-1` with the `seq 1 200` command visible
   again, through a second 1–230 run.

The duplication compounds: the duplicated buffer is what gets
persisted, so a third reload restores 518 lines.

## Suspected root cause

The ack watermark is never seeded from the loaded history.

- `src/components/TerminalComponent.jsx:177` — `lastAckedSeqRef =
  useRef(0)`, and it is only ever updated in `ackData` (line 745)
  when a PTY slice is parsed after mount.
- `attemptSpawn` (lines 855–865) does pass `history.seq` to
  `create_terminal` as `sinceSeq`, but never stores it into
  `lastAckedSeqRef`.
- `flushScrollback` (lines 912–918) persists with
  `lastAckedSeqRef.current`. `scrollbackDirty` starts `true`, so the
  first `SCROLLBACK_FLUSH_INTERVAL_MS` (5 s) tick flushes the
  just-restored buffer. On an idle reattach there is no new PTY
  output, hence **no acks at all**, so that flush writes `s=0`
  alongside the full restored history.

Backend side, the watermark is trusted exactly:

- `src-tauri/src/pty/session.rs:541-566` `reattach` replays
  `newer_than_seq(since_seq)` — with `since_seq = 0` that is every
  chunk still in the 256 KiB `ReplayBuf`. Here the whole session
  (~230 lines, ~5 KiB) was still retained, so all of it was replayed
  on top of the restored copy. The design invariant ("chunks at or
  below the ack watermark are already in the restored scrollback")
  only holds if a capture's `s` is at least the seq of the last slice
  included in the capture — a capture made from restored content
  with `s=0` breaks it.

The same `s=0` write can also occur on any flush that runs before
the first post-mount ack (e.g. a fast `pagehide`), not only the
5 s tick.

## Fix direction (not applied — test only)

Seed the watermark from the loaded history, e.g. in the
`historyPromise.then` used by `attemptSpawn` /
`writeRestoreOnce`: `lastAckedSeqRef.current = Math.max(
lastAckedSeqRef.current, history?.seq ?? 0)`. Guarding
`persistScrollback` against writing a seq lower than the last
persisted/loaded one would be a second line of defence. Also
worth considering: only flush when something new was parsed, or
carry the loaded seq through `restorePlainLines`.

## Evidence artefacts

- Screenshots: `/tmp/cr59-4-4/pre-scrollback.png`,
  `/tmp/cr59-4-4/post-reload-scrollback.png` (top of restored
  scrollback, line 1 visible).
- Dev log: `/tmp/cr59-4-4-dev.log`; history snapshots captured via
  `ipc load_terminal_history` to `/tmp/cr59-4-4/*.json` during the run.
