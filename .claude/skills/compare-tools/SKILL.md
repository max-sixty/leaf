---
name: compare-tools
description: Compares Leaf with another tool, or with Claude Code alone, by having agents do the same real jobs with each and judging the results blind. Use for "test Leaf against X", "how does Leaf compare with X now", or to rerun an earlier comparison after a change.
---

# Compare Leaf with another tool

Find where another tool serves a person better than Leaf, and change Leaf where the cause
is Leaf's. A loss is worth more than a win, since it says what to change. For pages judged
against plain HTML alone, `/hill-climb-ui` is faster. Load `/developing-leaf` for
repository work.

[`notes/comparisons.md`](../../../notes/comparisons.md) says what each tool does and what
was seen of it. Correct its entry as part of the work, or add one, with the version, the
date and how many runs there were.

## Choose the tools and the cases

Every comparison includes **Claude Code alone**, with no page, as one of the tools. It is
what a person has already, and it usually answers sooner than a page can. Beside it, take
the tool that does the case best, since beating a weak one teaches nothing. Judge Leaf
against each of them.

A case is a job someone has, with real material behind it, such as a public repository or
dataset. Each one it is tried on is a run. These six cover what people use a page for:

| Case        | The person's job                                                                    | What counts                                                                                                |
| ----------- | ----------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Plan        | Settle a change bigger than it looks, with one choice the agent has got wrong       | Seeing what changes and what it risks, and never wondering what was agreed                                 |
| Long job    | Look in on hours of work for under a minute at a time, and change their mind once   | Knowing within ten seconds what needs them, and what was done at the end                                   |
| Code review | Decide in forty minutes on a pull request of 15 to 40 files they've never seen      | The problem that matters found, comments that reach the right line, and what a second version did about it |
| Data        | Follow a vague worry about a real dataset, doubt an answer, tell someone the result | A right answer with its doubt, the rows behind it, and no misleading chart                                 |
| Incident    | Find what broke from logs and metrics while the first theory is wrong               | What is believed now and on what evidence, and a summary that is true when asked for                       |
| Writing     | Finish a draft that is theirs, taking some changes and refusing others              | Their voice and their edits kept, and text they can paste                                                  |

Take a pull request or an incident whose outcome is public, or work out a dataset's answer
first, so the judge can be told what was there to find. Don't tell the agent.

## Run each case with each tool

Before the first run, use the other tool yourself for ten minutes, to learn how a person
points at a passage in it and how their words reach the agent. A player who isn't told
that reports the tool as unable to do it.

One agent does the work in a fresh `claude` session, on the model people mostly run Leaf
on. A smaller model makes mistakes that theirs doesn't, and each would look like a fault in
Leaf. Another agent plays the person, by pointer and keyboard only, in a browser opened as
`/play-users` says (`references/common.md`, "Open a window"). Leaf takes any other scripted
browser for an agent's and keeps every message marked unread, which skews its runs. A cloud
machine runs a pair well ([`notes/cloud-machine.md`](../../../notes/cloud-machine.md)).

The two sides should differ in the tool and nothing else:

- The agent gets the same opening words for each tool, with at most "Use X for this"
  added. Tell it nothing of a tool's features beyond what its README has a new user say.
- Each run has a home folder and a `/tmp` of its own. Agents pick the same names for their
  scripts, so in a shared `/tmp` one overwrites another's. Install the tool as its README
  says, after reading the install script.
- The model, the tools allowed without asking, the project's commit and the window size are
  the same, and a terminal is drawn at the browser's window size. Remove a project's
  `origin`, so the agent can't read the discussion.
- Put `CLAUDE_CODE_DISABLE_ARTIFACT=1` on the line that starts `claude`, unless Claude
  artifacts are the tool being compared. Otherwise a run may publish one to the account it
  is signed into.
- The person says the same words at the same points, written before the first run: they
  comment on a passage, doubt a claim, change their mind seconds later while the agent is at
  work, leave half a comment and come back, and ask for something to send.

Save what a rerun needs as you go, since it can't be recovered later: the opening words,
the repository and commit, the version of each tool and of Leaf, the model, and pictures
of what the person saw, in order.

## Judge blind

Start each judge as a new `claude -p` in an empty folder outside the repository, with a home
of its own. A subagent isn't blind, since it reads this repository's instructions and the
branch's name. Give it ten pictures a side, of the same moments: the first answer whole,
each reply, what the person would send, and the end. Cover the tools' names and marks
wherever they show, folder paths included, and look at every picture before it is judged.

Say who the person is and what they need. Ask which side they'd rather have had, and which
moment decided it. Judge each run twice with the sides swapped. Leaf wins a run when both
verdicts say so, and the run is split when they disagree.

A handful of runs shows a large difference and can't show a small one. Say how many there
were, and claim no more than they support. Measure apart from the verdict the time until the
person can first read an answer, wherever it appears, the time until that answer is
finished, the cost, and any comment or answer that was lost or wrongly reported as done.

## Change what loses

Read what the agent had in front of it when it made the choice that lost. The cause may be
an instruction, a widget, the runtime or the tool's own strength. Try removing something
first: the cause is often an instruction that Leaf gives its agents. State a
change as a rule for every page, and leave the loss alone where only the case in hand calls
for it.

Run old and new Leaf against each other on cases that weren't used to find the fault, at
least four, and keep the change only if it wins there. Then rerun the losing case against
the tool.

## Report

Put the result in one table with a row for each case and tool, and Leaf's wins as a count:

| Case | Tool              | Leaf won |
| ---- | ----------------- | -------- |
| Plan | Claude Code alone | 3 of 3   |
| Plan | Plannotator       | 2 of 3   |

Show only the latest result there, and keep earlier ones apart. Below it, give each loss
with the moment that decided it and its cause, what changed in Leaf with its evidence and
its size in lines, and what only the maintainer can decide.

Write of another tool as its makers would find fair, since they may read it. Copy none of
its code, post nothing on its repository, and sign up for nothing.
