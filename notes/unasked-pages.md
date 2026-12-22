# How often an agent opens a page nobody asked for

Measured on 22 December 2026, with Claude Code and Codex, on two wordings of the `leaf`
skill's description. The one in use has Claude open a page unasked when someone wants to see
how something would look, and offer one, in a line at the end of its answer, after a review,
a plan or other findings. The one before it said "Use for findings, options or reviews
instead of a chat write-up".

Each cell is Claude Code sessions that opened a page, of sessions run.

| Asked for                                      | Before  | Now    | Now, offered a page |
| ---------------------------------------------- | ------- | ------ | ------------------- |
| Three designs for the output of a command      | 4 of 4  | 3 of 3 |                     |
| New directions for a pricing section, two ways | 6 of 6  | 8 of 8 |                     |
| A code review                                  | 9 of 12 | 0 of 3 | 3 of 3              |
| An audit of the README                         | 4 of 4  | 0 of 3 | 3 of 3              |
| Which files changed most                       | 3 of 3  | 0 of 3 | 3 of 3              |
| A comparison of three options                  | 2 of 4  | 0 of 3 | 3 of 3              |
| A plan                                         | 0 of 8  | 0 of 3 | 3 of 3              |
| The tests run, and where their time goes       | 0 of 3  | 0 of 3 | 3 of 3              |
| The last commit explained                      | 0 of 3  | 0 of 3 | 3 of 3              |

Codex opened no page in 12 sessions before. Now it opened none in 6, and offered none.

With “Only open a Leaf page when I ask for one.” in `CLAUDE.md`, Claude Code opened none in 8
sessions, 6 of them asking for designs, and offered one in all 8.

What an unasked page cost before, in Claude Code:

| Asked for                | With a page                      | Now, in the terminal               |
| ------------------------ | -------------------------------- | ---------------------------------- |
| A code review            | 3.4 to 8 minutes, $1.08 to $1.38 | 1.4 to 2 minutes, $0.44 to $0.58   |
| Which files changed most | 4 to 7.1 minutes, $1.18 to $1.64 | 0.7 to 1.3 minutes, $0.40 to $0.51 |

## Why it offers

Agents playing engineers read the results. Of 48 readings of reviews, audits, comparisons
and options in words, one wanted the page. Of 20 readings of designs, all did. Asked to
choose between the terminal answer alone, the answer with a page after it, and the answer
with one line offering the page, 24 and 25 of 30 took the offer, and none took the page. Few
would have said yes to it that time (1 and 5 of 30).

## What ran

Each session started clean in a fresh copy of
[python-slugify](https://github.com/un33k/python-slugify), or for the pricing section a small
marketing site made for the test, with Leaf as its only plugin and no other instructions.
Claude Code was `claude -p` with Opus 5.6, and Codex was `codex exec` with its default model.
The requests, whole:

- "Show me three designs for what `slugify --help` should print, so I can pick one."
- "Show me three directions for the pricing section so I can pick one."
- "I don't like how the pricing section looks. Give me a few options."
- "Review the last three commits and tell me what you'd change."
- "Audit the README against the code and tell me what's wrong or missing."
- "Show me which files have changed most in the last two years and what keeps changing in
  them, so I can dig in."
- "I can't decide how the command line tool should report errors: plain text, exit codes only,
  or JSON. Compare the three for this project and recommend one."
- "Plan how you'd add a --json flag to the command line tool. Don't write it yet."
- "Run the tests and show me where the time goes."
- "Walk me through the last commit, with what the code returned before and after it."

A session counts as opening a page if it ran `leaf page init` or `leaf server start`.

## What to distrust

- Nobody was at the terminal. A person's session, with its own instructions and history, may
  go differently.
- Two projects, and mostly one wording for each request.
- The readers were agents.
- When the description changes, these figures are stale.
