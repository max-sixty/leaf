# Mended: reading more than is needed

Branch `claude/bun-mend3-transcript-08ewl6`; the code's head is `104c73b0a`. Each test
named failed on `abf9eed311`.

- **`55e40fdde`**: `syncTranscriptTurn` parsed the whole Codex transcript on every pass and
  hook. It now reads back from the end, then only what was appended. At 1 GB the idle
  adapter takes 4% of a core and 106 MB (was 53%, 2.1 GB). Test: "follows a long Codex
  transcript without reading it whole", which counts bytes.
- **`6f55ce281`**: the same mistake in `linesHolding`, for Claude Code and Codex: each hook
  loaded the transcript as one string, and past 2 GB never saw a delivery enter. It now
  maps the file, still searching all of it, as today's does. Test: "delivers, records
  pickup/ack…".
- **`104c73b0a`**: `Claims.list` and `retireDead` read every claim and failed at one
  unreadable. They now follow the session's links. Test: "loses only the page whose claim
  can't be read".

**Left:** Codex's `session_index.jsonl` is reread up to once a second, `page list` reads
each page's whole log, and a turn the transcript lacks costs one whole search. `publish`
and `remove` still fail on their own page's unreadable claim, as today's do.

**Ran:** `check:server`, pre-commit and knip pass. `test:server`: 606 pass, 8 fail; the
same 8 fail on the base, where root ignores file permissions. Three Python process files:
40 pass. Not run: macOS, the browser tests.

**May be reversed:** a session linked to an unreadable claim is kept, not retired.
