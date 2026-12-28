---
name: play-users
description: Finds what goes wrong for people using Leaf by having agents play them for a working day, a first session or a week on one page, or test one of Leaf's promises across many cases. Use before a release, after large changes to the runtime, or for "play a day", "play a week", "play newcomers" or "what do people trip over".
---

# Play users

An agent becomes one person with a job to do, uses real pages with a real agent session on
the other end, and reports where Leaf lost their work, misled them, kept them waiting
without a reason or annoyed them. Load `/developing-leaf` for repository work.

Each kind of run has instructions that its agent reads itself, after
[`references/common.md`](references/common.md), which covers what all but a phone share:

- [`references/day.md`](references/day.md): someone who already knows Leaf, at work for
  a day. It finds lost words and answers, and state that goes wrong over time.
- [`references/first-session.md`](references/first-session.md): someone who has never
  seen Leaf, making a first request in a real project. It finds pages that miss the
  request, false statements, waits, and questions nobody could answer.
- [`references/probes.md`](references/probes.md): no person, but one of Leaf's promises
  tested across a hundred or more cases by script. It finds what no single person would
  reach, such as an answer the agent was told wrongly. Run one after a large change to
  what it covers: deliveries and widget verbs, how a page is served and styled, or
  drafts, answers and versions.
- [`references/phone.md`](references/phone.md): someone with a job to finish on a
  simulated iPhone or Android phone. It finds what the keyboard, a finger and the
  browser's bars do to a page.
- [`references/week.md`](references/week.md): one page that a Claude keeps through 50
  updates, read by people who come back after a day. It finds what makes a long-kept page
  slow to use. Run it after a change to how the skill tells an agent to keep a page.

An agent that builds something with Leaf, such as an example page, finds what authors trip
over. Ask it to keep a list as it works: what it tried, what Leaf said, how to repeat it
and how it got round it. A gap that several builders meet has its cause in Leaf or its
guide.

## Choose the people

A round is worth as much as its people differ from those already played, since a second
player in the same situation meets the same faults. Vary what they do for a living, the
devices, browser and input they use, how they come and go, and what sort of page their
work calls for. Give each one habits that put strain on something specific: a person who
answers by keyboard faster than the page replies, or one who starts on the laptop and
finishes on the phone. After a rewrite, play the person whose job leans hardest on what
was rewritten.

Three to six players make a round. A round in which nobody loses work or place says that
this kind of person is served for now, so change the people or stop.

## Brief an agent

Give each one a machine or a worktree of its own (`notes/cloud-machine.md`), since it runs
several `claude` sessions and browsers. The brief points at the references and adds only
what differs:

- **The Leaf commit** to use, except that a first session installs `main` from GitHub, as
  the README says.
- **Already known**: open issues, pull requests on the way, earlier rounds' faults, and
  behavior the maintainer has decided. Without this list an agent spends its time finding
  them again, and a cloud machine can't look pull requests up.
- **What to cover, and a limit** in UTC. A day takes 35 minutes to two hours, 25 minutes
  of it getting ready, and a set of five first sessions or one probe about an hour.
- **For a day**: the person, with their job, devices, habits and what annoys them; two to
  four pages, each as the short request they would type; and the interruptions, handovers
  and changes of mind that belong to their day. Say what they do and what to compare
  afterwards, not what you expect to break.
- **For first sessions**: the job, such as a review or a plan; five projects of real size
  that a cloud machine can reach, on GitLab for instance; and the model for each.
- **For a probe**: which promise.
- **For a week**: the person, their job and the kind of work that arrives. One agent plays
  the week, in two to three hours, and a second measures it from the first one's branch,
  in about one more. A week costs about $50 at list prices, readers included.
- **For a phone**: the person and their job; the phone's SSH file; two to four pages made
  for that job; and a folder for pictures. No login goes on the phone's machine, so a
  second agent, which can be a cheaper model, answers on the pages
  ([`references/phone-answers.md`](references/phone-answers.md)).

### Put pages on a phone

Have each page written before the phone starts, by an agent that sees only the person's
request, as a folder holding `index.html` and `packages.txt`. Start each phone from a
worktree of its own, since a worktree holds one phone's SSH file. When the phone is up
(`dev/leaf-dev phone --help`), with the folders in `PAGES`:

```bash
COPYFILE_DISABLE=1 tar --no-xattrs -C PAGES -cz . | ssh -F SSHFILE phone 'mkdir -p round/src && tar -xz -C round/src'
scp -F SSHFILE .claude/skills/play-users/scripts/phone-session.sh phone:round/
ssh -F SSHFILE phone '. round/phone-session.sh; for page in round/src/*/; do serve_page "$page"; done; serve_message'
```

The last command serves the pages' links at `http://127.0.0.1:8900/`, as the message the
person opens them from and goes back to.

Start both agents at once, since the phone ends five minutes after the last command.
To use the phone yourself afterwards, run `agent-device close` as that agent did, from
the same folder, since the phone answers one session at a time. Leave long work running
on the machine and read its output from there, since the connection can drop.

## While they play

Read the faults as they are pushed, and repeat a `lost:` fault or read its cause in the
code before passing it on: a script can cause one, such as a press no person could make.
Then weigh each fault by what it cost the person and how often a real one would meet it.
Where the agent on the page puts a matter right once the person says so, that usually
needs no new code.

Fix a fault's cause, or hand it to whoever is working in that area. Before a second fix
to the same file or condition, say in a sentence what is missing there, and run that
case in a different widget. If it fails too, fix what the two share, and take out the
first fix if that replaces it. Give each such owner one list when the round ends, worst
first: what the person saw, how often in how many tries, its cause, and the branch that
holds the steps. Report to the user what the round found, where each fix stands, and
what held up, since that is what a release rests on.
