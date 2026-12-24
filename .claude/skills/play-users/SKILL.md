---
name: play-users
description: Finds what goes wrong for people using Leaf by having agents play them, for a working day or a first session. Use before a release, after large changes to the runtime, or for "play a day", "play newcomers" or "what do people trip over".
---

# Play users

Tests check what somebody thought of. A played user finds the rest: an agent becomes one
person with a job to do, uses real pages with a real agent session on the other end, and
reports where Leaf lost their work, misled them, kept them waiting without a reason or
annoyed them. Load `/developing-leaf` for repository work.

Each way of playing has instructions that the player reads itself:

- [`references/day.md`](references/day.md): someone who already knows Leaf, at work for
  a day. It finds lost words and answers, and state that goes wrong over time.
- [`references/first-session.md`](references/first-session.md): someone who has never
  seen Leaf, making a first request in a real project. It finds pages that miss the
  request, false statements, waits, and questions nobody could answer.
- [`references/probes.md`](references/probes.md): no person, but one of Leaf's promises
  tested across a hundred or more cases by script. It finds what no single person would
  reach, such as an answer the agent was told wrongly.

## Choose the people

A round is worth as much as its people differ from those already played, since a second
player in the same situation meets the same faults. Vary what they do for a living, the
devices, browser and input they use, how they come and go, and what sort of page their
work calls for. Give each one habits that put strain on something specific: a person who
answers by keyboard faster than the page replies, or one who starts on the laptop and
finishes on the phone.

Large changes suggest people too. After a rewrite, play the person who leans hardest on
what was rewritten, and tell them what to watch.

Three to five players make a round. A round in which nobody loses work or place says that
this kind of person is served for now, so change the people or stop.

## Brief a player

Give each player a machine or a worktree of its own (`notes/cloud-machine.md`), since a
day runs several `claude` sessions and browsers. The brief points at the reference and
adds only what differs:

- **The person**: their job, their devices, what they know, and what annoys them.
- **The Leaf commit** to use. Where a large change has just landed, name the commit before
  it as well, and ask whether each fault is new.
- **Their pages**: two to four, each as the short request this person would type.
- **What happens to them**: the interruptions, handovers and changes of mind that belong
  to this person's day. Say what they do and what to compare afterwards, not what you
  expect to break.
- **Already known**: open issues, pull requests on the way, earlier rounds' faults, and
  behavior the maintainer has decided. Without this list a player spends its time finding
  them again.
- **When to finish**: what to cover, such as two sittings and every interruption on the
  list, with a clock time as the limit. A player gets through a day's work in 35 minutes
  to two hours, of which getting ready takes about 25 minutes.

## While they play

Players push each fault as they meet it, so read those as they arrive rather than at the
end. Repeat a `lost:` fault yourself before passing it on: a player's own script can cause
one, such as a press no person could make.

Then weigh each fault by what it cost the person and how often a real one would meet it:

- Fix its cause, or hand it to whoever is working in that area with the steps that
  repeat it.
- Search for the same cause elsewhere. Several faults with one cause, such as undone
  words coming back in a draft and in a comment, call for one fix.
- Where the agent could put the matter right if the person simply said so, prefer that to
  new code.
- A choice that `AGENTS.md`'s "The maintainer decides" covers goes to the maintainer with
  the case that raised it.

Hand over one list, worst first: what the person saw, how often in how many tries,
whether it is new, and where its fix stands. Say as well what held up, since that is
what a release rests on.
