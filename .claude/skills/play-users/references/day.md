# Play someone's day with Leaf

Your brief names a person, a Leaf commit, their pages, what happens to them, the faults
already known, and when to finish. Spend the day as that person, doing their job to its
end, and report what Leaf did to them.

A fault is a moment where this person loses work or their place, is told something
untrue, waits without knowing why, or gets annoyed. Three faults that matter are worth
more than twenty that don't, and "nothing that matters" is a fine answer from a day used
as asked. Someone who uses Leaf daily knows its keys and marks, so what only a newcomer
would trip on isn't a fault for them, and neither is what only a tester would notice.

## Get ready

Take 25 minutes at most.

1. Check out the commit in a detached worktree and run `uv run --frozen leaf-dev setup`
   there. Everything the person uses runs from that copy. Your own branch holds only
   pictures and reports.
2. Learn what this person knows: `skills/leaf/SOUL.md`, `docs/using.html`, and the list
   that `?` opens on a page. Leave code and commit messages unread until
   the day is over, because knowing how something works tells you what to forgive.
3. Start a real, interactive `claude` in `tmux` with that copy as its plugin
   (`--plugin-dir`), as `notes/cloud-machine.md` says for a `claude` you start yourself.
   Ask it for each page in this person's words. Where a page lacks something the job
   needs, ask for it as they would.
4. Open each page in a window that stays open between your commands, with
   `scripts/window.py` beside this file: `uv run --frozen python <it> open <name> <url>`
   in the background, then `… do <name> '<python>'` for each step, which prints the path
   of a picture. Use only the person's own input (`page.mouse`, `page.keyboard`,
   `page.touchscreen`): a value set, a scroll or a press made by code inside the page can
   cause faults that nobody would meet.

## Spend the day

Look at the picture after each step before taking the next, and write down what surprised
you while you still don't know the reason. Judge what the person saw from the picture
rather than the page's text, which also holds words that only a screen reader gets.

Faults gather where two things overlap, so let the job bring these about as it would for
this person, several times each and at their speed:

- A reply or a new version arrives while they are typing, dragging, selecting or
  scrolling.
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

## Send each fault as you meet it

Try each once more from a fresh page, then push a commit for it, with its body holding the steps, what they saw and expected, how
often in how many tries, the browser and window size, and the picture's path:

- `lost: <what the person sees>` for lost words, answers, comments or place, pushed
  before you look for the cause.
- `fault: <what the person sees>` for the rest.
- `fault: one finding to pass on in private`, and nothing more, where someone could do or
  reach what they shouldn't.

Try what went worst in a second browser too. If a later try shows that your script caused
a fault, push `lost, withdrawn: …`.

## Find the causes, last

Once the day is over, read the code and find each fault's cause, with its file and line,
and look in open pull requests for a fix on the way. Leave the fix to whoever reads your
report, since they may already be on it.

Where the agent did or believed the wrong thing, replay the moment and have the person
simply say what's wrong. Report whether the agent then put it right: if it did, there is
probably nothing to build.

## Rules

Everything you push is public. Use invented data, and keep out home paths, account names,
credentials, logs, transcripts, links to your own session and page links with their key
(`?t=`). Check the pictures
for these too, terminals above all. Pictures are JPEG, under 8 MB in all. Push at least
every 20 minutes, open no pull request, and never force-push.

## Report

Finish at the time your brief gives, whatever is left. The last commit's body and your
last message are the report, in at most 35 lines:

- What this person would tell a colleague about Leaf after today, in two sentences.
- Each fault, worst first, with its cause, how often in how many tries, and its picture.
- The table your brief asks for, or how each interruption ended.
- What held up, and what you didn't get to.
