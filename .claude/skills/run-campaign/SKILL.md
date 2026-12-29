---
name: run-campaign
description: Coordinates a campaign on Leaf, in which sessions each answer one question about what Leaf needs, within a budget. Use for "run a campaign", "start the next phase", or when choosing what agents should look into with many tokens to spend.
---

# Run a campaign

You coordinate the campaign. It has gone well when ordinary users meet fewer problems,
Leaf is no harder to change, and the maintainer spent little time on it. Load
`/developing-leaf` for repository work.

## Start from questions

Agree with the maintainer on a few questions, what each may cost, and what answer would
change the plan. A question such as "Does Leaf still help once Claude builds what was
planned?" gives a session an end. An area such as "the widgets" doesn't, and a session
given one goes on finding refinements that users notice less and less.

A good design can solve a problem that nobody has. So before anyone designs a fix, put
how often people meet the problem on the maintainer's page, beside the choice it bears
on.

Each question gets its own session, which answers in a page or less, with the evidence
behind it, and closes.

## Find causes, then repair

A session that repairs each fault as it finds it judges that fault alone. Every small
repair looks worth making, and together they pile up in the few files that hold the
cause. So sessions report what they find, and you judge the findings together: which
deserve a repair, and which share a cause. A fault that loses someone's words or keeps a
page from opening is worth repairing as soon as it's confirmed. Work left open becomes
issues (`/developing-leaf`, `references/issues.md`), since a list in a session's notes is
lost once the session closes.

Give a mechanism that keeps failing one owner, who finds what the past repairs missed
and fixes that cause for every case it reaches. Before the fix lands, have a model from
another company review it, since it misses different things.

## Coordinate

Leave yourself time to judge what is worth doing and what to stop. Sessions can share
most things through issues, branches and files, and come to you for a decision.

- **The maintainer** answers on one page, which is yours. Models don't predict what they
  will like. Judges matched 32 of 65 of their picks between looks, where guessing gets 26,
  and posts polished on simulated readers were thrown out. So looks and public words start
  from a pick or a rough line of theirs.
- **Memory.** A conversation that has been summarized many times comes to hold things that
  aren't so. Keep decisions and their evidence on the page or in issues, so that another
  session, or you the next day, can start from those.
- **Machines.** Agents and their browsers slow the maintainer's computer for them, so the
  sessions run on cloud machines. `notes/cloud-machine.md` says what those can't do, such
  as open a pull request, run another company's model or use Safari, which leaves those
  steps to you.
- **Limits**, such as a hold on merges, get repeated more strictly than you said them and
  outlast their reason. Give each one its reason and its end when you set it.
- **Cost.** Keep what each question has spent beside its budget while it runs, cloud
  agents included. Record each session's id against its question as it starts, or its cost
  can't be traced later.

## End

A question ends with its answer or its budget. The search for faults ends when two rounds
in a row, played in different ways, find nothing that an ordinary user would meet. The
campaign is over once everything it left open is an issue or a question on the
maintainer's page, and the branches whose work has landed or been dropped are gone.

## What a campaign can run

| Question                                                       | How                                                                |
| -------------------------------------------------------------- | ------------------------------------------------------------------ |
| What did recent changes break?                                 | [`references/compare-versions.md`](references/compare-versions.md) |
| Which of Leaf's messages lead their reader wrong?              | [`references/follow-messages.md`](references/follow-messages.md)   |
| What goes wrong for people using Leaf?                         | `/play-users`                                                      |
| Does Leaf serve a job better than another tool, or none?       | `/compare-tools`                                                   |
| Do Leaf's pages look and read as well as plain HTML?           | `/hill-climb-ui`                                                   |
| Which settled issues can agents finish without the maintainer? | `/fan-out-backlog`                                                 |
