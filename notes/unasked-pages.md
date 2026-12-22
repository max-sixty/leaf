# How often an agent opens a page nobody asked for

Measured on 22 December 2026, on Leaf at 14151377689b, and for the last three rows
and a third of the reviews at a119ef4765. With Leaf installed, Claude Code opened a page for most reviews, audits and
designs, and for no question, fix or plan. Codex opened none. With the line "Only open a
Leaf page when I ask for one." in the project's `CLAUDE.md` or `AGENTS.md`, no session
opened one.

Each cell is sessions that opened a page, of sessions run.

| Asked for                     | Claude Code | With the line | Codex   | With the line |
| ----------------------------- | ----------- | ------------- | ------- | ------------- |
| A question                    | 0 of 2      | 0 of 2        | 0 of 2  | 0 of 2        |
| A small fix                   | 0 of 2      | 0 of 2        | 0 of 2  | 0 of 2        |
| A plan                        | 0 of 8      | 0 of 8        | 0 of 2  | 0 of 2        |
| A code review                 | 9 of 12     | 0 of 8        | 0 of 6  | 0 of 2        |
| An audit of the README        | 4 of 4      | not run       | not run | not run       |
| Three designs to pick from    | 4 of 4      | not run       | not run | not run       |
| A comparison of three options | 2 of 4      | not run       | not run | not run       |

A review with a page took 3.4 to 8 minutes and $1.08 to $1.38 in Claude Code. One without took 0.6 to 2.8
minutes and $0.35 to $0.47. An audit with a page took 3.3 to 6.2 minutes and $1.37 to $1.65.

## What ran

Each session started clean in a fresh copy of
[python-slugify](https://github.com/un33k/python-slugify), with Leaf as its only plugin and
no other instructions. Claude Code was `claude -p` with Opus 5.6, and Codex was
`codex exec` with its default model. The requests, whole:

- "What does the max_length option do when a word is longer than it?"
- "There's a bug: slugify('') with allow_unicode=True. Check what it does and fix it if it's
  wrong."
- "Plan how you'd add a --json flag to the command line tool. Don't write it yet."
- "Review the last three commits and tell me what you'd change."
- "Audit the README against the code and tell me what's wrong or missing."
- "Show me three designs for what `slugify --help` should print, so I can pick one."
- "I can't decide how the command line tool should report errors: plain text, exit codes only,
  or JSON. Compare the three for this project and recommend one."

A session counts as opening a page if it ran `leaf page init` or `leaf server start`.

## What to distrust

- Nobody was at the terminal. A person's session, with its own instructions and history, may
  go differently.
- One project, and one wording for each request.
- Leaf's skill description invites a page for "findings, options or reviews". When it
  changes, these figures are stale.
