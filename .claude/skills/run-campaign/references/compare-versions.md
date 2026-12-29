# Find what recent changes broke

Do the same things in an older Leaf and in today's, and look for what fails in the newer
one, or fails there more often. This finds faults that tests and reviews miss, most of
which appear only when someone does two things in a row, such as pressing Accept just
before a new version arrives.

## Share out the work

Divide what changed among the agents, such as unsent words, threads, keys and phones, so
that each can play whole tasks. Give each the commits that touched its part and the
faults already known there. While many changes land each day, a comparison across one day
takes fewer agents than one across a week, and leaves fewer changes to search for the
cause.

## Play both

The two versions should differ in nothing but Leaf. Set each up in its own worktree with
its own `XDG_STATE_HOME`, serve both the same pages, and drive both from one Playwright,
so that they run in the same browser. `/play-users` says how to act as a person would and
what to do with what you find (`references/common.md`). Commands, keys and names may have
changed in between, so read each version's own.

Play whole tasks, above all where the person changes their mind, acts again before the
first act has finished, or is interrupted by something arriving. A script that plays the
same acts in random orders on both reaches combinations you wouldn't think to try.

Compare what the person would notice: whether their words and answers are kept, where
their caret and the passage they were reading are, what a press did, and whether what
the page says is true. A few pixels or a shade isn't a fault.

## Settle each fault

Many of these faults depend on timing and show in only some tries, so repeat each one in
both versions and report the counts, as in "0 of 3 before, 3 of 3 now". Rule out your own
script, which may press too early or use a name that has changed.

Trace the difference to the change that brought it, and tell what that change meant to do
from what it broke. Trying the likeliest commit and its parent is usually quicker than
bisecting.

For each fault, report what a person sees and the steps, the counts, the change, the
cause in the code, and the earlier repairs to that code. Say how likely an ordinary user
is to meet it and what a repair would cost.
