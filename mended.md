# Mended: what the turn-end check and deliveries tell an agent

Branch `claude/bun-mend3-told-umcg7c`, from `abf9eed311`. Code head: `2991e561e`. Every test
below failed before its mend. All are in `agents-cli.test.ts`, except `faf95f84b`'s, in
`delivery.test.ts`.

| Commit      | Cause                                                        |
| ----------- | ------------------------------------------------------------ |
| `8e692ba3f` | `applyAnswer` dropped what `openThread` found                |
| `bef7610ba` | `repaired` never named the starting revision's file          |
| `67c66781a` | the "asked again" line left out the question's new id        |
| `d4cbdc7a1` | `repaired` swallowed errors, so the agent heard nothing      |
| `080dde46e` | `pageFacts` printed the resolving event, not its author      |
| `faf95f84b` | delivery had its own looser reading of a round; one copy now |
| `a76f03614` | started items came from answers owed, not starts in force    |
| `2991e561e` | messages skipped the package hint                            |

**Elsewhere:** `openThread`'s other caller keeps its findings. A typed scan of `server/` for
objects printed as text found only the closer.

**Ran:** `check:server`, pre-commit and knip pass, as do 8 process tests of the Claude Code
module. `test:server`: 612 pass, 8 fail. The same 8 fail on `abf9eed311`: they need unreadable
files, and this machine runs as root.

**Left, for the maintainer:**

- With `index.html` invalid, today's check refuses an ask that quotes a passage; this server
  asks it on the active revision.
- `server/` has no `watch-limit` or `layer-import-remote` note, found by search, not by running.
