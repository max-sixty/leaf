# Play someone's day with Leaf

Read [`common.md`](common.md) first. Your brief names a person, a Leaf commit, their
pages, what happens to them, the faults already known, and what to cover. Spend the day
as that person, doing their job to its end, and report what Leaf did to them.

A fault is a moment where this person loses work or their place, is told something
untrue, waits without knowing why, or gets annoyed. Three faults that matter are worth
more than twenty that don't, and "nothing that matters" is a fine answer from a day used
as asked. Someone who uses Leaf daily knows its keys and marks, so what only a newcomer
would trip on isn't a fault for them, and neither is what only a tester would notice.

## Get ready

Take 25 minutes at most. Learn what this person knows: `skills/leaf/SOUL.md`,
`docs/using.html`, and the list that `?` opens on a page. Leave code and commit messages
unread until the day is over, because knowing how something works tells you what to
forgive.

Start `claude` with the detached worktree as its plugin (`--plugin-dir`), and ask it for
each page in this person's words. Where a page lacks something the job needs, ask for it
as they would. A session that Leaf itself starts, as Fleet does, gets no `--plugin-dir`, so
for a person who does that, install the plugin from the worktree in their home instead.

Two kinds of person need more from a cloud machine. For one who listens, Orca runs under
Xvfb, `openbox` and `dbus`, started with the system's Python (`/usr/bin/python3.12
/usr/bin/orca`), and `--debug-file` logs what it says; start Firefox there without
Playwright. For one on a bad connection, put the browser in a network namespace of its
own behind a small relay that delays and drops packets, since the kernel has no `netem`.

## Spend the day

Look at a picture after each step before taking the next, and write down what surprised
you while you still don't know the reason.

Faults gather where two things overlap, so let the job bring these about as it would for
this person, several times each and at their speed:

- A reply or a new version arrives while they are typing, dragging, selecting, scrolling
  or about to press.
- They take something back, then carry on in the same place.
- Another tab or device still shows an earlier state, and they act on it.
- They leave with something half done, and return after the page, the server or the agent
  has moved on.
- They act again before the last act has been answered.

Keep a list outside the page of everything the person answers, writes and takes back, in
the words they meant. After each of these moments, compare it word for word with what the
page shows and with what the agent was given. A page can look right while the agent holds
an older answer, and only this comparison shows it.

Say "slow" only where the same step is quick elsewhere on this machine, or where the
person would wait seconds with nothing on the screen saying why.

Push a commit for each fault as you meet it, once a second try from a fresh page has
repeated it. Try what went worst in a second browser too.

## Find the causes, last

Read the code once the day is over. Where the agent did or believed the wrong thing,
replay the moment and have the person simply say what's wrong. Report whether the agent
then put it right: if it did, there is probably nothing to build.

## Report

In at most 35 lines, besides the table:

- What this person would tell a colleague about Leaf after today, in two sentences.
- Each fault, worst first, with its cause, how often in how many tries, and its picture.
- The table your brief asks for, or how each interruption ended.
- What held up, and what you didn't get to.
