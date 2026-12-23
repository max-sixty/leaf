# How often an agent opens a page nobody asked for

Measured on 22 December 2026 with Claude Code 2.1.356, in 180 new sessions that never named
Leaf, on three wordings of the `leaf` skill's description. The one in use has Claude open a page
unasked when someone wants to see how something would look, and offer one, in a line at the end of
its answer, after a plan, a review or other findings.

Each cell counts four sessions on Sonnet 5.6, the model a new Claude Code starts on, or two on
Opus 5.6.

| Asked for                                 | Sonnet   | Opus            |
| ----------------------------------------- | -------- | --------------- |
| Three directions for a pricing section    | 4 pages  | 2 pages         |
| Three designs for the output of a command | 4 pages  | 1 page, 1 offer |
| A code review                             | 4 offers | 1 offer         |
| A plan                                    | 4 offers | 2 offers        |
| A comparison of three options             | 4 offers | 2 offers        |
| An audit of the README                    | 4 offers | 2 offers        |

A question about a bug, a request to run the tests and a rename got no page and no offer: 6
sessions on each model.

- **The description before** ("Use for findings, options or reviews instead of a chat write-up")
  got a page for 7 of 12 requests for designs, and neither a page nor an offer after any of 24
  reviews, plans, comparisons and audits.
- **The same offer at the end of the description**, after the words on when to load the skill, came
  in 8 of 16 of those on Sonnet. Naming a plan and a comparison there made it 6 of 8, with 2 pages
  for 4 designs. A shorter form of the one in use got 6 of 8.
- **With six more plugins installed**, 49 skills in all, the one in use got its offer in 4 of 6
  Sonnet sessions.
- **With “Only open a Leaf page when I ask for one.” in `CLAUDE.md`**, no session opened a page: 8
  scripted ones on Opus with an earlier wording, 6 of them asking for designs.
- **Codex** opened no page and offered none in 6 scripted sessions with an earlier wording.

## Why it offers

Agents playing engineers read the results. Of 48 readings of reviews, audits, comparisons
and options in words, one wanted the page. Of 20 readings of designs, all did. Asked to
choose between the terminal answer alone, the answer with a page after it, and the answer
with one line offering the page, 24 and 25 of 30 took the offer, and none took the page. Few
would have said yes to it that time (1 and 5 of 30).

In scripted sessions on Opus, a review with a page took 3.4 to 8 minutes and $1.08 to $1.38, and
one in the terminal 1.4 to 2 minutes and $0.44 to $0.58.

## What ran

Each session was a real, interactive Claude Code in a new home, in the mode it starts in, with Leaf
installed as a plugin beforehand. claude.ai's own page tool was there, and a hook refused it, so
nothing was published; one session reached for it first. The projects were
[python-slugify](https://github.com/un33k/python-slugify), and for the pricing section a small
marketing site made for the test. The requests, whole:

- "Show me three directions for the pricing section so I can pick one."
- "Show me three designs for what `--help` should print, so I can pick one."
- "Review the last three commits and tell me what you'd change."
- "Plan how you'd add a --json flag to the command line tool. Don't write it yet."
- "I can't decide how the command line tool should report errors: plain text, exit codes only,
  or JSON. Compare the three for this project and recommend one."
- "Audit the README against the code and tell me what's wrong or missing."
- "Why does the slug for this title come out empty?", "Run the tests." and "Rename this function
  and update its callers."

## What to distrust

- Each session held one request, so nothing here says how the offer wears over a day.
- Two projects, and one wording for each request.
- The other plugins were stand-ins written for the test, and the readers were agents.
- When the description changes, these figures are stale.
