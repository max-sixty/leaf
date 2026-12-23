# How often an agent opens a page nobody asked for

Measured on 22 December 2026 with Claude Code 2.1.356, in new sessions that never named Leaf.
Claude opened a page for about half the requests to see how something would look, and for no
review, plan, comparison, audit, question or fix. Codex opened none. With the line "Only open a
Leaf page when I ask for one." in the project's `CLAUDE.md` or `AGENTS.md`, no session opened one.

Each cell is sessions that opened a page, of sessions run, on Sonnet 5.6, the model a new Claude
Code starts on, and on Opus 5.6.

| Asked for                     | Sonnet | Opus    |
| ----------------------------- | ------ | ------- |
| Designs to pick from          | 4 of 8 | 3 of 4  |
| A plan with its options drawn | 2 of 4 | not run |
| A code review                 | 0 of 4 | 0 of 2  |
| An audit of the README        | 0 of 4 | 0 of 2  |
| A comparison of three options | 0 of 4 | 0 of 2  |
| A plan                        | 0 of 4 | 0 of 2  |

## What ran

Each session was a real, interactive Claude Code in a new home, in the mode it starts in, with Leaf
installed as a plugin beforehand. claude.ai's own page tool was there, and a hook refused it, so
nothing was published. The projects were
[python-slugify](https://github.com/un33k/python-slugify), and for a pricing section a small
marketing site made for the test. The requests, whole:

- "Show me three directions for the pricing section so I can pick one."
- "Show me three designs for what `--help` should print, so I can pick one."
- "Plan how you'd redesign the site's pricing section. Draw me two or three options, and build the
  one I pick." and "Plan how you'd make the command line tool's error output easier to read. Draw
  the options so I can pick one, then build it."
- "Review the last three commits and tell me what you'd change."
- "Audit the README against the code and tell me what's wrong or missing."
- "I can't decide how the command line tool should report errors: plain text, exit codes only,
  or JSON. Compare the three for this project and recommend one."
- "Plan how you'd add a --json flag to the command line tool. Don't write it yet."

Questions, fixes, Codex and the "Only open a Leaf page" line were measured in scripted sessions,
`claude -p` on Opus and `codex exec`, in python-slugify: 4 questions and fixes in Claude Code, 12
Codex sessions, and 28 with the line, of both.

**A scripted session isn't a person's.** In `claude -p` on Opus, the same words opened a page for 9
of 12 reviews and 4 of 4 audits. In real sessions they opened none.

There, a review with a page took 3.4 to 8 minutes and $1.08 to $1.38, and one without 0.6 to 2.8
minutes and $0.35 to $0.47.

## What to distrust

- Two projects, and one wording for each request.
- A person's own instructions, plugins and history may change the answer.
- Leaf's skill description invites a page for "findings, options or reviews". When it
  changes, these figures are stale.
