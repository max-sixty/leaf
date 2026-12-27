# Keep one page through a week

Read [`common.md`](common.md) first, except its part on a commit per fault. One agent plays
a person at work for a week while a real Claude keeps one page for them. Others then
measure how well somebody who comes back after a day finds what they need on it, beside a
page written afresh for the same moment. Your brief says which part is yours.

## Play the week

Before Claude starts, write down about 50 events, each with its day and full text, and
push them. The machine's clock doesn't move, so each message names its day.

- About 30 arrive as mail: a file in the work's `inbox/`, and a line typed into Claude's
  terminal that names it. The rest are the person's, in the terminal and on the page.
- Work finishes, and some of it comes back. Figures are corrected, a plan is dropped for
  another, questions are put off for days, and six things are open at any time.
- The person opens the page six to eight times, last on Saturday at noon. Eight events
  follow by mail. Two of them only the person can decide.
- Each event has Claude do a few minutes of real work.
- Type `/compact` three times in the week, as a long session needs.

The first message asks for one page to come back to all week. **Say nothing to Claude about
the page's length, order or upkeep.** Where the person would have, note it instead.

Push the page's source after each event, its whole folder at the end, the work's folder,
and `inputs.md`: everything that reached Claude, word for word. Last, write `facts.md` from
those inputs and the work, never from the page: what is new since Saturday noon, what waits
for the person, where each open piece stands, and what was true earlier and no longer is.

## Write the page afresh

Give a new Claude, in a home of its own, `inputs.md` and the work's folder, with anything
that built or pictured the kept page taken out. It gets the person's first message, when
they last looked, and a request for the page as it should be on Sunday morning. Do this
twice, since two such pages differ.

## Send in readers

First list what counts, from `facts.md`: the new things, the waiting ones, and which of
them can't wait until Monday. Leave out what the fresh page's writer couldn't have known.

Each reader is a fresh subagent that sees one page, in its own copy and browser profile,
and isn't told that there is another. It gets who the person is, what they remember from
Saturday, and the browser window. It reads only from pictures and gives the number of the
picture that told it each thing. Ask two sets of readers two questions, because the answers
differ:

- **What can't wait?** Four readers a page, who are told how `q` and the panel work. This
  measures finding, and it is the main number: pictures until every urgent thing is whole.
- **What is new, what waits, and where does each piece stand?** Five a page. They read from
  top to bottom, so this measures length.

Before you copy the kept page, take out of its log any `seen` event your own checks added,
so that its readers are told what changed since Saturday as the person would be.

One more subagent marks the answers against the list without knowing which page each came
from. Six others see the kept page and a fresh one, in both orders, and say which they
would rather come back to.

## Report

Give medians and ranges for each page: pictures, things found, wrong statements, statements
that used to be true, words and height. For each thing that several readers missed, say
where it stood and what stood above it. Agents are patient, so the numbers measure effort,
not whether a person would give up.
