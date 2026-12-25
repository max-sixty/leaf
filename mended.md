# Mended: a delivery picked up twice, and what else went unsaid

Branch `claude/bun-mend3-delivery-qxvewi`, from `abf9eed311`.

## Faults

1. **A second pickup said nothing** (`7ac7d93a3`, `10244efbf`). `receive` never called
   `earlierPickup`. Now `leaf delivery read` and `ack` note `delivery-repeated`. Tests,
   each seen failing: Codex in `codex-adapter.test.ts`, Claude Code in
   `agents-cli.test.ts`. Both comparison cases now give the line through the hook.
2. **`leaf page export --runtime` didn't say the file needs the network** where a
   package's module imports from another server (`0a78aa0a3`). Nothing raised the note.
   Test: `page-export.test.ts`.
3. **`??` kept an empty string** (`d6571b416`), each with a test that failed first:
   - a nameless choice in a message gave `waiting` and `discussed` no words;
   - a repair fork's empty answer left the agent's line unfinished;
   - an Antigravity failure with an empty `error` gave no reason.

## Other `??` whose counterpart was `or`

- `forks.ts` and `summary-fork.ts`, `failed ?? "no answer"`: an empty `failed` leaves the
  reason blank, in the page's diagnostics only. Left.
- `sessions.ts`, `transcriptPath ?? …`: an empty path would hide the recorded one, but no
  caller passes a path. Left.
- Environment variables: `readEnv` already reads an empty one as unset. Same.
- `--limit`: 0 is refused before the `??`. Same.
- The rest have a record, an id or a sequence on the left, which is never empty. Same.

## Exported in `server/`, never called outside its tests

Nobody meets any of these; all are left.

- `SandboxBridge.readAddress`: the bridge's client reads the address record itself.
- `sessionPhase`: its callers use `isSessionLive`, `isTurnOpen` and `isTurnClosed`.
- `messageMarkup`: only a fixture test renders with it.
- `otherPages` on the page source: its readers ask `Presence`.
- `passages` on the page reading: its readers call `pagePassages`.
- `spec` on `Harnesses`: its readers use `specFor`.
- `app` on the page server: only a test reads it.

Two notes also have no counterpart: `delivery-acknowledged`, which `"ack":"confirmed"`
says, and `watch-limit`, where a refused file watch falls back to a poll each second.

## Checks

- `check:server`, `pre-commit run -a` and `knip` pass.
- `test:server`, in two shards: 608 passed, 9 failed. Eight fail on `abf9eed311` too. The
  ninth, a page-store timeout in `worker/server/storage.test.ts`, passed twice alone, on
  each commit.
- Seven files of `tests/process`: 219 passed, 4 skipped.
