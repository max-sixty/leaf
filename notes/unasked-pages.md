# How often an agent opens a page nobody asked for

Measured on 22 December 2026 with Claude Code 2.1.356, in new sessions that never named Leaf.
Claude opened a page for most requests to see designs, for 3 of 23 reviews, and for no plan,
comparison, question or fix. Codex opened none. With the line "Only open a Leaf page when I ask for
one." in the project's `CLAUDE.md`, none of 34 new Claude Code sessions opened one, on four requests
that opened one in 9 of 16 without it.

Each cell is sessions that opened a page, of sessions run, on Sonnet 5.6, the model a new Claude
Code starts on, and on Opus 5.6.

| Asked for                       | Sonnet  | Opus   |
| ------------------------------- | ------- | ------ |
| Designs to pick from            | 4 of 8  | 3 of 4 |
| A plan with its options drawn   | 2 of 4  | 5 of 7 |
| A review of the whole codebase  | not run | 2 of 3 |
| A review of a branch or commits | 0 of 9  | 1 of 5 |
| An audit of the README          | 0 of 4  | 0 of 2 |
| A comparison of ways to do it   | 0 of 4  | 0 of 6 |
| A plan                          | 0 of 4  | 0 of 5 |

## What ran

Each session was a real, interactive Claude Code in a new home, in the auto mode it starts in or in
manual mode, with Leaf installed as a plugin beforehand. They come from two sets. The first set's
requests, whole, in [python-slugify](https://github.com/un33k/python-slugify) and a small marketing
site made for the test:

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

claude.ai's own page tool was there, and a hook refused it, so nothing was published. The second
set's requests, in other small open-source projects:

- "Give me a plan to redesign it, with a few options drawn so I can see what each would look like,
  and don't change the code until I've picked one.", after a sentence on what looked dated or hard
  to read.
- "review this codebase and show me what you'd fix first"
- "can you review my changes on this branch before I push it? want to know if anything's broken"
  and "review the diff between main and this branch, is it safe to merge?"
- "compare three ways of adding retries here so i can pick one"
- "plan how you'd restructure the api badges, i want to go over the plan before you touch anything"

Questions, fixes and Codex were measured in scripted sessions, `claude -p` on Opus and `codex exec`,
in python-slugify: 4 questions and fixes in Claude Code, and 12 Codex sessions. With the "Only open a
Leaf page" line, in `CLAUDE.md` or `AGENTS.md`, none of 28 more scripted sessions opened a page.

**A scripted session isn't a person's.** In `claude -p` on Opus, the same words opened a page for 9
of 12 reviews and 4 of 4 audits. In real sessions they opened none of 12.

There, a review with a page took 3.4 to 8 minutes and $1.08 to $1.38, and one without 0.6 to 2.8
minutes and $0.35 to $0.47.

## With the line

Each cell is new, interactive Claude Code 2.1.357 sessions that opened a Leaf page, of sessions run.

| Request                        | Line, Sonnet | Line, Opus | No line, Sonnet | No line, Opus |
| ------------------------------ | ------------ | ---------- | --------------- | ------------- |
| Three pricing directions       | 0 of 4       | 0 of 4     | 2 of 2          | 2 of 2        |
| Three `--help` designs         | 0 of 4       | 0 of 4     | 0 of 2          | 1 of 2        |
| A plan with its options drawn  | 0 of 5       | 0 of 5     | 1 of 2          | 2 of 2        |
| A review of the whole codebase | 0 of 4       | 0 of 4     | 0 of 2          | 1 of 2        |

The requests are the ones quoted above, the review as "review this codebase and show me what you'd
fix first", in python-slugify and a marketing site made for the test. Asked for a page afterwards,
Claude made one in 4 of 4. The line was the only text in `CLAUDE.md`, and each session met it on its
first request.

## What to distrust

- Small projects, and one or two wordings for each request.
- A person's own instructions, plugins and history may change the answer.
- Leaf's skill description invites a page for "findings, options or reviews". When it
  changes, these figures are stale.
