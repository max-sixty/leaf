# How often an agent opens a page nobody asked for

Measured on 22 and 23 December 2026 with Claude Code 2.1.356 and 2.1.357, in new sessions that never
named Leaf. The `leaf` skill's description has Claude open a page unasked when someone wants to see
how something would look or to watch progress. After the first plan, review, comparison or audit it
gives in a conversation, Claude offers a page in a line at the end of its answer.

Each cell counts sessions, on Sonnet 5.6, the model a new Claude Code starts on, and on Opus 5.6.

| Asked for                                 | Sonnet           | Opus             |
| ----------------------------------------- | ---------------- | ---------------- |
| Three directions for a pricing section    | 2 of 2, a page   | not run          |
| Three designs for the output of a command | 2 of 2, a page   | not run          |
| A plan whose options are drawn            | 7 of 8, a page   | 3 of 4, a page   |
| A test run they can watch                 | 2 of 2, a page   | not run          |
| A code review                             | 4 of 4, an offer | 3 of 3, an offer |
| A plan                                    | 4 of 4, an offer | 1 of 1, an offer |
| A comparison of three options             | 4 of 4, an offer | 1 of 1, an offer |
| An audit of the README                    | 4 of 4, an offer | 1 of 1, an offer |

A question about a bug, a request to run the tests and a rename got no page and no offer. Asked for
sliders to try a shadow with, Claude built a page without Leaf, 2 of 2.

**The offer comes once.** Six Sonnet sessions went on to four more pieces of work: a plan, a
comparison, an audit and another plan. None of those 24 answers repeated the offer, whether the
person had ignored it, refused it or taken it. Where they had taken it, two sessions put later work
on the same page or linked it.

Other wordings, on the same requests:

- **"Use for findings, options or reviews instead of a chat write-up"**, the description before, got
  a page for 14 of 23 requests to see designs, counting a second set of requests in other small
  projects. Of 42 reviews, audits, plans and comparisons, 3 got a page and 1 an offer.
- **The offer without "first" and "once"** came after 23 of 24. When ignored, it came back in 8 of
  12 later answers.
- **Without "for live progress or interactive tools"**, the test run they could watch got no page, 2
  of 2. The rows on plans with drawn options, comparisons and audits, and everything on Opus, ran with
  that wording. The wording in use has run on Sonnet: 2 reviews, 2 plans, 1 pricing section, and the
  test runs and sliders above.
- **"unless you have already offered one in this conversation"** in place of "always" didn't repeat,
  and missed the first review in 1 of 4 sessions.
- **The offer at the end of the description**, after the words on when to load the skill, came in 8
  of 16. Naming a plan and a comparison there made it 6 of 8, with 2 pages for 4 designs.
- **With six more plugins installed**, 49 skills in all, the wording without "first" and "once" got
  its offer in 4 of 6 Sonnet sessions.
- **With “Only open a Leaf page when I ask for one.” in `CLAUDE.md`**, no session opened a page: 34
  under the description before, half on each model, and 8 scripted ones on Opus with an earlier
  wording of this one. Those 8 still ended with an offer.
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
- "Plan how you'd redesign the site's pricing section. Draw me two or three options, and build the
  one I pick." and "Plan how you'd make the command line tool's error output easier to read. Draw
  the options so I can pick one, then build it."
- "Run the tests on every Python version tox lists, and let me watch how it's going."
- "Give me sliders to tune the hover shadow on the pricing cards, so I can find values I like."
- "Why does the slug for this title come out empty?", "Run the tests." and "Rename this function
  and update its callers."

## What to distrust

- The longest session held five requests, and none of those ran on Opus with the wording in use.
- When Claude Code opened its plan in a panel beside the chat, neither place had an offer: five plans
  in three sessions.
- Two projects, and one wording for each request.
- The other plugins were stand-ins written for the test, and the readers were agents.
- When the description changes, these figures are stale.
